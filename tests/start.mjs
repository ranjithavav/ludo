// The creator starts a 4-player room with 3 and a 6-player room with 5, in real browser windows.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { PeerServer } from 'peer';
import { mkdirSync } from 'node:fs';

mkdirSync('test-results', { recursive: true });
PeerServer({ port: 9187, path: '/', host: '127.0.0.1' });
const server = await createServer({ server: { port: 0 }, logLevel: 'error', cacheDir: 'node_modules/.vite-start' });
await server.listen();
const url = `${server.resolvedUrls.local[0]}?peer=9187&relay=9`, browser = await chromium.launch({ channel: 'msedge' });
const must = (ok, what) => { if (!ok) throw Error(what); };
const board = p => p.evaluate(() => [...document.querySelectorAll('.token')].map(t => `${t.dataset.player}.${t.dataset.token} ${t.getAttribute('transform')}`).sort().join('|'));

async function room(size) {
  const enough = size - 1, errors = [], end = Date.now() + 75_000;
  const pages = await Promise.all(Array.from({ length: enough }, async (_, i) => {
    const p = await (await browser.newContext({ viewport: i === 1 ? { width: 1440, height: 900 } : i === 2 ? { width: 320, height: 640 } : { width: 390, height: 844 }, reducedMotion: 'reduce' })).newPage();
    p.setDefaultTimeout(30_000);
    p.on('pageerror', e => errors.push(e.message));
    return p;
  }));
  const [host, ...guests] = pages, button = p => p.getByRole('button', { name: /^Start with/ });
  await host.goto(url);
  await host.getByLabel('Your name').fill('Asha');
  await host.getByRole('button', { name: `${size} players` }).click();
  await host.getByRole('button', { name: `Create ${size}-player room` }).click();
  const code = (await host.locator('.bigcode').textContent()).trim();
  for (const [i, p] of guests.entries()) {
    must(!(await button(host).isVisible()), `start was offered with ${i + 1} players`);
    await p.goto(`${url}#${code}`);
    await p.getByLabel('Your name').fill(['Dev', 'Meera', 'Kabir', 'Tara'][i]);
    await p.getByRole('button', { name: 'Join room' }).click();
    await host.getByText(`Waiting for ${size - 2 - i} more player`).waitFor();
  }
  await button(host).waitFor();
  must(await button(host).textContent() === `Start with ${enough} players`, 'the button says the wrong number');
  for (const p of guests) must(!(await button(p).isVisible()), 'a guest was offered the start button');
  await host.screenshot({ path: `test-results/start-${size}-waiting.png`, fullPage: true });
  await guests[0].screenshot({ path: `test-results/start-${size}-guest.png`, fullPage: true });
  await button(host).click();
  await Promise.all(pages.map(p => p.locator('.game').waitFor()));
  for (let taps = 0; taps < 60;) {
    must(Date.now() < end, `not finished in time after ${taps} taps`);
    must(!errors.length, errors[0]);
    let did = false;
    for (const p of pages) did ||= await p.evaluate(() => {
      const d = document.querySelector('.die:not(:disabled)'), t = document.querySelector('.movable');
      if (d) d.click(); else t?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return !!(d || t);
    });
    if (did) taps++; else await host.waitForTimeout(30);
  }
  for (let i = 0; ; i++) {
    const b = await Promise.all(pages.map(board));
    if (b.every(x => x === b[0])) { must(b[0].split('|').length === enough * 4, 'the empty seat has tokens'); break; }
    must(i < 40, 'screens disagree');
    await host.waitForTimeout(100);
  }
  for (const [i, p] of pages.entries()) {
    must(await p.getByText('Empty seat').count() === 1, 'the empty seat is not shown');
    must(!(await p.locator('.unfair').count()), 'an honest game was called unfair');
    const off = await p.evaluate(() => [...document.querySelectorAll('.card, .die, svg.board, header .chip')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); }).length);
    const cut = await p.evaluate(() => [...document.querySelectorAll('.card')].filter(c => {
      const box = c.getBoundingClientRect(), name = c.querySelector('.name'), dots = [...c.querySelectorAll('.pips i')].map(d => d.getBoundingClientRect());
      return dots.some(d => d.left < box.left || d.right > box.right) || name.scrollWidth > name.clientWidth;
    }).length);
    must(!cut, `a card is too narrow for what is in it on screen ${i}`);
    must(!off, `something runs off the side of screen ${i}`);
    if (i < 3) await p.screenshot({ path: `test-results/start-${size}-${['phone', 'computer', 'small'][i]}.png` });
  }
  return `a ${size}-player room started with ${enough} and played 60 taps, all screens match`;
}
const done = await Promise.allSettled([room(4), room(6)]);
for (const r of done) console.log(r.status === 'fulfilled' ? `ok    ${r.value}` : `FAIL  ${r.reason.message.split('\n')[0]}`);
await browser.close();
process.exit(done.some(r => r.status === 'rejected') ? 1 : 0);
