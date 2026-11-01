// The phone screens on the brand site (W7): every beat has a light and a dark capture, each
// decodes, is a bare 9:16 screen (the Play listing images are 9:18, a caption band baked in on
// top: that shape must not come back), and the dark one is really different from the light one.
// Reads the files from disk, so it needs no site server.
import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { assetPath, BEATS, THEMES, type BeatAsset, type Theme } from '../brand/src/beats';

const brandDir = path.resolve(import.meta.dirname, '../brand');
const file = (asset: BeatAsset, theme: Theme, ext = asset.ext) =>
  path.join(brandDir, assetPath(asset, theme, ext));
const sha = async (f: string) =>
  createHash('sha256')
    .update(await readFile(f))
    .digest('hex');

const stills = BEATS.flatMap((b) => b.assets.filter((a) => !a.isVideo).map((a) => ({ b, a })));
const videos = BEATS.flatMap((b) => b.assets.filter((a) => a.isVideo).map((a) => ({ b, a })));

test.describe('brand site screens', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'decoding WebP in Chromium only');

  for (const { b, a } of stills) {
    test(`${b.id} ${a.stem}: decoded, 9:16, no caption band, dark differs from light`, async ({
      page,
    }) => {
      const stats: Record<Theme, { w: number; h: number; luma: number }> = {
        light: { w: 0, h: 0, luma: 0 },
        dark: { w: 0, h: 0, luma: 0 },
      };
      for (const theme of THEMES) {
        const data = (await readFile(file(a, theme))).toString('base64');
        stats[theme] = await page.evaluate(async (src) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d')!;
          ctx.drawImage(img, 0, 0);
          const px = ctx.getImageData(0, 0, c.width, c.height).data;
          let sum = 0;
          for (let i = 0; i < px.length; i += 4)
            sum += px[i]! * 0.2126 + px[i + 1]! * 0.7152 + px[i + 2]! * 0.0722;
          return { w: img.naturalWidth, h: img.naturalHeight, luma: sum / (px.length / 4) };
        }, `data:image/webp;base64,${data}`);
        const { w, h } = stats[theme];
        expect(w, `${theme} width`).toBeGreaterThan(0);
        // 9:16 (1080 x 1920). A Play listing image with its caption band is 1080 x 2160.
        expect(Math.abs(h / w - 16 / 9), `${theme} aspect ratio ${w} x ${h}`).toBeLessThan(0.01);
      }
      expect(await sha(file(a, 'light'))).not.toBe(await sha(file(a, 'dark')));
      expect(stats.dark.luma, 'dark capture is darker').toBeLessThan(stats.light.luma - 20);
    });
  }

  for (const { b, a } of videos) {
    test(`${b.id} ${a.stem}: a clip for each theme, different, the dark one dark`, async ({
      page,
    }) => {
      for (const ext of ['mp4', 'webm']) {
        for (const theme of THEMES) expect(existsSync(file(a, theme, ext))).toBe(true);
        expect(await sha(file(a, 'light', ext))).not.toBe(await sha(file(a, 'dark', ext)));
      }
      // Chromium plays the WebM: draw one frame of each and compare how bright it is.
      await page.route('http://clip.test/**', (route) => {
        const theme = new URL(route.request().url()).pathname.slice(1, -'.webm'.length) as Theme;
        return theme === 'light' || theme === 'dark'
          ? route.fulfill({ path: file(a, theme, 'webm'), contentType: 'video/webm' })
          : route.fulfill({ contentType: 'text/html', body: '<video muted></video>' });
      });
      await page.goto('http://clip.test/');
      const luma: Record<string, number> = {};
      for (const theme of THEMES) {
        luma[theme] = await page.evaluate(async (src) => {
          const v = document.querySelector('video')!;
          v.src = src;
          await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }));
          v.currentTime = Math.min(2, v.duration / 2);
          await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
          const c = document.createElement('canvas');
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          const ctx = c.getContext('2d')!;
          ctx.drawImage(v, 0, 0);
          const px = ctx.getImageData(0, 0, c.width, c.height).data;
          let sum = 0;
          for (let i = 0; i < px.length; i += 4) {
            sum += px[i]! * 0.2126 + px[i + 1]! * 0.7152 + px[i + 2]! * 0.0722;
          }
          return sum / (px.length / 4);
        }, `/${theme}.webm`);
      }
      expect(luma.dark, 'the dark clip shows a dark UI').toBeLessThan(luma.light! - 20);
    });
  }

  test('index.html only points at files that exist, and gives every light picture a dark one', async () => {
    const html = await readFile(path.join(brandDir, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|srcset)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]!);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(existsSync(path.join(brandDir, ref)), ref).toBe(true);
    for (const ref of refs.filter((r) => r.startsWith('./assets/light/'))) {
      expect(refs, `${ref} needs a dark twin`).toContain(ref.replace('/light/', '/dark/'));
    }
    expect(html).not.toContain('assets/screenshots/');
    // Real alt text, the same in the page and in the beat controller (never a file name).
    for (const { a } of stills) {
      expect(a.alt).not.toMatch(/\d\d-[a-z]/);
      expect(html, `alt for ${a.stem}`).toContain(`alt="${a.alt}"`);
    }
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(
      ids.filter((id, i) => ids.indexOf(id) !== i),
      'duplicate ids',
    ).toEqual([]);
  });
});
