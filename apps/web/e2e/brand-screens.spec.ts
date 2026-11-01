// The phone screens on the brand site (W7, V3): every screen the page uses has a light and a dark
// capture, each decodes, is a bare 9:16 screen (the Play listing images are 9:18, a caption band
// baked in on top: that shape must not come back), and the dark one is really different from the
// light one. The posters (the hero's first paint and its fallback) get the same decode check.
// Reads the files from disk, so it needs no site server.
import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const brandDir = path.resolve(import.meta.dirname, '../brand');
const read = (f: string) => readFile(path.join(brandDir, f), 'utf8');
const sha = async (f: string) =>
  createHash('sha256')
    .update(await readFile(path.join(brandDir, f)))
    .digest('hex');

/** Every `./assets/...` file the page names, in light, with its dark twin when it has one. */
async function pageAssets() {
  const html = await read('index.html');
  const refs = [...html.matchAll(/(?:src|srcset)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]!);
  return { html, refs: [...new Set(refs)] };
}

async function lumaAndSize(page: import('@playwright/test').Page, file: string) {
  const data = (await readFile(path.join(brandDir, file))).toString('base64');
  return page.evaluate(async (src) => {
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
}

test.describe('brand site screens', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'decoding WebP in Chromium only');

  test('index.html only points at files that exist, and gives every light screen a dark one', async () => {
    const { html, refs } = await pageAssets();
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(existsSync(path.join(brandDir, ref)), ref).toBe(true);
    for (const ref of refs.filter((r) => r.startsWith('./assets/light/'))) {
      expect(refs, `${ref} needs a dark twin`).toContain(ref.replace('/light/', '/dark/'));
    }
    expect(html).not.toContain('assets/screenshots/');
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(
      ids.filter((id, i) => ids.indexOf(id) !== i),
      'duplicate ids',
    ).toEqual([]);
  });

  test('every screen decodes, is a bare 9:16, and the dark one is darker than the light one', async ({
    page,
  }) => {
    const { refs } = await pageAssets();
    const lights = refs.filter((r) => r.startsWith('./assets/light/'));
    expect(lights.length).toBeGreaterThanOrEqual(8);
    for (const light of lights) {
      const dark = light.replace('/light/', '/dark/');
      const l = await lumaAndSize(page, light);
      const d = await lumaAndSize(page, dark);
      // Two of them are crops of a card, shown as a crop (not a phone): any height, 1080 wide.
      const crop = /06-loop-detail|13-options/.test(light);
      for (const [name, s] of [
        ['light', l],
        ['dark', d],
      ] as const) {
        expect(s.w, `${light} ${name} width`).toBeGreaterThan(0);
        // 9:16 (1080 x 1920). A Play listing image with its caption band is 1080 x 2160.
        if (!crop)
          expect(Math.abs(s.h / s.w - 16 / 9), `${light} ${name} ${s.w} x ${s.h}`).toBeLessThan(
            0.01,
          );
      }
      expect(await sha(light.slice(2))).not.toBe(await sha(dark.slice(2)));
      expect(d.luma, `${light}: the dark capture is darker`).toBeLessThan(l.luma - 20);
    }
  });

  test('the hero posters decode, in light and dark, desktop and phone, and stay small', async ({
    page,
  }) => {
    for (const name of ['desktop-light', 'desktop-dark', 'phone-light', 'phone-dark']) {
      const file = `assets/poster-${name}.webp`;
      const s = await lumaAndSize(page, file);
      expect(s.w, name).toBeGreaterThan(300);
      expect((await readFile(path.join(brandDir, file))).length, `${name} size`).toBeLessThan(
        90 * 1024,
      );
      expect(name.endsWith('dark') ? s.luma < 90 : s.luma > 150, `${name} luma ${s.luma}`).toBe(
        true,
      );
    }
  });
});
