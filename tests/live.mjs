// Plays a short two-player game over the real public services, first directly and then with direct
// connections blocked. Uses the built site, or a published one: node tests/live.mjs https://...
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = process.argv[2] ? null : await preview({ preview: { port: 0 }, logLevel: 'error' });
const url = process.argv[2] ?? server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'msedge' });

const problems = [];
async function game(blocked, minimiser, down = false) {
  const t0 = Date.now(), relays = new Set(), name = `${down ? 'introduction service down' : blocked ? 'direct blocked' : 'direct allowed'}, ${minimiser} minimises`;
  const say = t => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s  ${name}: ${t}`);
  const open = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    if (blocked) await ctx.addInitScript(() => {
      const Real = RTCPeerConnection;
      window.RTCPeerConnection = class extends Real { constructor(c) { super({ ...c, iceServers: [], iceTransportPolicy: 'relay' }); } };
    });
    if (down) {
      await ctx.route(/peerjs\.com/, r => r.abort());
      await ctx.routeWebSocket(/peerjs\.com/, ws => ws.close());
    }
    const page = await ctx.newPage();
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
    page.on('pageerror', e => problems.push(e.message));
    await page.exposeFunction('alarm', t => problems.push(`an honest game was called unfair: ${t}`));
    await page.addInitScript(() => new MutationObserver(() => { const u = document.querySelector('.unfair'); if (u) window.alarm(u.textContent); }).observe(document, { childList: true, subtree: true }));
    page.setDefaultTimeout(40_000);
    page.on('websocket', w => relays.add(new URL(w.url()).host));
    return page;
  };
  const [host, guest] = [await open(), await open()];
  await host.goto(url);
  await host.getByLabel('Your name').fill('Asha');
  await host.getByRole('button', { name: '2 players' }).tap();
  await host.getByRole('button', { name: 'Create 2-player room' }).tap();
  const code = (await host.locator('.bigcode').textContent()).trim();
  await guest.goto(`${url}#${code}`);
  await guest.getByLabel('Your name').fill('Dev');
  const asked = Date.now();
  await guest.getByRole('button', { name: 'Join room' }).tap();
  await Promise.all([host, guest].map(p => p.locator('.game').waitFor()));
  const joined = ((Date.now() - asked) / 1000).toFixed(1);
  for (let i = 0; i < 2; i++) {
    const p = await Promise.any([host, guest].map(async x => { await x.locator('.die:not(:disabled), .movable').first().waitFor(); return x; }));
    const die = p.locator('.die:not(:disabled)');
    if (await die.count()) await die.tap(); else await p.locator('.movable .body').first().tap({ force: true });
    await p.waitForTimeout(1500);
  }
  say(`joined in ${joined}s and played`);
  // One player minimises the game, and the phone then freezes the page. The other must be able to play on.
  {
    const who = minimiser, [away, here] = who === 'host' ? [host, guest] : [guest, host];
    const cdp = await away.context().newCDPSession(away);
    const show = hidden => away.evaluate(h => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
    await show(true);
    await away.waitForTimeout(2500);
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    const from = Date.now();
    if (who === 'host') void here.locator('.banner').waitFor({ state: 'detached' }).then(() => say(`handed over ${((Date.now() - from) / 1000).toFixed(0)}s after freezing`)).catch(() => {});
    let turns = 0, was = false, longest = 0, last = from;
    while (turns < 2) {
      if (Date.now() - from > 60_000) throw Error(`${who} minimised: the other got only ${turns} turns in a minute`);
      if (await here.getByText('Game paused').count()) throw Error(`${who} minimised: the game paused`);
      const die = await here.$('.die:not(:disabled)'), token = die ? null : await here.$('.movable .body'), mine = !!(die || token);
      if (mine && !was) { turns++; say(`turn ${turns} after ${((Date.now() - last) / 1000).toFixed(0)}s`); longest = Math.max(longest, Date.now() - last); }
      if (mine) { await (die ?? token).tap({ force: true, timeout: 2000 }).catch(() => {}); last = Date.now(); }
      was = mine;
      await here.waitForTimeout(150);
    }
    if (longest > 35_000) throw Error(`${who} minimised: a wait of ${(longest / 1000).toFixed(0)}s`);
    await cdp.send('Page.setWebLifecycleState', { state: 'active' });
    await show(false);
    const back = Date.now();
    await here.locator('.card.away').waitFor({ state: 'detached' });
    await away.locator('.banner').waitFor({ state: 'detached' });
    say(`longest wait ${(longest / 1000).toFixed(0)}s, back in the game in ${((Date.now() - back) / 1000).toFixed(0)}s`);
  }
  await guest.getByRole('button', { name: 'Voice messages' }).tap();
  await guest.getByRole('button', { name: 'Winning' }).tap();
  await guest.getByRole('button', { name: 'ചുമ്മാ തീ!' }).tap();
  await host.locator('.bubble', { hasText: 'ചുമ്മാ തീ!' }).waitFor();
  await host.getByRole('button', { name: 'Exit room' }).tap();
  await host.getByRole('dialog').getByRole('button', { name: 'Stop and exit' }).tap();
  await guest.getByText('The creator stopped this game').waitFor();
  return `${name}: joined in ${joined}s, played, chatted and stopped (${((Date.now() - t0) / 1000).toFixed(0)}s) via ${[...relays].join(', ')}`;
}

const results = await Promise.allSettled([game(false, 'host'), game(false, 'guest'), game(true, 'host'), game(true, 'guest'), game(false, 'host', true)]);
for (const r of results) console.log(r.status === 'fulfilled' ? `ok    ${r.value}` : `FAIL  ${r.reason.message.split('\n')[0]}`);
for (const p of new Set(problems)) console.log(`FAIL  ${p}`);
if (!problems.length) console.log('ok    nothing broke the page security policy, and no errors');
await browser.close();
process.exit(results.some(r => r.status === 'rejected') || problems.length ? 1 : 0);
