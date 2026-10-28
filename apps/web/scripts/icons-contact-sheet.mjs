// Renders the contact sheet for the icons (ICONS task) into docs/evidence/ICONS/, from the files
// the app and the stores actually use: the Android XML is re-read and drawn from its own text
// (translate and scale as the VectorDrawable defines them), not from the build script's data, so
// a mistake in the XML shows up here. Run after `node scripts/build-icons.mjs`, from apps/web.
//   node scripts/icons-contact-sheet.mjs
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const res = `${web}android/app/src/main/res`;
const out = `${repo}docs/evidence/ICONS`;
await mkdir(out, { recursive: true });

const b64 = async (file, type) =>
  `data:${type};base64,${(await readFile(file)).toString('base64')}`;

/** Draw an Android VectorDrawable's XML as SVG (groups: translate, rotation, scale; paths: fill or stroke). */
function vectorToSvg(xml, { tint } = {}) {
  const attr = (tag, name) => new RegExp(`android:${name}="([^"]*)"`).exec(tag)?.[1];
  const w = Number(attr(xml, 'viewportWidth'));
  const h = Number(attr(xml, 'viewportHeight'));
  let body = '';
  for (const [tag] of xml.matchAll(/<(group|path|\/group)\b[^>]*>/g)) {
    if (tag.startsWith('</group')) body += '</g>';
    else if (tag.startsWith('<group')) {
      const tx = attr(tag, 'translateX') ?? 0;
      const ty = attr(tag, 'translateY') ?? 0;
      const rot = attr(tag, 'rotation') ?? 0;
      const sx = attr(tag, 'scaleX') ?? 1;
      const sy = attr(tag, 'scaleY') ?? 1;
      body += `<g transform="translate(${tx} ${ty}) rotate(${rot}) scale(${sx} ${sy})">`;
    } else {
      const d = attr(tag, 'pathData');
      const fill = attr(tag, 'fillColor');
      const stroke = attr(tag, 'strokeColor');
      const evenOdd = attr(tag, 'fillType') === 'evenOdd';
      if (stroke) {
        body += `<path d="${d}" fill="none" stroke="${tint ?? stroke}" stroke-width="${attr(tag, 'strokeWidth')}" stroke-linecap="${attr(tag, 'strokeLineCap')}" stroke-linejoin="${attr(tag, 'strokeLineJoin')}"/>`;
      } else {
        body += `<path d="${d}" fill="${tint ?? fill}"${evenOdd ? ' fill-rule="evenodd"' : ''}/>`;
      }
    }
  }
  return { w, h, body };
}

const xml = async (name) => readFile(`${res}/drawable/${name}.xml`, 'utf8');
const color = async (file, name) =>
  new RegExp(`<color name="${name}">(#[0-9A-Fa-f]{6})</color>`).exec(
    await readFile(file, 'utf8'),
  )?.[1];

const pineBg = await color(`${res}/values/ic_launcher_background.xml`, 'ic_launcher_background');
const splashLight = await color(`${res}/values/ol_colors.xml`, 'ol_splash_background');
const splashDark = await color(`${res}/values-night/ol_colors.xml`, 'ol_splash_background');
if (!pineBg || !splashLight || !splashDark) throw new Error('a colour resource is missing');
const fg = vectorToSvg(await xml('ic_launcher_foreground'));
const monoXml = await xml('ic_launcher_monochrome');
const mono = vectorToSvg(monoXml);
const splash = vectorToSvg(await xml('ic_splash'));

// --- masks (in dp, on the 108dp canvas; the visible window is the central 72dp) -------------
const superellipse = (n) => {
  const pts = [];
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * 2 * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pts.push(
      `${(54 + 36 * Math.sign(c) * Math.abs(c) ** (2 / n)).toFixed(2)} ${(54 + 36 * Math.sign(s) * Math.abs(s) ** (2 / n)).toFixed(2)}`,
    );
  }
  return `M${pts.join('L')}Z`;
};
const MASKS = {
  circle: 'M54 18a36 36 0 1 0 0.01 0Z',
  squircle: superellipse(4),
  'rounded square':
    'M70 18H38a20 20 0 0 0-20 20V70a20 20 0 0 0 20 20H70a20 20 0 0 0 20-20V38a20 20 0 0 0-20-20Z',
};

let uid = 0;
function adaptive({ mask, layers, size, bg }) {
  const id = `m${uid++}`;
  return `<svg width="${size}" height="${size}" viewBox="18 18 72 72" xmlns="http://www.w3.org/2000/svg">
  <defs><clipPath id="${id}"><path d="${MASKS[mask]}"/></clipPath></defs>
  <g clip-path="url(#${id})"><rect x="0" y="0" width="108" height="108" fill="${bg}"/>${layers}</g></svg>`;
}
const colorLayers = `<svg x="0" y="0" width="108" height="108" viewBox="0 0 ${fg.w} ${fg.h}">${fg.body}</svg>`;
// The system tints the monochrome layer with one colour: only its alpha counts.
const themedLayers = (tint) =>
  `<svg x="0" y="0" width="108" height="108" viewBox="0 0 ${mono.w} ${mono.h}">${vectorToSvg(monoXml, { tint }).body}</svg>`;

