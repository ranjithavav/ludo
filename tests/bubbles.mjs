// Everyone speaks at once, from every seat, in every room size, on every screen size: no message may be dropped or covered.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await (await createServer({ server: { port: 0 }, logLevel: 'error', cacheDir: 'node_modules/.vite-bubbles' })).listen();
const browser = await chromium.launch({ channel: 'msedge' });
let failed = false, checks = 0;
try {
  const page = await browser.newPage();
  await page.goto(`${server.resolvedUrls.local[0]}test.html?size=2`);
  await page.waitForSelector('.die');
  for (const [name, width, height] of [['phone', 390, 844], ['small', 360, 640], ['narrow', 320, 640], ['short', 390, 560], ['sideways', 844, 390], ['tablet', 820, 1180], ['computer', 1440, 900]]) {
    await page.setViewportSize({ width, height });
    const bad = await page.evaluate(async () => {
      const [{ GameScreen }, { ChatBox }, { newGame }] = await Promise.all([import('/src/ui/gameScreen.ts'), import('/src/ui/chat.ts'), import('/src/game/rules.ts')]);
      const { VOICES } = await import('/src/chat/phrases.ts'), long = VOICES.flatMap(v => v.clips).sort((a, b) => b.text.length - a.text.length)[0].text;
      const root = document.querySelector('#app'), bad = [], names = ['Ravi', 'Meenakshi R', 'മീര', 'Al', 'Kabir', 'Christopher'];
      let n = 0;
      for (const size of [2, 4, 6]) for (let you = 0; you < size; you++) for (const open of [false, true]) for (const last of [null, 0, size - 1]) {
        root.replaceChildren();
        const screen = new GameScreen(root, newGame(size), { names: names.slice(0, size), avatars: names.slice(0, size).map(() => '🙂'), you, code: 'ABCDEF', controls: p => p === you, onRoll() {}, onMove() {}, onLeave() {}, onAgain() {} });
        const chat = new ChatBox(() => true, on => { root.querySelector('.game').classList.toggle('chatting', on); screen.placeBubbles(); });
        screen.foot.append(chat.bar, chat.panel);
        chat.toggle(open);
        for (let p = 0; p < size; p++) screen.bubble(p, '👏');
        if (last !== null) screen.bubble(last, long);
        const all = [...root.querySelectorAll('.bubble')], box = all.map(e => e.getBoundingClientRect()), panel = open ? [chat.panel.getBoundingClientRect()] : [];
        const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        const what = `${size} players, seat ${you}, chat ${open ? 'open' : 'closed'}${last === null ? '' : `, long clip from ${last}`}`;
        n++;
        if (new Set(all.map(e => e.querySelector('small').textContent)).size < size) bad.push(`${what}: ${size - all.length} dropped`);
        if (box.some(b => b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight)) bad.push(`${what}: off screen`);
        if (box.some((b, i) => [...panel, ...box.slice(i + 1)].some(o => hit(b, o)))) bad.push(`${what}: covered`);
        screen.destroy();
      }
      return { bad, n };
    });
    checks += bad.n;
    failed ||= bad.bad.length > 0;
    console.log(bad.bad.length ? `FAIL  ${name}: ${bad.bad.length} of ${bad.n}, such as ${bad.bad.slice(0, 3).join('; ')}` : `ok    ${name}: ${bad.n} ways`);
  }
} catch (e) { failed = true; console.log(`FAIL  ${e.message}`); }
await browser.close();
process.exit(failed ? 1 : 0);
