// Copies the real app screens, Teemo and the icon into public/ (git-ignored), so the video always
// uses the same renders as the site and the Play listing. Nothing here is drawn by hand.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const out = resolve(root, 'promo/public');
const screens = [
  '04-home',
  '05-loops',
  '06-loop-detail',
  '07-walking',
  '08-summary',
  '10-stats',
  '11-share',
];
for (const theme of ['dark', 'light']) {
  mkdirSync(resolve(out, theme), { recursive: true });
  for (const s of screens) {
    copyFileSync(
      resolve(root, `apps/web/brand/assets/${theme}/${s}.webp`),
      resolve(out, theme, `${s}.webp`),
    );
  }
}
for (const f of [
  'teemo.svg',
  'teemo-sitting.svg',
  'teemo-disc.svg',
  'mark.svg',
  'google-play-badge.png',
  'park.json',
  'map-mask.webp',
]) {
  copyFileSync(resolve(root, `apps/web/brand/assets/${f}`), resolve(out, f));
}
copyFileSync(resolve(root, 'docs/play-assets/play-icon-512.png'), resolve(out, 'icon.png'));
mkdirSync(resolve(out, 'fonts'), { recursive: true });
for (const f of ['nunito-latin-wght-normal.woff2', 'figtree-latin-wght-normal.woff2']) {
  copyFileSync(resolve(root, `apps/web/brand/assets/fonts/${f}`), resolve(out, 'fonts', f));
}
console.log('assets copied to promo/public');
