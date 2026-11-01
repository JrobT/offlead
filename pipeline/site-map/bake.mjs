// Bakes the living map's data for the brand site (DESIGN section 10, V4). Run from the repo root:
//   node pipeline/site-map/bake.mjs [workdir]
// Needs network (six OpenFreeMap tiles; cached in the workdir), Playwright's Chromium and `cwebp`.
// Writes apps/web/brand/assets/park.json (the Common's footpaths and three loops, 20, 40 and 60
// minutes) and apps/web/brand/assets/map-mask.webp (R green, G water, B built, shrunk to 770 px).
// Map data is OpenStreetMap, via OpenFreeMap and OpenMapTiles (credited in the site's footer).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const assets = resolve(here, '../../apps/web/brand/assets');
const work = resolve(process.argv[2] ?? '/tmp/offlead-site-map');
mkdirSync(work, { recursive: true });

// 1. The tiles over Clapham Common (z14), named as decode-tiles.mjs reads them.
const { tiles } = await (await fetch('https://tiles.openfreemap.org/planet')).json();
for (const x of [8184, 8185, 8186]) {
  for (const y of [5451, 5452]) {
    const file = resolve(work, `14-${x}-${y}.pbf`);
    if (existsSync(file)) continue;
    const url = tiles[0].replace('{z}', '14').replace('{x}', x).replace('{y}', y);
    writeFileSync(file, Buffer.from(await (await fetch(url)).arrayBuffer()));
  }
}

// 2. Decode them to map.json, then route three loops on the footpaths (seeded: repeatable).
const run = (script) =>
  execFileSync(process.execPath, [resolve(here, script)], { cwd: work, stdio: 'inherit' });
run('decode-tiles.mjs');
run('route-loops.mjs');
copyFileSync(resolve(work, 'vector.json'), resolve(assets, 'park.json'));

// 3. Draw the mask in a browser (bake-mask.html), at 2/3 of a metre a pixel.
const server = createServer((req, res) => {
  const name = (req.url ?? '/').split('?')[0].slice(1);
  const file = name === 'bake-mask.html' ? resolve(here, name) : resolve(work, name);
  if (!existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': name.endsWith('.html') ? 'text/html' : 'application/json' });
  res.end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, ok));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${server.address().port}/bake-mask.html`);
  await page.waitForSelector('body[data-done]', { timeout: 60_000 });
  const dataUrl = await page.evaluate(() => document.getElementById('out').toDataURL('image/png'));
  writeFileSync(resolve(work, 'mask.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));
} finally {
  await browser.close();
  server.close();
}

// 4. Shrink: the shader blurs the mask anyway, so 770 px wide at quality 50 is enough (about 37 KB).
execFileSync('cwebp', ['-quiet', '-resize', '770', '0', '-q', '50', '-m', '6', resolve(work, 'mask.png'), '-o', resolve(assets, 'map-mask.webp')]);
console.log('wrote park.json and map-mask.webp in', assets);
