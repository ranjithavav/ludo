// How heavy the game is for a slow phone (processor slowed 6 times). Prints numbers to compare.
import { chromium } from 'playwright-core';
import { createServer, preview } from 'vite';

const [dev, site] = await Promise.all([createServer({ server: { port: 0 }, logLevel: 'error', cacheDir: 'node_modules/.vite-speed' }).then(s => s.listen()), preview({ preview: { port: 0 }, logLevel: 'error' })]);
const browser = await chromium.launch({ channel: 'msedge' });
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/** Work done in the page and in drawing while `run` goes on, per second. */
async function trace(page, cdp, run) {
  const events = [], add = e => events.push(...e.value);
  cdp.on('Tracing.dataCollected', add);
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc'] } });
  const t0 = Date.now(), frames = page.evaluate(() => new Promise(r => { let n = 0, late = 0, last = performance.now(); const f = t => { n++; if (t - last > 34) late++; last = t; window.stopCount ? r([n, late]) : requestAnimationFrame(f); }; window.stopCount = false; requestAnimationFrame(f); }));
  await run();
  await page.evaluate(() => { window.stopCount = true; });
  const [n, late] = await frames, secs = (Date.now() - t0) / 1000, done = new Promise(r => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', add);
  const sum = (...names) => (events.filter(e => e.ph === 'X' && names.includes(e.name)).reduce((a, e) => a + e.dur, 0) / 1000 / secs).toFixed(0).padStart(5);
  return `${(n / secs).toFixed(0).padStart(3)} frames/s, ${late} late | ms of work per second: script${sum('FunctionCall', 'FireAnimationFrame')} style${sum('UpdateLayoutTree')} layout${sum('Layout')} paint${sum('PrePaint', 'Paint')} drawing${sum('RasterTask')}`;
}

try {
  { // Opening the lobby on a slow connection
    const page = await (await browser.newContext({ ...phone, serviceWorkers: 'block' })).newPage(), cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 75e4 / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const files = {};
    cdp.on('Network.loadingFinished', e => { files.total = (files.total ?? 0) + e.encodedDataLength; });
    await page.goto(site.resolvedUrls.local[0], { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({ paint: performance.getEntriesByType('paint').at(-1)?.startTime, nodes: document.querySelectorAll('*').length, list: performance.getEntriesByType('resource').map(x => `${x.name.split('/').pop()} ${(x.encodedBodySize / 1024).toFixed(0)}KB @${x.startTime.toFixed(0)}-${x.responseEnd.toFixed(0)}`) }));
    console.log(`lobby   shows after ${r.paint?.toFixed(0)} ms, ${(files.total / 1024).toFixed(0)} KB, ${r.nodes} elements`);
    if (process.argv.includes('-v')) console.log('  ' + r.list.join('\n  '));
    await page.context().close();
  }
  for (const size of [4, 6]) {
    const page = await (await browser.newContext(phone)).newPage(), cdp = await page.context().newCDPSession(page);
    await page.goto(`${dev.resolvedUrls.local[0]}test.html?size=${size}`);
    await page.waitForSelector('.die');
    await page.waitForTimeout(500);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    console.log(`${size} seats, waiting for a roll:  ${await trace(page, cdp, () => page.waitForTimeout(3000))}`);
    console.log(`${size} seats, playing:            ${await trace(page, cdp, async () => {
      const end = Date.now() + 9000;
      while (Date.now() < end) {
        await page.evaluate(() => { const d = document.querySelector('.die:not(:disabled)'); if (d) return d.click(); const t = document.querySelector('.movable'); t?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
        await page.waitForTimeout(100);
      }
    })}`);
    await page.context().close();
  }
} catch (e) { console.log(`FAIL  ${e.message}`); process.exitCode = 1; }
await browser.close();
process.exit();
