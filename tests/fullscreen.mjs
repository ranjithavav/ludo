// The full screen button: in the lobby, the waiting room and the game, on narrow phones and computers.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { PeerServer } from 'peer';
import { mkdirSync } from 'node:fs';

mkdirSync('test-results', { recursive: true });
PeerServer({ port: 9157, path: '/', host: '127.0.0.1' });
const server = await createServer({ server: { port: 0 }, logLevel: 'error', cacheDir: 'node_modules/.vite-full' });
await server.listen();
const url = `${server.resolvedUrls.local[0]}?peer=9157&relay=9`;
const browser = await chromium.launch({ channel: 'msedge' });
const must = (ok, what) => { if (!ok) throw Error(what); };
const open = async viewport => { const p = await (await browser.newContext({ viewport })).newPage(); p.setDefaultTimeout(20_000); return p; };
const full = p => p.evaluate(() => !!document.fullscreenElement);
const go = p => p.getByRole('button', { name: 'Full screen', exact: true });
const out = p => p.getByRole('button', { name: 'Exit full screen' });
const toggle = async (p, where) => {
  must(!(await full(p)) && !(await out(p).count()), `${where}: starts out offering the wrong thing`);
  await go(p).click();
  await out(p).waitFor();
  must(await full(p) && !(await go(p).count()), `${where}: did not go full screen`);
  await out(p).click();
  await go(p).waitFor();
  must(!(await full(p)), `${where}: did not leave full screen`);
};
/** Nothing in the top bar may leave the screen, overlap or wrap. */
const fits = async (p, where) => {
  const bad = await p.evaluate(() => {
    const r = [...document.querySelectorAll('header .logo, header .chip, .hero .logo, .tools button')].map(e => [e.textContent, e.getBoundingClientRect(), e.matches(".logo")]).filter(([, b]) => b.width);
    return r.flatMap(([t, b, logo], i) => [
      ...(b.left < 0 || b.right > innerWidth ? [`${t} is off screen`] : []), ...(!logo && b.height > 60 ? [`${t} wraps`] : []),
      ...r.slice(i + 1).filter(([, c]) => b.left < c.right - 1 && c.left < b.right - 1 && b.top < c.bottom - 1 && c.top < b.bottom - 1).map(([u]) => `${t} covers ${u}`)]);
  });
  must(!bad.length, `${where}: ${bad.join('; ')}`);
};
try {
  const [a, b] = [await open({ width: 1440, height: 900 }), await open({ width: 360, height: 640 })];
  await Promise.all([a, b].map(p => p.goto(url)));
  await a.getByLabel('Your name').fill('Asha');
  await Promise.all([toggle(a, 'lobby, computer'), toggle(b, 'lobby, phone')]);
  await b.evaluate(() => { document.querySelector('.install').hidden = false; }); // as when installing is offered
  await Promise.all([fits(a, 'lobby, computer'), fits(b, 'lobby, phone')]);
  await b.screenshot({ path: 'test-results/full-lobby-phone.png' });
  console.log('ok    lobby');
  await a.getByRole('button', { name: '2 players' }).click();
  await a.getByRole('button', { name: 'Create 2-player room' }).click();
  const code = (await a.locator('.bigcode').textContent()).trim();
  await toggle(a, 'waiting room');
  await go(a).click();
  await out(a).waitFor();
  console.log('ok    waiting room');
  await b.goto(`${url}#${code}`);
  await b.getByLabel('Your name').fill('Dev');
  await b.getByRole('button', { name: 'Join room' }).click();
  await Promise.all([a, b].map(p => p.locator('.game').waitFor()));
  must(await full(a) && await out(a).isVisible(), 'full screen was lost when the game started');
  await a.screenshot({ path: 'test-results/full-computer.png' });
  await a.getByRole('button', { name: 'Exit room' }).click(); // dialogs must still show on top
  await a.getByRole('button', { name: 'Keep playing' }).click();
  // Left by other means, as with Esc or the phone's back gesture: the button must follow.
  await a.evaluate(() => document.exitFullscreen());
  await go(a).waitFor();
  await toggle(b, 'game, phone');
  for (const [w, h] of [[320, 568], [360, 640], [390, 844], [640, 360], [844, 390], [820, 1180], [1440, 900]]) {
    await b.setViewportSize({ width: w, height: h });
    await b.waitForTimeout(80);
    await fits(b, `game, ${w}x${h}`);
    if (w === 360) await b.screenshot({ path: 'test-results/full-phone.png' });
  }
  console.log('ok    game, on every screen size');
  const c = await open({ width: 390, height: 844 });
  await c.addInitScript(() => { for (const k of ['fullscreenEnabled', 'webkitFullscreenEnabled']) Object.defineProperty(document, k, { value: false }); });
  await c.goto(url);
  must(!(await go(c).count()), 'the button shows where full screen is impossible');
  console.log('ok    hidden where the browser cannot do it, such as iPhones');
} catch (e) { console.log(`FAIL  ${e.message}`); process.exitCode = 1; }
await browser.close();
process.exit();
