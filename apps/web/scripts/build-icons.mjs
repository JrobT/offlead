// Builds Offlead's icons and store graphics from Teemo's drawing (ICONS task).
// Run from apps/web: `node scripts/build-icons.mjs`. Everything it writes is committed; re-run it
// only when the design changes (or Teemo is redrawn in src/ui/teemo/art.ts), then look at the
// contact sheet: `node scripts/icons-contact-sheet.mjs`.
//
// Writes
//   public/            favicon.svg, favicon.ico, apple-touch-icon.png, icon-{192,512}.png,
//                      icon-maskable-{192,512}.png, manifest.webmanifest
//   android/app/src/main/res/
//                      drawable/ic_launcher_foreground.xml, ic_launcher_monochrome.xml, ic_splash.xml,
//                      mipmap-*/ic_launcher.png and ic_launcher_round.png (legacy, every density)
//   docs/play-assets/  play-icon-512.png, feature-graphic-1024x500.png
// The artwork is in scripts/icons/art.mjs; the adaptive icon's background colour, the adaptive
// icon XML and the splash theme are plain Android resources edited by hand.
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  androidVector,
  bust,
  bustMono,
  COLOR,
  disc,
  DISC_TIGHT,
  ellipse,
  onCanvas,
  sitting,
  square,
  svgDocument,
  toSvg,
} from './icons/art.mjs';
import { recompressPng } from './icons/png.mjs';

