// Renders the brand site's social share image (brand/public/og.png, 1200 x 630) from the hero:
// the built site is served locally, the living map is forced on (headless Chromium draws WebGL in
// software), and the first screen is captured in the light theme, with reduced motion so the frame
// is still.
// Needs `ffmpeg`. Run from apps/web: `node scripts/brand-og.mjs`. The PNG is committed; re-run it when the hero
// changes. Needs `pnpm build:site` to have run (this script builds it itself).
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = fileURLToPath(new URL('../brand/public/og.png', import.meta.url));
const url = 'http://localhost:5174/';
const work = mkdtempSync(path.join(tmpdir(), 'offlead-og-'));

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
  // Reduced motion: the map is a still frame, the loop is drawn at once and nothing is mid-reveal.
  const context = await browser.newContext({
    viewport: { width: 1200, height: 630 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    bypassCSP: true, // the script adds one style rule
  });
  const page = await context.newPage();
  await page.addInitScript('window.__offleadForce3d = true');
  await page.goto(url);
  await page.waitForSelector('.hero.live', { timeout: 60_000 });
  await page.evaluate('document.fonts.ready');
  await page.waitForTimeout(1500);
  // The pause button is page chrome, not part of the picture.
  await page.addStyleTag({ content: '.motion-btn{display:none!important}' });
  await page.waitForTimeout(600); // the page's 0.2 s transitions run first
  const raw = path.join(work, 'og-raw.png');
  await page.screenshot({ path: raw, type: 'png' });
  // The map's grain makes a plain PNG about 770 KB; an 80-colour palette brings it under 300 KB.
  const palette = path.join(work, 'palette.png');
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-i',
    raw,
    '-vf',
    'palettegen=max_colors=80:stats_mode=full',
    palette,
  ]);
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-i',
    raw,
    '-i',
    palette,
    '-lavfi',
    'paletteuse=dither=bayer:bayer_scale=5',
    target,
  ]);
} finally {
  await browser?.close();
  server.kill();
}
console.log(`wrote ${target}`);
