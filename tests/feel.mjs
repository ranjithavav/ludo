// Sounds, the sound button, each player's own dice, and no zooming: two players in real browser windows.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { PeerServer } from 'peer';
import { mkdirSync } from 'node:fs';

mkdirSync('test-results', { recursive: true });
PeerServer({ port: 9197, path: '/', host: '127.0.0.1' });
const server = await createServer({ server: { port: 0 }, logLevel: 'error', cacheDir: 'node_modules/.vite-feel' });
await server.listen();
const url = `${server.resolvedUrls.local[0]}?peer=9197&relay=9`, browser = await chromium.launch({ channel: 'msedge' });
const must = (ok, what) => { if (!ok) throw Error(what); };
const errors = [];
const open = async (o = {}) => {
  const p = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, ...o })).newPage();
  p.setDefaultTimeout(20_000);
  p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(() => { window.heard = 0; window.clips = []; const stop = AudioBufferSourceNode.prototype.stop; AudioBufferSourceNode.prototype.stop = function (...a) { if (this.clip) this.clip.stopped = true; return stop.apply(this, a); }; for (const s of [OscillatorNode.prototype, AudioBufferSourceNode.prototype]) { const real = s.start; s.start = function (...a) { if (this.buffer?.duration > 0.5) window.clips.push(this.clip = { from: this.context.currentTime, length: this.buffer.duration, peak: this.buffer.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0) }); else if (this.context instanceof AudioContext) window.heard++; return real.apply(this, a); }; } });
  return p;
};
const heard = p => p.evaluate(() => { const n = window.heard; window.heard = 0; return n; });
try {
  const [a, b] = [await open(), await open()];
  await a.goto(url);
  // Every sound can be heard, does not distort, and is over quickly.
  const loud = await a.evaluate(async () => {
    const { SOUNDS } = await import('/src/ui/sound.ts'), out = {};
    for (const [name, make] of Object.entries(SOUNDS)) {
      const c = new OfflineAudioContext(1, 44100 * 1.5, 44100);
      make(c, 0);
      const d = (await c.startRendering()).getChannelData(0);
      let peak = 0, end = 0;
      d.forEach((v, i) => { peak = Math.max(peak, Math.abs(v)); if (Math.abs(v) > 0.01) end = i; });
      out[name] = [+peak.toFixed(2), +(end / 44100).toFixed(2)];
    }
    return out;
  });
  for (const [name, [peak, end]] of Object.entries(loud)) must(peak > 0.1 && peak <= 1 && end < 1, `${name} sound: loudness ${peak}, ${end}s`);
  console.log(`ok    sounds [loudness, seconds]: ${JSON.stringify(loud)}`);

  await a.getByLabel('Your name').fill('Asha');
  await a.getByRole('button', { name: '2 players' }).tap();
  await a.getByRole('button', { name: 'Create 2-player room' }).tap();
  const code = (await a.locator('.bigcode').textContent()).trim();
  await b.goto(`${url}#${code}`);
  await b.getByLabel('Your name').fill('Dev');
  await b.getByRole('button', { name: 'Join room' }).tap();
  await Promise.all([a, b].map(p => p.locator('.game').waitFor()));
  await b.waitForTimeout(1800);
  must(await a.locator('.die').count() === 2, 'not one dice for each player');

  /** Rolls once for whoever has the turn. The number on their dice must be the number in words, on both screens. */
  const roll = async () => {
    const p = await Promise.any([a, b].map(async x => { await x.locator('.die:not(:disabled), .movable').first().waitFor(); return x; }));
    if (!(await p.locator('.die:not(:disabled)').count())) { await p.locator('.movable .body').first().tap({ force: true }); await p.waitForTimeout(1500); return false; }
    must(await p.locator('.die:not(:disabled)').count() === 1 && await p.locator('.card.active .die:not(:disabled)').count() === 1, "somebody else's dice can be tapped");
    const words = [a, b].map(x => x.waitForFunction(() => { const m = /rolled (\d)/.exec(document.querySelector('.title').textContent); return m && { n: +m[1], pips: document.querySelectorAll('.card.active .die .pip').length }; }, null, { polling: 20 }).then(h => h.jsonValue()));
    await p.locator('.die:not(:disabled)').tap();
    const seen = await Promise.all(words);
    must(seen.every(s => s.n === seen[0].n && s.pips === s.n), `dice show ${JSON.stringify(seen)}`);
    return true;
  };
  await heard(a); await heard(b);
  while (!(await roll()));
  for (const p of [a, b]) must(await heard(p) >= 10, 'no dice sound');
  console.log('ok    the dice sounds on both phones, and shows the number rolled');
  await a.waitForTimeout(1500);
  await a.evaluate(() => { document.querySelector('.game .foot').scrollIntoView(); });
  for (const p of [a, b]) await heard(p);
  await a.locator('.chatbar .emoji').first().tap();
  await b.locator('.bubble').waitFor();
  must(await heard(b) === 2, 'no sound for a chat message');
  must(await heard(a) === 0, 'my own message made a sound');
  console.log('ok    an emoji sounds for the other player');

  // Voice clips: heard by both, one after another, and cut short when sound is turned off.
  const clips = p => p.evaluate(() => { const c = window.clips; window.clips = []; return c; });
  const speak = async (p, tab, words) => { await p.getByRole('button', { name: 'Voice messages' }).tap(); await p.getByRole('button', { name: tab }).tap(); await p.getByRole('button', { name: words }).tap(); };
  await b.waitForFunction(() => performance.getEntriesByType('resource').filter(r => r.initiatorType === 'fetch' && r.name.includes('.mp3')).length === 21);
  await clips(a); await clips(b);
  await Promise.all([speak(a, 'Winning', 'ചുമ്മാ തീ!'), speak(b, 'Too slow', 'അവിടെ ഉറങ്ങിപ്പോയോ?')]);
  await b.waitForTimeout(4000);
  for (const p of [a, b]) { const c = (await clips(p)).sort((x, y) => x.from - y.from); must(c.length === 2 && c.every(x => x.peak > 0.3 && x.length > 0.8), `clips played: ${JSON.stringify(c)}`); must(c[1].from >= c[0].from + c[0].length - 0.05, 'two clips talked over each other'); }
  console.log('ok    voice clips play on both phones, one after another');
  await speak(a, 'No 6, or stuck', 'കുടുങ്ങി... നന്നായിട്ട് കുടുങ്ങി!');
  await b.waitForFunction(() => window.clips.length === 1);

  await b.getByRole('button', { name: 'Turn sound off' }).tap();
  await b.waitForFunction(() => window.clips[0].stopped);
  await heard(b);
  await a.locator('.chatbar .emoji').first().tap();
  while (!(await roll()));
  must(await heard(b) === 0, 'sound went on after turning it off');
  await b.reload();
  await b.getByRole('button', { name: 'Turn sound on' }).waitFor();
  console.log('ok    sound can be turned off, and stays off after a refresh');

  // Without animation a roll makes 10 little sounds and a move 2 more. Play until a token has moved.
  const t = await open({ reducedMotion: 'reduce' }), spots = () => t.evaluate(() => [...document.querySelectorAll('.token')].map(x => x.dataset.player + x.dataset.token + x.getAttribute('transform')).sort().join());
  await t.goto(`${server.resolvedUrls.local[0]}test.html?size=2`);
  await t.locator('.die').first().waitFor();
  await t.touchscreen.tap(195, 400);
  await t.waitForTimeout(300);
  for (let i = 0, still = 0, moved = 0; !still || !moved; i++) {
    must(i < 150, 'no token moved');
    await heard(t);
    const before = await spots();
    const rolled = await t.evaluate(() => { const d = document.querySelector('.die:not(:disabled)'); if (d) d.click(); else document.querySelector('.movable')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return !!d; });
    await t.waitForTimeout(120);
    const n = await heard(t);
    if (before === await spots()) { must(!rolled || n === 10, `a roll alone made ${n} sounds`); still++; }
    else { must(n >= (rolled ? 12 : 2), `a move made ${n} sounds`); moved++; }
  }
  console.log('ok    a moving token sounds');

  const cdp = await a.context().newCDPSession(a), scale = () => a.evaluate(() => visualViewport.scale);
  await cdp.send('Input.synthesizePinchGesture', { x: 195, y: 400, scaleFactor: 2.5 });
  must(await scale() === 1, `pinching zoomed to ${await scale()}`);
  await a.touchscreen.tap(195, 175); await a.touchscreen.tap(195, 175);
  await a.waitForTimeout(500);
  must(await scale() === 1, 'a double tap zoomed');
  const keys = await a.evaluate(() => [new WheelEvent('wheel', { ctrlKey: true, cancelable: true, bubbles: true }), ...['+', '-', '='].map(key => new KeyboardEvent('keydown', { key, ctrlKey: true, cancelable: true, bubbles: true })), new WheelEvent('wheel', { cancelable: true, bubbles: true }), new KeyboardEvent('keydown', { key: '-', cancelable: true, bubbles: true })].map(e => { document.body.dispatchEvent(e); return e.defaultPrevented; }));
  must(String(keys) === 'true,true,true,true,false,false', `zoom keys: ${keys}`);
  console.log('ok    pinch, double tap, Ctrl+wheel and Ctrl+plus/minus do not zoom; scrolling and typing are untouched');
  must(!errors.length, errors[0]);
} catch (e) { console.log(`FAIL  ${e.message.split('\n')[0]}`); process.exitCode = 1; }
await browser.close();
process.exit();
