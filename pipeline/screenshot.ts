// Screenshots preview.html (served by preview-server.ts on 5178) with Playwright.
//   tsx screenshot.ts <out.png> [center=lng,lat] [zoom] [extra query, e.g. avoid=1&name=gb]
import { chromium } from 'playwright';

const [out, center = '-0.1357,51.5074', zoom = '14', extra = ''] = process.argv.slice(2);
if (!out) throw new Error('usage: tsx screenshot.ts <out.png> [lng,lat] [zoom]');

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on(
  'console',
  (m) => ['error', 'warning'].includes(m.type()) && console.error('console:', m.text()),
);
page.on('requestfailed', (r) => console.error('failed:', r.url()));
await page.goto(`http://localhost:5178/?center=${center}&zoom=${zoom}${extra ? `&${extra}` : ''}`);
await page.waitForSelector(`body[data-ready="1"]`, { state: 'attached', timeout: 60_000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
await browser.close();
console.log(`wrote ${out}`);