const web = fileURLToPath(new URL('../', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const res = `${web}android/app/src/main/res`;

const written = [];
async function write(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  written.push(path.replace(repo, ''));
}

// ---------------------------------------------------------------------------
// The icon in each of its shapes. Sizes are fractions of the canvas.
// ---------------------------------------------------------------------------

/** Pine background, mint disc, Teemo's bust. `bg`: 'square' | 'rounded' | 'circle' | 'none'. */
function iconNodes(size, { bg = 'rounded', discR = 0.39, detail = 'full', view } = {}) {
  const c = size / 2;
  const nodes = [];
  if (bg === 'square') nodes.push(square(size, COLOR.pine));
  if (bg === 'rounded') nodes.push(square(size, COLOR.pine, size * 0.22));
  if (bg === 'circle') nodes.push(disc(c, c, c, COLOR.pine));
  nodes.push(disc(c, c, discR * size, COLOR.mint));
  nodes.push(onCanvas(bust(detail, view), { cx: c, cy: c, r: discR * size }, view));
  return nodes;
}

const svgIcon = (size, options, title) => svgDocument(size, iconNodes(size, options), { title });

// ---------------------------------------------------------------------------
// The feature graphic (1024 x 500): the wordmark, a walking loop and Teemo
// ---------------------------------------------------------------------------

/** A smooth closed curve through the points (Catmull-Rom as cubic Beziers). */
function closedSpline(pts) {
  const n = pts.length;
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return `${d}Z`;
}

function featureGraphic() {
  const k = 3.3; // Teemo's 120 box -> px
  const cx = 770; // the disc's centre; the wordmark sits to its left
  const cy = 250;
  const tx = cx - 60 * k + 24;
  const ty = cy - 57 * k;
  // The loop: a ring in the route colour on its white casing, the way the map draws one (DESIGN.md
  // section 5), around the disc, with the start dot where the walk begins.
  // Not a perfect circle: a walked loop wobbles.
  const pts = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * 2 * Math.PI;
    const r = 224 + 11 * Math.sin(2 * a + 1) + 7 * Math.sin(3 * a + 2);
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
  const ring = closedSpline(pts);
  const [sx, sy] = pts[6]; // the start, on the wordmark's side
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'Nunito Variable';font-weight:800 900;src:url('file://${web}src/assets/fonts/nunito-latin-wght-normal.woff2') format('woff2-variations')}
html,body{margin:0;width:1024px;height:500px;overflow:hidden;background:${COLOR.pine}}
.wrap{position:relative;width:1024px;height:500px}
svg{position:absolute;inset:0}
.word{position:absolute;left:64px;top:0;height:500px;display:flex;align-items:center;
 font:900 132px/1 'Nunito Variable',ui-rounded,system-ui,sans-serif;letter-spacing:-0.015em;color:${COLOR.white}}
</style></head><body><div class="wrap">
<svg viewBox="0 0 1024 500" width="1024" height="500" xmlns="http://www.w3.org/2000/svg">
 <path d="${ring}" fill="none" stroke="${COLOR.white}" stroke-width="22" stroke-linejoin="round"/>
 <path d="${ring}" fill="none" stroke="${COLOR.berry}" stroke-width="14" stroke-linejoin="round"/>
 <circle cx="${cx}" cy="${cy}" r="196" fill="${COLOR.mint}"/>
 <path d="${ellipse(cx, cy + 52 * k + 4, 120, 12)}" fill="#5DB784"/>
 ${toSvg({ place: { x: tx, y: ty, scale: k }, children: sitting().children })}
 <circle cx="${sx}" cy="${sy}" r="19" fill="${COLOR.white}"/>
 <circle cx="${sx}" cy="${sy}" r="12.5" fill="${COLOR.mint}"/>
</svg>
<div class="word">offlead</div>
</div></body></html>`;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

async function renderSvg(page, svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  return recompressPng(
    await page.screenshot({
      type: 'png',
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    }),
  );
}

/** An .ico holding PNG images (every browser since IE 9 reads them). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, at);
    head.writeUInt8(size >= 256 ? 0 : size, at + 1);
    head.writeUInt16LE(1, at + 4); // colour planes
    head.writeUInt16LE(32, at + 6); // bits per pixel
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1, colorScheme: 'light' });
  const px = async (size, options) => renderSvg(page, svgIcon(size, options), size);

  // --- web ---------------------------------------------------------------
  const faviconSvg = svgIcon(
    64,
    { bg: 'rounded', discR: 0.45, detail: 'small', view: DISC_TIGHT },
    'Offlead',
  );
  await write(`${web}public/favicon.svg`, faviconSvg);
  const tight = { bg: 'rounded', discR: 0.45, detail: 'small', view: DISC_TIGHT };
  await write(
    `${web}public/favicon.ico`,
    ico(
      await Promise.all([16, 32, 48].map(async (size) => ({ size, png: await px(size, tight) }))),
    ),
  );
  // iOS rounds the corners itself and wants no transparency: full bleed.
  await write(`${web}public/apple-touch-icon.png`, await px(180, { bg: 'square', discR: 0.39 }));
  for (const size of [192, 512]) {
    await write(`${web}public/icon-${size}.png`, await px(size, { bg: 'rounded', discR: 0.39 }));
    // Maskable: full bleed, and the whole disc inside the 80% safe circle (radius 40%).
    await write(
      `${web}public/icon-maskable-${size}.png`,
      await px(size, { bg: 'square', discR: 0.34 }),
    );
  }
  const manifest = {
    name: 'Offlead',
    short_name: 'Offlead',
    description: 'Dog walks that fit the time you have: three loops from your door.',
    lang: 'en-GB',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#FFFFFF',
    theme_color: '#FFFFFF',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  };
  await write(`${web}public/manifest.webmanifest`, `${JSON.stringify(manifest, null, 2)}\n`);

  // --- Android -----------------------------------------------------------
  const generated =
    'Generated by apps/web/scripts/build-icons.mjs from Teemo (src/ui/teemo/art.ts). Do not edit by hand.';
  // The adaptive icon: a 108dp canvas, of which the launcher shows a 72dp window (66dp is always safe).
  await write(
    `${res}/drawable/ic_launcher_foreground.xml`,
    androidVector(
      108,
      [disc(54, 54, 33, COLOR.mint), onCanvas(bust('full'), { cx: 54, cy: 54, r: 33 })],
      generated,
    ),
  );
  // Themed icons (Android 13+): one shape, tinted by the system, with the eye and collar cut out.
  await write(
    `${res}/drawable/ic_launcher_monochrome.xml`,
    androidVector(108, [onCanvas(bustMono(), { cx: 54, cy: 54, r: 33 })], generated),
  );
  // The splash (Android 12 windowSplashScreenAnimatedIcon): 288dp, shown through a 192dp circle.
  await write(
    `${res}/drawable/ic_splash.xml`,
    androidVector(
      288,
      [disc(144, 144, 88, COLOR.mint), onCanvas(bust('full'), { cx: 144, cy: 144, r: 88 })],
      generated,
    ),
  );
  // Legacy launcher icons (Android 7.x and below ignore the adaptive one), every density.
  const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [name, size] of Object.entries(densities)) {
    const detail = size <= 72 ? 'small' : 'full';
    await write(
      `${res}/mipmap-${name}/ic_launcher.png`,
      await px(size, { bg: 'rounded', discR: 0.38, detail }),
    );
    await write(
      `${res}/mipmap-${name}/ic_launcher_round.png`,
      await px(size, { bg: 'circle', discR: 0.38, detail }),
    );
  }

  // --- Play --------------------------------------------------------------
  // Full bleed: Play rounds the corners and adds its own shadow.
  await write(
    `${repo}docs/play-assets/play-icon-512.png`,
    await px(512, { bg: 'square', discR: 0.39 }),
  );
  await page.setViewportSize({ width: 1024, height: 500 });
  await page.setContent(featureGraphic());
  await page.evaluate('document.fonts.ready');
  await write(
    `${repo}docs/play-assets/feature-graphic-1024x500.png`,
    recompressPng(
      await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1024, height: 500 } }),
    ),
  );
} finally {
  await browser.close();
}
for (const file of written) console.log(`wrote ${file}`);