const launcher = (theme) => {
  const dark = theme === 'dark';
  const wall = dark ? '#111A15' : '#EEF3EF';
  const label = dark ? '#E6EDE8' : '#1B241E';
  const cell = (svg, caption) =>
    `<figure>${svg}<figcaption style="color:${label}">${caption}</figcaption></figure>`;
  const colored = Object.keys(MASKS).map((mask) =>
    cell(adaptive({ mask, layers: colorLayers, size: 120, bg: pineBg }), mask),
  );
  const themed = Object.keys(MASKS)
    .slice(0, 2)
    .map((mask) =>
      cell(
        adaptive({
          mask,
          layers: themedLayers(dark ? '#B7EBC8' : '#0E3B21'),
          size: 120,
          bg: dark ? '#2A3E31' : '#CFE9D6',
        }),
        `themed (Android 13+), ${mask}`,
      ),
    );
  const small = cell(
    adaptive({ mask: 'circle', layers: colorLayers, size: 48, bg: pineBg }),
    '48 px circle',
  );
  return `<section data-name="android-launcher-${theme}" class="launcher" style="background:${wall}"><h3 style="color:${label}">Android adaptive icon on a ${theme} launcher (120 px, 2x of a 60 dp icon)</h3>
  <div class="row">${[...colored, ...themed, small].join('')}</div></section>`;
};

const legacy = async () => {
  const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  const cells = [];
  for (const [d, s] of Object.entries(sizes)) {
    const sq = await b64(`${res}/mipmap-${d}/ic_launcher.png`, 'image/png');
    const rd = await b64(`${res}/mipmap-${d}/ic_launcher_round.png`, 'image/png');
    cells.push(
      `<figure><div class="pair"><img src="${sq}" width="${s}" height="${s}"><img src="${rd}" width="${s}" height="${s}"></div><figcaption>${d} ${s}px, square and round</figcaption></figure>`,
    );
  }
  return `<section data-name="android-legacy-mipmaps" class="plain light"><h3>Legacy mipmaps (Android 7.x and below), real pixels, every density, on a light and a dark launcher</h3>
  <div class="row top">${cells.join('')}</div>
  <div class="row top dark" style="margin-top:16px">${cells.join('')}</div></section>`;
};

const tab = (bgBar, bgTab, fgText, icon) =>
  `<div class="tabbar" style="background:${bgBar}"><div class="tab" style="background:${bgTab};color:${fgText}">${icon}<span>Offlead</span></div></div>`;
const faviconSection = async () => {
  const ico = await b64(`${web}public/favicon.ico`, 'image/x-icon');
  const svg = await b64(`${web}public/favicon.svg`, 'image/svg+xml');
  const item = (src, size) => `<img src="${src}" width="${size}" height="${size}">`;
  const zoom = (src) => `<img class="zoom" src="${src}" width="128" height="128">`;
  const mock = (title, bgBar, bgTab, fg, page) =>
    `<div class="fav" style="background:${page};color:${fg}"><h3>${title}</h3>
    ${tab(bgBar, bgTab, fg, item(svg, 16))}<small>favicon.svg at 16 px, in a tab</small>
    ${tab(bgBar, bgTab, fg, item(ico, 16))}<small>favicon.ico at 16 px, in a tab</small>
    <div class="sizes">${item(svg, 16)}${item(svg, 32)}${item(svg, 48)}<span>svg at 16, 32, 48 px</span></div>
    <div class="sizes">${item(ico, 16)}${item(ico, 32)}${item(ico, 48)}<span>ico at 16, 32, 48 px</span></div>
    <div class="sizes"><img src="${svg}" width="128" height="128">${zoom(ico)}<span>the svg at 128 px, and the ico's 16 px frame magnified 8x</span></div></div>`;
  return `<section data-name="favicons" class="favicons">${mock('Favicon, light browser', '#DEE1E6', '#FFFFFF', '#1F1F1F', '#FFFFFF')}${mock('Favicon, dark browser', '#202124', '#35363A', '#E8EAED', '#171717')}</section>`;
};

