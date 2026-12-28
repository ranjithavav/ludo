// Checks that Chrome and Edge will offer to install the game, and that it opens without internet.
// Uses the built site, or a published one: node tests/install.mjs https://...
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = process.argv[2] ? null : await preview({ preview: { port: 0 }, logLevel: 'error' });
const url = process.argv[2] ?? server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'msedge' });
let failed = false;
const must = (ok, what) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${what}`); failed ||= !ok; };
try {
  const ctx = await browser.newContext(), page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => 0));
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const cdp = await ctx.newCDPSession(page);
  const manifest = await cdp.send('Page.getAppManifest');
  must(manifest.url && !manifest.errors.length, `the browser reads the app details ${JSON.stringify(manifest.errors)}`);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // Test windows are private ones, where browsers never offer installing. Nothing else may be wrong.
  const wrong = installabilityErrors.filter(e => e.errorId !== 'in-incognito');
  must(!wrong.length, `the browser accepts it as an installable app ${JSON.stringify(wrong)}`);
  // Every picture the page and the app details name must exist, at the size they claim.
  const pictures = await page.evaluate(async () => {
    const at = document.querySelector('link[rel=manifest]').href, m = await (await fetch(at)).json();
    const list = [...m.icons, ...m.screenshots].map(i => [new URL(i.src, at).href, i.sizes]);
    for (const l of document.querySelectorAll('link[rel=icon], link[rel=apple-touch-icon]')) list.push([l.href, l.sizes.value || '180x180']);
    const og = n => document.querySelector(`meta[property='og:${n}']`).content;
    list.push([new URL('icons/' + og('image').split('/').pop(), location.href).href, `${og('image:width')}x${og('image:height')}`]);
    const bad = [];
    for (const [src, size] of list) { const i = new Image(); i.src = src; await i.decode().catch(() => {}); if (`${i.naturalWidth}x${i.naturalHeight}` !== size) bad.push(`${src} is ${i.naturalWidth}x${i.naturalHeight}, not ${size}`); }
    return { bad, count: list.length };
  });
  must(!pictures.bad.length, `all ${pictures.count} icons and pictures load at the right size ${pictures.bad.join('; ')}`);
  const button = page.getByRole('button', { name: 'Install app' });
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = async () => { window.asked = true; };
    dispatchEvent(e);
  });
  await button.click();
  must(await page.evaluate(() => window.asked), 'the Install app button opens the browser\'s install question');
  must(!(await button.isVisible()), 'the button goes away afterwards');
  await page.waitForTimeout(500);
  // The page itself gets stuck on the way: the saved one opens instead of a blank screen.
  if (server) {
    let stuck = 0;
    await ctx.route(url, async r => { stuck++; await new Promise(done => setTimeout(done, 9000)); await r.abort().catch(() => {}); });
    const t = Date.now();
    await page.reload({ waitUntil: 'commit' });
    await page.getByText('How many are playing?').waitFor();
    const took = Date.now() - t;
    must(stuck === 1 && took > 2000 && took < 6000, `the saved game opens when the connection is stuck, after ${took} ms (${stuck})`);
    await ctx.unroute(url);
  }
  await ctx.setOffline(true);
  await page.reload();
  must(await page.getByText('How many are playing?').isVisible(), 'the game opens without internet');
} catch (e) { must(false, e.message); }
await browser.close();
process.exit(failed ? 1 : 0);
