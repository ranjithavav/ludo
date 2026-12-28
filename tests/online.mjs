// Six separate browser windows play one online game over real browser-to-browser connections.
// On the way one player refreshes, one drops out and returns, and the host leaves for good.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { PeerServer } from 'peer';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { mkdirSync } from 'node:fs';

mkdirSync('test-results', { recursive: true });
// With --relay, direct connections are made impossible, as strict mobile networks do.
const RELAY_ONLY = process.argv.includes('--relay'), OUT = RELAY_ONLY ? 'relay-' : '';
const PEER = RELAY_ONLY ? 9147 : 9137, RELAY = PEER + 1, deadline = Date.now() + 100_000;
const peers = PeerServer({ port: PEER, path: '/', host: '127.0.0.1' });
const relay = await Aedes.createBroker();
new WebSocketServer({ port: RELAY, host: '127.0.0.1' }).on('connection', ws => relay.handle(createWebSocketStream(ws)));
const server = await createServer({ server: { port: 0 }, logLevel: 'error', cacheDir: `node_modules/.vite-online${OUT}` });
await server.listen();
const url = `${server.resolvedUrls.local[0]}?peer=${PEER}&relay=${RELAY}`;
const browser = await chromium.launch({ channel: 'msedge' });
const errors = [], alarms = [];
const say = t => console.log(`${((Date.now() - (deadline - 100_000)) / 1000).toFixed(0).padStart(3)}s  ${t}`);
const must = (ok, what) => { if (!ok) throw Error(what); };

async function player(name, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' }), page = await ctx.newPage();
  if (RELAY_ONLY) await ctx.addInitScript(() => {
    const Real = RTCPeerConnection;
    window.RTCPeerConnection = class extends Real { constructor(c) { super({ ...c, iceServers: [], iceTransportPolicy: 'relay' }); } };
  });
  page.setDefaultTimeout(RELAY_ONLY ? 30_000 : 20_000);
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.exposeFunction('alarm', t => alarms.push(`${name}: ${t}`));
  await page.addInitScript(() => new MutationObserver(() => { const u = document.querySelector('.unfair'); if (u) window.alarm(u.textContent); }).observe(document, { childList: true, subtree: true }));
  await page.addInitScript(() => { window.said = []; new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => { if (!n.classList?.contains('bubble')) return; window.said.push(n.textContent); }))).observe(document, { childList: true, subtree: true }); });
  page.on('dialog', d => d.accept());
  return { name, ctx, page };
}
async function join(p, code) {
  await p.page.goto(`${url}#${code}`);
  await p.page.getByLabel('Your name').fill(p.name);
  await p.page.getByRole('button', { name: 'Join room' }).click();
}
const view = p => p.page.evaluate(() => {
  const mid = e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  const die = document.querySelector('.die:not(:disabled)'), t = [...document.querySelectorAll('.movable .body')];
  return { over: !!document.querySelector('dialog.result'), at: die ? mid(die) : t.length ? mid(t[0]) : null };
});
/** Where every token is, as each screen shows it. */
const board = p => p.page.evaluate(() => [...document.querySelectorAll('.token')].map(t => `${t.dataset.player}.${t.dataset.token} ${t.getAttribute('transform')}`).sort().join('|'));

/** Everyone taps whenever it is their turn, until `until` says stop. */
async function play(players, until) {
  let taps = 0;
  while (!(await until(taps))) {
    must(Date.now() < deadline, `not finished in time after ${taps} taps`);
    must(!errors.length, errors[0]);
    const views = await Promise.all(players.map(view)), able = views.filter(v => v.at).length;
    must(able <= 1 || taps === 0 || (await Promise.all(players.map(view))).filter(v => v.at).length <= 1, 'two players could act at once');
    const i = views.findIndex(v => v.at);
    if (i < 0) { await players[0].page.waitForTimeout(30); continue; }
    await players[i].page.mouse.click(...views[i].at);
    taps++;
  }
  return taps;
}
async function agree(players, what) {
  for (let i = 0; i < 40; i++) {
    const b = await Promise.all(players.map(board));
    if (b[0] && b.every(x => x === b[0])) return;
    await players[0].page.waitForTimeout(100);
  }
  throw Error(`screens disagree: ${what}`);
}