const webIcons = async () => {
  const f = (name) => b64(`${web}public/${name}`, 'image/png');
  const [a, i192, i512, m192, m512] = await Promise.all(
    [
      'apple-touch-icon.png',
      'icon-192.png',
      'icon-512.png',
      'icon-maskable-192.png',
      'icon-maskable-512.png',
    ].map(f),
  );
  // The maskable safe zone is a circle of radius 40% of the icon.
  const safe = (src, s) =>
    `<div style="position:relative;width:${s}px;height:${s}px"><img src="${src}" width="${s}" height="${s}"><div style="position:absolute;inset:0;border-radius:50%;box-shadow:0 0 0 2px #FF3B30;margin:${s * 0.1}px"></div></div>`;
  const masked = (src, s) =>
    `<img src="${src}" width="${s}" height="${s}" style="border-radius:50%">`;
  return `<section data-name="web-icons" class="plain light"><h3>Web: apple-touch 180, icon 192 and 512, maskable 512 with its 80% safe circle in red, then masked to a circle</h3>
  <div class="row top">
   <figure><img src="${a}" width="180"><figcaption>apple-touch-icon 180</figcaption></figure>
   <figure><img src="${i192}" width="192"><figcaption>icon-192</figcaption></figure>
   <figure><img src="${i512}" width="256"><figcaption>icon-512 (shown at 256)</figcaption></figure>
   <figure>${safe(m512, 256)}<figcaption>maskable 512, safe zone</figcaption></figure>
   <figure>${masked(m512, 128)}<figcaption>maskable 512, circle mask</figcaption></figure>
   <figure>${masked(m192, 96)}<figcaption>maskable 192, circle mask</figcaption></figure>
  </div></section>`;
};

const splashSection = () => {
  const phone = (bg, label) =>
    `<figure><div class="phone" style="background:${bg}"><svg width="192" height="192" viewBox="0 0 ${splash.w} ${splash.h}">${splash.body}</svg></div><figcaption>${label}</figcaption></figure>`;
  return `<section data-name="android-splash" class="plain light"><h3>Splash (Android 12 windowSplashScreen: the icon drawable on the background colour)</h3>
  <div class="row top">${phone(splashLight, `light, ${splashLight}`)}${phone(splashDark, `dark, ${splashDark}`)}</div></section>`;
};

const playSection = async () => {
  const icon = await b64(`${repo}docs/play-assets/play-icon-512.png`, 'image/png');
  const fgr = await b64(`${repo}docs/play-assets/feature-graphic-1024x500.png`, 'image/png');
  return `<section data-name="play-graphics" class="plain light"><h3>Play: hi-res icon 512 (shown at 256 with Play's rounded mask) and the feature graphic 1024 x 500 (real size)</h3>
  <div class="row top"><figure><img src="${icon}" width="256" height="256" style="border-radius:22%"><figcaption>play-icon-512.png</figcaption></figure>
  <figure><img src="${fgr}" width="1024" height="500"><figcaption>feature-graphic-1024x500.png</figcaption></figure></div></section>`;
};

const css = `
*{box-sizing:border-box}body{margin:0;font:14px/1.4 system-ui,sans-serif;background:#fff;color:#122117;width:1500px}
section{padding:20px 24px}h3{margin:0 0 14px;font:600 15px system-ui}
.launcher .row,.plain .row{display:flex;gap:28px;flex-wrap:wrap;align-items:center}
.row.top{align-items:flex-start}
figure{margin:0;text-align:center}figcaption{margin-top:6px;font-size:12px;opacity:.8}
.plain.light{background:#F4F7F2}.row.dark{background:#111A15;padding:16px;border-radius:12px;color:#E6EDE8}
.row.dark figcaption{color:#E6EDE8}.pair{display:flex;gap:10px}
.favicons{display:flex;gap:24px}.fav{flex:1;padding:18px;border-radius:12px;border:1px solid #8883}
.tabbar{padding:6px 8px 0;width:260px;border-radius:8px 8px 0 0;margin-top:10px}
.tab{display:flex;gap:8px;align-items:center;padding:8px 12px;border-radius:8px 8px 0 0;width:180px;font-size:12px}
.fav small{display:block;margin:4px 0 10px;opacity:.7}.sizes{display:flex;gap:14px;align-items:center;margin:10px 0}
.sizes span{font-size:12px;opacity:.7}.zoom{image-rendering:pixelated}
.phone{width:240px;height:420px;border-radius:24px;display:flex;align-items:center;justify-content:center;border:1px solid #8884}
`;
const html = `<!doctype html><meta charset="utf-8"><style>${css}</style><body>
${launcher('light')}${launcher('dark')}${await legacy()}${await faviconSection()}${await webIcons()}${splashSection()}${await playSection()}</body>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 1,
  });
  await page.setContent(html);
  await page.evaluate('document.fonts.ready');
  await page.screenshot({ path: `${out}/contact-sheet.png`, fullPage: true });
  console.log(`wrote ${out}/contact-sheet.png`);
  for (const section of await page.locator('section[data-name]').all()) {
    const name = await section.getAttribute('data-name');
    await section.screenshot({ path: `${out}/${name}.png` });
    console.log(`wrote ${out}/${name}.png`);
  }
} finally {
  await browser.close();
}
