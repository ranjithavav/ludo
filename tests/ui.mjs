// Plays a full 2, 4 and 6-player game in Microsoft Edge with real mouse clicks, and checks
// that everything stays on screen at phone, tablet and computer sizes. Pictures go to test-results/.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';

mkdirSync('test-results', { recursive: true });
const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0], deadline = Date.now() + 80000;
const browser = await chromium.launch({ channel: 'msedge' });
const SIZES = { small: [360, 640], phone: [390, 844], sideways: [844, 390], tablet: [820, 1180], computer: [1440, 900] };

const look = page => page.evaluate(() => {
  const mid = e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  if (document.querySelector('dialog.result')) return { over: true };
  const die = document.querySelector('.die:not(:disabled)'), t = [...document.querySelectorAll('.movable .body')];
  return { die: die && mid(die), tokens: t.map(mid) };
});

async function layout(page, n) {
  for (const [name, [width, height]] of Object.entries(SIZES)) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(80);
    const bad = await page.evaluate(() => {
      const out = [...document.querySelectorAll('svg.board, .card, .die, .title, .hint, header .chip, .token')].filter(e => {
        const r = e.getBoundingClientRect();
        return r.width && (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1);
      }).map(e => `off screen: ${e.getAttribute('class')}`);
      const b = document.querySelector('svg.board').getBoundingClientRect();
      for (const e of document.querySelectorAll('.card, .tray, header')) {
        const r = e.getBoundingClientRect();
        if (r.right > b.left + 1 && r.left < b.right - 1 && r.bottom > b.top + 1 && r.top < b.bottom - 1) out.push(`covers the board: ${e.className}`);
      }
      return [...new Set(out)];
    });
    await page.screenshot({ path: `test-results/${n}-${name}.png` });
    if (bad.length) throw Error(`${n} players, ${name}: ${bad.join('; ')}`);
  }
}

async function game(n, view, empty = null) {
  const id = empty === null ? `${n}` : `${n}-seat${empty}-empty`, playing = empty === null ? n : n - 1;
  const ctx = await browser.newContext({ viewport: { width: view[0], height: view[1] }, reducedMotion: 'reduce' });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${url}test.html?size=${n}${empty === null ? '' : `&empty=${empty}`}`);
  await page.waitForSelector('.die');
  let clicks = 0, checked = false;
  for (;;) {
    if (Date.now() > deadline) throw Error(`${n} players: not finished in time (${clicks} clicks)`);
    if (errors.length) throw Error(`${n} players: ${errors[0]}`);
    const s = await look(page);
    if (s.over) break;
    if (clicks >= n * 45 && s.tokens.length && !checked) {
      checked = true;
      await layout(page, id);
      await page.setViewportSize({ width: view[0], height: view[1] });
      continue;
    }
    const at = s.die ?? s.tokens[clicks % s.tokens.length];
    if (!at) continue;
    await page.mouse.click(...at);
    clicks++;
  }
  if (!checked) throw Error(`${n} players: layout was never checked`);
  const ranks = await page.locator('.result li').count();
  if (ranks !== playing) throw Error(`${n} players: ${ranks} places shown`);
  await page.screenshot({ path: `test-results/${id}-result.png` });
  await page.getByRole('button', { name: 'Play again' }).click();
  await page.waitForSelector('.die:not(:disabled)');
  if (errors.length) throw Error(errors[0]);
  await ctx.close();
  return `${id} players: finished after ${clicks} clicks`;
}

const results = await Promise.allSettled([game(2, SIZES.phone), game(4, SIZES.computer), game(6, SIZES.small), game(4, SIZES.phone, 2), game(6, SIZES.computer, 4)]);
for (const r of results) console.log(r.status === 'fulfilled' ? `ok    ${r.value}` : `FAIL  ${r.reason.message}`);
await browser.close();
await server.close();
process.exit(results.some(r => r.status === 'rejected') ? 1 : 0);
