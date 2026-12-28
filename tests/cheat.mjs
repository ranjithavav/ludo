// A host whose game was altered to always roll 6 plays against an unaltered phone, which must notice.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { PeerServer } from 'peer';
import { mkdirSync } from 'node:fs';

mkdirSync('test-results', { recursive: true });
PeerServer({ port: 9177, path: '/', host: '127.0.0.1' });
const server = await createServer({ server: { port: 0 }, logLevel: 'error', cacheDir: 'node_modules/.vite-cheat' });
await server.listen();
const url = `${server.resolvedUrls.local[0]}?peer=9177&relay=9`, browser = await chromium.launch({ channel: 'msedge' });
const must = (ok, what) => { if (!ok) throw Error(what); };
try {
  const [host, guest] = await Promise.all([0, 1].map(async () => { const p = await (await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })).newPage(); p.setDefaultTimeout(30_000); return p; }));
  await host.route('**/src/net/fair.ts*', async r => {
    const a = await r.fetch(), code = await a.text(), bad = code.replace('b % 6 + 1', '6');
    must(bad !== code, 'the test could not alter the host');
    await r.fulfill({ response: a, body: bad });
  });
  await host.goto(url);
  await host.getByLabel('Your name').fill('Asha');
  await host.getByRole('button', { name: '2 players' }).click();
  await host.getByRole('button', { name: 'Create 2-player room' }).click();
  const code = (await host.locator('.bigcode').textContent()).trim();
  await guest.goto(`${url}#${code}`);
  await guest.getByLabel('Your name').fill('Dev');
  await guest.getByRole('button', { name: 'Join room' }).click();
  await Promise.all([host, guest].map(p => p.locator('.game').waitFor()));
  const alarm = guest.locator('.unfair'), end = Date.now() + 40_000;
  while (!(await alarm.count())) {
    must(Date.now() < end, 'the phone did not notice');
    for (const p of [host, guest]) await p.evaluate(() => { const d = document.querySelector('.die:not(:disabled)'); if (d) d.click(); else document.querySelector('.movable')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await guest.waitForTimeout(200);
  }
  must((await alarm.textContent()).includes('dice roll does not match'), 'the wrong warning was shown');
  await guest.screenshot({ path: 'test-results/unfair-phone.png' });
  console.log('ok    the other phone warns about the altered dice');
  await alarm.getByRole('button', { name: 'Keep playing' }).click();
  must(await guest.locator('.game').count() && !(await alarm.count()), 'could not play on');
  must(!(await host.locator('.unfair').count()), 'the host was warned about itself');
  console.log('ok    the player can keep playing or exit');
} catch (e) { console.log(`FAIL  ${e.message}`); process.exitCode = 1; }
await browser.close();
process.exit();
