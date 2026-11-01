// Renders the brand site's hero posters (brand/assets/poster-<size>-<theme>.webp): the living map
// without the words, drawn with the real shader on the built site. The poster is the hero's first
// paint (the LCP image) and the whole hero when the map cannot run (no WebGL, save-data, a weak
// device). Run from apps/web: `node scripts/brand-poster.mjs`. Needs `cwebp`. The WebP files are
// committed; re-run when the map, its framing or the colours change.
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const assets = path.join(root, 'brand/assets');
const url = 'http://localhost:5174/';
const work = mkdtempSync(path.join(tmpdir(), 'offlead-poster-'));

const SIZES = {
  desktop: { width: 1440, height: 900, scale: 1, quality: 62 },
  phone: { width: 390, height: 844, scale: 2, quality: 60 },
};

execFileSync('pnpm', ['build:site'], { cwd: root, stdio: 'inherit' });
const server = spawn('pnpm', ['preview:site'], { cwd: root, stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 40; i++) {
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 250));
  }
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  for (const [size, v] of Object.entries(SIZES)) {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width: v.width, height: v.height },
        deviceScaleFactor: v.scale,
        colorScheme: theme,
        bypassCSP: true,
      });
      const page = await context.newPage();
      await page.addInitScript('window.__offleadForce3d = true');
      await page.goto(url);
      await page.waitForSelector('.hero.live', { timeout: 60_000 });
      // Only the map: no words, no bars; the loop drawn in full (the first draw takes 2.4 s).
      await page.addStyleTag({
        content:
          '.hero-copy,.map-note,.motion-btn,.nav,.hero .poster{visibility:hidden!important}' +
          '.drawn{transition:none!important}',
      });
      await page.waitForTimeout(3500);
      const png = path.join(work, `${size}-${theme}.png`);
      await page.locator('.hero').screenshot({ path: png });
      execFileSync('cwebp', [
        '-quiet',
        '-q',
        String(v.quality),
        '-m',
        '6',
        png,
        '-o',
        path.join(assets, `poster-${size}-${theme}.webp`),
      ]);
      await context.close();
    }
  }
} finally {
  await browser?.close();
  server.kill();
}
writeFileSync(path.join(work, 'done'), '');
console.log('wrote the four posters in', assets);