async function fits(p, where) {
  const bad = await p.page.evaluate(() => [...document.querySelectorAll('button, input, h1, h2, .panel, .card, .die, li, svg.board')].filter(e => !e.closest('.scroll')).filter(e => {
    const r = e.getBoundingClientRect();
    return r.width && (r.left < -1 || r.right > innerWidth + 1);
  }).map(e => e.className || e.tagName));
  must(!bad.length, `${where}: runs off the side: ${bad.join(', ')}`);
}

let failed = false;
try {
  const all = await Promise.all(['Asha', 'Dev', 'മീര', 'Kabir', 'Tara', 'Ravi'].map((n, i) => player(n, i === 0 ? { width: 1440, height: 900 } : undefined)));
  const [host, dev, , kabir] = all;

  // No room, no board.
  const lostOne = await player('Lost');
  await join(lostOne, 'ZZZZZZ');
  const turnedAway = lostOne.page.getByText('Room not found').waitFor({ timeout: 45_000 }).then(async () => {
    must(!(await lostOne.page.locator('.game').count()), 'a board opened without a room');
    say('a wrong code is turned away');
  });
  turnedAway.catch(() => {});

  await host.page.goto(url);
  await host.page.screenshot({ path: `test-results/${OUT}lobby-computer.png` });
  await host.page.getByLabel('Your name').fill(host.name);
  await host.page.getByRole('button', { name: '6 players' }).click();
  await host.page.getByRole('button', { name: 'Create 6-player room' }).click();
  const code = (await host.page.locator('.bigcode').textContent()).trim();
  await Promise.all(all.slice(1, 5).map(p => join(p, code)));
  await host.page.getByText('Waiting for 1 more player').waitFor();
  await host.page.screenshot({ path: `test-results/${OUT}waiting-computer.png` });
  await kabir.page.screenshot({ path: `test-results/${OUT}waiting-phone.png` });
  must(!(await host.page.locator('.game').count()), 'started before every seat was filled');
  must(!(await host.page.locator('.chat, .chatbar').count()), 'chat was shown before the game started');
  // The last one types the code instead of using the link.
  await all[5].page.goto(url);
  await all[5].page.screenshot({ path: `test-results/${OUT}lobby-phone.png`, fullPage: true });
  await fits(all[5], 'lobby');
  await fits(kabir, 'waiting room');
  await all[5].page.getByLabel('Your name').fill('Ravi');
  await all[5].page.getByLabel('Room code').fill(code.toLowerCase());
  await all[5].page.getByRole('button', { name: 'Join room' }).click();
  await Promise.all(all.map(p => p.page.locator('.game').waitFor()));
  say('six players joined; the game started when the last seat filled');

  const extra = await player('Extra');
  await join(extra, code);
  await extra.page.getByText('already started').waitFor();
  await extra.ctx.close();
  say('a seventh person is turned away');

  await play(all, n => n >= 60);
  await agree(all, 'after 60 taps');
  await host.page.screenshot({ path: `test-results/${OUT}online-computer.png` });
  await kabir.page.screenshot({ path: `test-results/${OUT}online-phone.png` });
  say('60 taps played, all six screens match');

  // Chat
  const clip = 'പണി പാളിയല്ലോ!', sees = (p, text) => p.page.waitForFunction(t => window.said.some(s => s.includes(t)), text);
  await dev.page.getByRole('button', { name: 'Voice messages' }).click();
  await dev.page.getByRole('button', { name: 'No 6, or stuck' }).click();
  await dev.page.screenshot({ path: `test-results/${OUT}voices-phone.png` });
  await dev.page.getByRole('button', { name: clip }).click();
  await Promise.all(all.map(p => sees(p, clip)));
  await kabir.page.locator('.bubble', { hasText: clip }).waitFor();
  await kabir.page.screenshot({ path: `test-results/${OUT}bubble-phone.png` });
  must(await dev.page.locator('.chatbar').isVisible(), 'the panel stayed open after choosing a clip');
  await kabir.page.getByRole('button', { name: 'Send 😂' }).click();
  await Promise.all(all.map(p => sees(p, '😂')));
  must(await dev.page.evaluate(() => [...document.fonts].some(f => f.family.includes('Chettan') && f.status === 'loaded')), 'the Malayalam font did not load');
  say('a voice clip and an emoji reach all six players');
  for (const p of [dev, host]) await p.page.getByRole('button', { name: 'Voice messages' }).click();
  const others = all.filter(p => p !== dev && p !== host);
  for (const [name, width, height] of [['phone', 390, 844], ['small', 360, 640], ['narrow', 320, 640], ['short', 390, 560], ['sideways', 844, 390], ['computer', 1440, 900]]) {
    await dev.page.setViewportSize({ width, height });
    await dev.page.waitForTimeout(1300);
    // Four people write at once: every message must be readable.
    await Promise.all(others.map(p => p.page.locator('.chatbar .emoji').first().click()));
    await dev.page.waitForFunction(n => new Set([...document.querySelectorAll('.bubble small')].map(e => e.textContent)).size >= n, height > 600 ? others.length : 2)
      .catch(async () => { throw Error(`chat, ${name}: only these showed: ${JSON.stringify(await dev.page.evaluate(() => ({ now: [...document.querySelectorAll('.bubble')].map(e => e.textContent), last: window.said.slice(-6).map(s => s.slice(0, 20)) })))}; not sent: ${JSON.stringify(await Promise.all(others.map(p => p.page.locator('.note:visible').count())))}`); });
    await dev.page.waitForTimeout(150);
    await dev.page.screenshot({ path: `test-results/${OUT}chat-${name}.png` });
    const bad = await dev.page.evaluate(() => {
      const box = e => e.getBoundingClientRect(), overfull = ['Your turn', 'Meenakshi R is playing'].flatMap(t => [...document.querySelectorAll('.chat .tab')].map(tab => { const turn = document.querySelector('.chathead .turn'); turn.hidden = false; turn.textContent = t; turn.classList.toggle('mine', t === 'Your turn'); tab.click(); const head = document.querySelector('.chathead'), h2 = head.querySelector('h2'); return head.scrollWidth > head.clientWidth + 1 || h2.scrollWidth > h2.clientWidth + 1 ? `${h2.textContent} + ${t}` : ''; })).filter(Boolean)[0], last = Math.max(...[...document.querySelectorAll('.chat .tab, .choices')].map(e => box(e).bottom)), chat = box(document.querySelector('.chat')), said = [...document.querySelectorAll('.bubble')].map(box), b = box(document.querySelector('svg.board'));
      return [last > innerHeight || [...document.querySelectorAll('.chat .tab, .chat .small')].some(e => box(e).right > chat.right - 4) || chat.top < 0 ? 'the clips are off screen' : '', overfull ? `the top row does not fit: ${overfull}` : '', said.some(s => s.left < 0 || s.top < 0 || s.right > innerWidth || s.bottom > innerHeight) ? 'a message is off screen' : '', said.some((s, i) => [chat, ...said.slice(i + 1)].some(o => s.left < o.right - 1 && o.left < s.right - 1 && s.top < o.bottom - 1 && o.top < s.bottom - 1)) ? 'a message is covered' : '', b.width < 110 ? `board only ${b.width}px` : ''].filter(Boolean).join(', ');
    });
    must(!bad, `chat, ${name}: ${bad}`);
  }
  await dev.page.setViewportSize({ width: 390, height: 844 });
  await dev.page.getByRole('button', { name: 'Mute', exact: true }).click();
  await dev.page.locator('.mutes button', { hasText: 'Kabir' }).click();
  await kabir.page.getByRole('button', { name: 'Send 😭' }).click();
  await sees(host, '😭');
  must(!(await dev.page.evaluate(() => window.said.some(s => s.includes('😭')))), 'a muted player was still shown');
  for (const p of [dev, host]) await p.page.getByRole('button', { name: 'Close', exact: true }).click();
  await host.page.waitForFunction(() => !document.querySelector('.bubble'), null, { timeout: 15_000 });
  say('messages disappear, muting works, and chat fits every screen size');

  // As an earlier version left it: a saved game with its messages.
  await dev.page.evaluate(() => addEventListener('pagehide', () => { const all = JSON.parse(localStorage['ludo.rooms']); for (const k of Object.values(all)) k.chat = [{ id: 1, seat: 0, text: 'old message' }]; localStorage['ludo.rooms'] = JSON.stringify(all); }));
  await dev.page.reload();
  await dev.page.locator('.game').waitFor();
  must(!(await dev.page.evaluate(() => localStorage['ludo.rooms'].includes('old message'))), 'messages saved by an earlier version are still there');
  await agree(all, 'after a refresh');
  for (const p of [dev, host]) must(!(await p.page.evaluate(t => JSON.stringify(localStorage).includes(t), clip)), 'a message was kept on the device');
  must(!(await dev.page.evaluate(() => window.said.length)), 'old messages came back after a refresh');
  say('a player refreshed and is back in the same seat');

  await kabir.page.goto('about:blank');
  await host.page.locator('.card.away').waitFor();
  const rest = all.filter(p => p !== kabir);
  await play(rest, n => n >= 8);
  await kabir.page.goto(`${url}#${code}`);
  await kabir.page.locator('.game').waitFor();
  await host.page.locator('.card.away').waitFor({ state: 'detached' });
  await agree(all, 'after a dropout');
  say('a player dropped out, play went on, and they returned');

  await host.page.goto('about:blank');
  const guests = all.slice(1);
  await play(guests, async n => n >= 10);
  await agree(guests, 'after the host left');
  say('the creator closed the page and another device took over, with the game kept');

  await host.page.goto(url);
  await host.page.getByRole('button', { name: `Continue ${code}` }).click();
  await host.page.locator('.game').waitFor();
  await play(all, n => n >= 20);
  await agree(all, 'after the old host returned');
  say('the creator came back from "Your open game", and play went on');

  const ravi = all[5];
  await ravi.page.getByRole('button', { name: 'Exit room' }).click();
  must(!(await ravi.page.getByRole('dialog').getByRole('button', { name: 'Stop and exit' }).count()), 'a normal player was offered to stop the game');
  await ravi.page.getByRole('dialog').getByRole('button', { name: 'Exit room' }).click();
  await host.page.getByText('Left the room').waitFor();
  await ravi.page.getByRole('button', { name: `Continue ${code}` }).waitFor();
  await ravi.page.screenshot({ path: 'test-results/open-game-phone.png' });
  await fits(ravi, 'lobby with an open game');
  await ravi.page.getByRole('button', { name: `Continue ${code}` }).click();
  await ravi.page.locator('.game').waitFor();
  await agree(all, 'after a player left and continued');
  // The creator exits without stopping, comes back, and only then stops it.
  await host.page.getByRole('button', { name: 'Exit room' }).click();
  await host.page.screenshot({ path: `test-results/${OUT}exit-computer.png` });
  await host.page.getByRole('dialog').getByRole('button', { name: 'Exit room' }).click();
  await ravi.page.locator('.card.away').waitFor();
  await host.page.getByRole('button', { name: `Continue ${code}` }).click();
  await host.page.locator('.game').waitFor();
  await agree(all, 'after the creator exited and continued');
  await kabir.page.getByRole('button', { name: 'Exit room' }).click();
  await kabir.page.screenshot({ path: `test-results/${OUT}exit-phone.png` });
  await kabir.page.getByRole('button', { name: 'Keep playing' }).click();
  await host.page.getByRole('button', { name: 'Exit room' }).click();
  await host.page.getByRole('dialog').getByRole('button', { name: 'Stop and exit' }).click();
  await Promise.all(all.slice(1).map(p => p.page.getByText('The creator stopped this game').waitFor()));
  must(!(await ravi.page.getByRole('button', { name: /^Continue/ }).count()), 'a stopped game was still offered');
  say('every player can exit and return; only the creator\'s "Stop and exit" ends it for all');
  await turnedAway;
  must(!alarms.length, `an honest game was called unfair: ${alarms[0]}`);
  must(!errors.length, errors[0]);
} catch (e) {
  failed = true;
  console.log(`FAIL  ${e.message}`);
  for (const [i, p] of browser.contexts().flatMap(c => c.pages()).entries()) await p.screenshot({ path: `test-results/fail-${i}.png` }).catch(() => {});
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
void peers;
