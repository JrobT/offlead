import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Golden-image tests for the share card renderer (T17). The cards are drawn
// by the real renderer on a real canvas (headless Chromium).
//
// Goldens are stored at 540 x 960 (the sticker 540 x 480), and both the
// golden and the fresh render are compared at that size, so the text
// anti-aliasing that differs between macOS and Linux averages out.
// The golden tests run in the desktop-light project only; the other checks in
// this file run in all four projects.
//
// Updating the goldens on purpose:
//   - On a Mac, for a quick look:  UPDATE_GOLDENS=1 pnpm test:e2e share-render --project=desktop-light
//   - For the committed ones, use the "Update share goldens" GitHub Action
//     (workflow_dispatch). CI runs on ubuntu, so the goldens it compares
//     with must be rendered there. Download its artifact and commit the PNGs.

const goldenDir = path.resolve(import.meta.dirname, 'share-goldens');
const evidenceDir = path.resolve(import.meta.dirname, '../../../docs/evidence/T17');

/** A pixel differs when any channel (alpha included) is further apart than this. */
const CHANNEL_TOLERANCE = 40;
/** Share of the 540 x 960 pixels allowed to differ. A missing line of stats is about 3%. */
const MAX_DIFF_RATIO = 0.015;
const GOLDEN_SCALE = 0.5;

const RENDERER = '/src/features/share/renderCard.ts';
const FIXTURE = '/src/features/share/fixtures/londonWalk.ts';
const PHOTO = '/src/features/share/fixtures/sample-photo.jpg';
const DARK_PHOTO = '/src/features/share/fixtures/sample-photo-dark.jpg';
const ORIENTATION_PHOTO = '/src/features/share/fixtures/orientation-6.jpg';
const DECODER = '/src/features/share/decodePhoto.ts';

const layouts = ['route', 'stats', 'teemo'] as const;
const styles = ['graphic', 'photo'] as const;
const combos = styles.flatMap((style) => layouts.map((layout) => ({ layout, style })));

type Spec = { kind: 'card'; layout: string; style: string } | { kind: 'sticker' };
const name = (s: Spec) => (s.kind === 'sticker' ? 'sticker' : `${s.layout}-${s.style}`);

interface Rendered {
  width: number;
  height: number;
  /** The render downscaled to the golden size, as PNG. */
  png: string;
  diffRatio: number | null;
  corner: number;
  centre: number;
  minAlpha: number;
  texts: string[];
  allowed: string[];
  images: string[];
  strokeTexts: number;
}

async function warm(page: Page) {
  await page.goto('/dev/share');
  await page.waitForSelector('canvas[data-rendered="true"][data-testid="output-sticker-dark"]');
  await page.evaluate(() => document.fonts.ready);
}

async function render(page: Page, spec: Spec, golden: string | null): Promise<Rendered> {
  return page.evaluate(
    async ({ spec, golden, urls, tolerance, scale }) => {
      const m = await import(/* @vite-ignore */ urls.renderer);
      const f = await import(/* @vite-ignore */ urls.fixture);
      const photoBlob = await (await fetch(urls.photo)).blob();
      const photo = await createImageBitmap(photoBlob);

      // Record every text and image the renderer draws.
      const proto = CanvasRenderingContext2D.prototype;
      const { fillText, strokeText, drawImage } = proto;
      const texts: string[] = [];
      const images: string[] = [];
      let strokeTexts = 0;
      proto.fillText = function (this: CanvasRenderingContext2D, ...a: [string, number, number]) {
        texts.push(a[0]);
        return fillText.apply(this, a);
      };
      proto.strokeText = function (this: CanvasRenderingContext2D, ...a: [string, number, number]) {
        strokeTexts++;
        return strokeText.apply(this, a);
      };
      proto.drawImage = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
        images.push(Object.prototype.toString.call(a[0]));
        return (drawImage as (...x: unknown[]) => void).apply(this, a);
      };

      const full = document.createElement('canvas');
      const opts = { canvas: full, units: 'km', timeZone: 'Europe/London' };
      try {
        if (spec.kind === 'sticker') await m.renderSticker(f.londonWalk, opts);
        else
          await m.renderCard(f.londonWalk, {
            ...opts,
            layout: spec.layout,
            style: spec.style,
            photo,
          });
      } finally {
        proto.fillText = fillText;
        proto.strokeText = strokeText;
        proto.drawImage = drawImage;
      }

      // Alpha checks at full size.
      const fctx = full.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
      const big = fctx.getImageData(0, 0, full.width, full.height);
      const alphaAt = (x: number, y: number) => big.data[(y * full.width + x) * 4 + 3] as number;
      let minAlpha = 255;
      for (let y = 0; y < full.height; y += 37)
        for (let x = 0; x < full.width; x += 41) minAlpha = Math.min(minAlpha, alphaAt(x, y));

      // Downscale to the golden size.
      const small = document.createElement('canvas');
      small.width = Math.round(full.width * scale);
      small.height = Math.round(full.height * scale);
      const sctx = small.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(full, 0, 0, small.width, small.height);
      const mine = sctx.getImageData(0, 0, small.width, small.height);

      let diffRatio: number | null = null;
      if (golden) {
        const bytes = Uint8Array.from(atob(golden), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        if (bitmap.width !== small.width || bitmap.height !== small.height) {
          diffRatio = 1;
        } else {
          const other = document.createElement('canvas');
          other.width = bitmap.width;
          other.height = bitmap.height;
          const octx = other.getContext('2d', {
            willReadFrequently: true,
          }) as CanvasRenderingContext2D;
          octx.drawImage(bitmap, 0, 0);
          const theirs = octx.getImageData(0, 0, other.width, other.height).data;
          let diff = 0;
          for (let i = 0; i < theirs.length; i += 4) {
            const d = Math.max(
              Math.abs((theirs[i] as number) - (mine.data[i] as number)),
              Math.abs((theirs[i + 1] as number) - (mine.data[i + 1] as number)),
              Math.abs((theirs[i + 2] as number) - (mine.data[i + 2] as number)),
              Math.abs((theirs[i + 3] as number) - (mine.data[i + 3] as number)),
            );
            if (d > tolerance) diff++;
          }
          diffRatio = diff / (theirs.length / 4);
        }
      }

      const text = m.cardText(f.londonWalk, 'km', 'Europe/London');
      return {
        width: full.width,
        height: full.height,
        png: small.toDataURL('image/png').split(',')[1] as string,
        diffRatio,
        corner: alphaAt(2, 2),
        centre: alphaAt(Math.floor(full.width / 2), Math.floor(full.height / 2)),
        minAlpha,
        texts,
        allowed: [...m.allowedCardStrings(text)] as string[],
        images,
        strokeTexts,
      };
    },
    {
      spec,
      golden,
      urls: { renderer: RENDERER, fixture: FIXTURE, photo: PHOTO },
      tolerance: CHANNEL_TOLERANCE,
      scale: GOLDEN_SCALE,
    },
  );
}

async function readGolden(spec: Spec): Promise<string | null> {
  try {
    return (await readFile(path.join(goldenDir, `${name(spec)}.png`))).toString('base64');
  } catch {
    return null;
  }
}

const specs: Spec[] = [
  ...combos.map((c) => ({ kind: 'card' as const, ...c })),
  { kind: 'sticker' },
];

for (const spec of specs) {
  test(`golden: ${name(spec)}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-light', 'goldens run in desktop-light only');
    await warm(page);
    const golden = await readGolden(spec);
    const update = process.env.UPDATE_GOLDENS === '1';
    const out = await render(page, spec, update ? null : golden);

    // Size: cards are 1080 x 1920, the sticker 1080 x 960.
    expect(out.width).toBe(1080);
    expect(out.height).toBe(spec.kind === 'sticker' ? 960 : 1920);

    if (update) {
      await mkdir(goldenDir, { recursive: true });
      await writeFile(path.join(goldenDir, `${name(spec)}.png`), Buffer.from(out.png, 'base64'));
    } else {
      expect(golden, `Missing golden ${name(spec)}.png; run with UPDATE_GOLDENS=1`).not.toBeNull();
      expect(
        out.diffRatio,
        `${name(spec)} differs from its golden in ${((out.diffRatio ?? 0) * 100).toFixed(2)}% of pixels`,
      ).toBeLessThanOrEqual(MAX_DIFF_RATIO);
    }

    // Opaque cards; the sticker is transparent around its content.
    if (spec.kind === 'sticker') {
      expect(out.corner).toBe(0);
      expect(out.centre).toBeLessThan(255);
    } else {
      expect(out.minAlpha).toBe(255);
    }
  });
}

test('a card only ever contains the allowed fields, and only the photo is an image', async ({
  page,
}) => {
  await warm(page);
  for (const spec of specs) {
    const out = await render(page, spec, null);
    const allowed = new Set(out.allowed);
    expect(out.texts.length, name(spec)).toBeGreaterThan(5);
    for (const text of out.texts) expect(allowed, `${name(spec)} drew "${text}"`).toContain(text);
    expect(out.strokeTexts).toBe(0);
    const photo = spec.kind === 'card' && spec.style === 'photo';
    expect(out.images, name(spec)).toEqual(photo ? ['[object ImageBitmap]'] : []);
  }
});

test('the sticker is a transparent PNG with no background panel', async ({ page }) => {
  await warm(page);
  const stats = await page.evaluate(
    async ({ renderer, fixture }) => {
      const m = await import(/* @vite-ignore */ renderer);
      const f = await import(/* @vite-ignore */ fixture);
      const canvas = await m.renderSticker(f.londonWalk, { timeZone: 'Europe/London' });
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let opaque = 0;
      let transparent = 0;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 255) opaque++;
        else if (data[i] === 0) transparent++;
      }
      return { opaque: opaque / (width * height), transparent: transparent / (width * height) };
    },
    { renderer: RENDERER, fixture: FIXTURE },
  );
  // Mostly empty: the content is ink and shadow, not a panel covering the card.
  expect(stats.transparent).toBeGreaterThan(0.55);
  expect(stats.opaque).toBeLessThan(0.3);
});

test('rendering makes no network requests (no map tiles, no fonts to fetch, nothing)', async ({
  page,
}) => {
  await warm(page);
  // Load the modules and the user's photo first: the test is about the renderer.
  await page.evaluate(
    async ({ renderer, fixture, photo }) => {
      await import(/* @vite-ignore */ renderer);
      await import(/* @vite-ignore */ fixture);
      (window as unknown as { __photo: ImageBitmap }).__photo = await createImageBitmap(
        await (await fetch(photo)).blob(),
      );
    },
    { renderer: RENDERER, fixture: FIXTURE, photo: PHOTO },
  );
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  const drawn = await page.evaluate(
    async ({ renderer, fixture }) => {
      const m = await import(/* @vite-ignore */ renderer);
      const f = await import(/* @vite-ignore */ fixture);
      const photo = (window as unknown as { __photo: ImageBitmap }).__photo;
      let count = 0;
      for (const style of ['graphic', 'photo']) {
        for (const layout of ['route', 'stats', 'teemo']) {
          await m.renderCard(f.londonWalk, { layout, style, photo, timeZone: 'Europe/London' });
          count++;
        }
      }
      await m.renderSticker(f.londonWalk, { timeZone: 'Europe/London' });
      return count + 1;
    },
    { renderer: RENDERER, fixture: FIXTURE },
  );
  expect(drawn).toBe(7);
  expect(requests).toEqual([]);
});

test('the cards use the self-hosted fonts', async ({ page }) => {
  await warm(page);
  const fonts = await page.evaluate(async (renderer) => {
    const m = await import(/* @vite-ignore */ renderer);
    const ready = await m.loadCardFonts(m.readCardTokens());
    return {
      ready,
      nunito900: document.fonts.check('900 200px "Nunito Variable"', '41'),
      nunito800: document.fonts.check('800 60px "Nunito Variable"', 'min'),
      figtree600: document.fonts.check('600 48px "Figtree Variable"', '2.9 km'),
      loaded: [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family),
    };
  }, RENDERER);
  expect(fonts.ready).toBe(true);
  expect(fonts.nunito900 && fonts.nunito800 && fonts.figtree600).toBe(true);
  expect(fonts.loaded.some((f) => f.includes('Nunito'))).toBe(true);
  expect(fonts.loaded.some((f) => f.includes('Figtree'))).toBe(true);
});

test('the card colours are the DESIGN.md tokens, in light and dark alike', async ({ page }) => {
  await warm(page);
  const tokens = await page.evaluate(async (renderer) => {
    const m = await import(/* @vite-ignore */ renderer);
    return m.readCardTokens();
  }, RENDERER);
  expect(tokens).toMatchObject({
    bg: '#14532d',
    lip: '#0b3a1e',
    ink: '#ffffff',
    scrim: '#0c1410',
    outline: '#cbd7cf',
    scrimTop: '#0c1410',
    scrimTopAlpha: 0.65,
  });
  // A graphic card is pine in the corner in every project (light or dark).
  const corner = await page.evaluate(
    async ({ renderer, fixture }) => {
      const m = await import(/* @vite-ignore */ renderer);
      const f = await import(/* @vite-ignore */ fixture);
      const canvas = await m.renderCard(f.londonWalk, { layout: 'route', style: 'graphic' });
      const data = canvas.getContext('2d').getImageData(3, 3, 1, 1).data;
      return [data[0], data[1], data[2], data[3]];
    },
    { renderer: RENDERER, fixture: FIXTURE },
  );
  expect(corner).toEqual([0x14, 0x53, 0x2d, 255]);
});

test('a photo with EXIF orientation 6 is decoded upright, at card height, in proportion', async ({
  page,
}) => {
  await warm(page);
  const out = await page.evaluate(
    async ({ decoder, photo }) => {
      const m = await import(/* @vite-ignore */ decoder);
      const blob = await (await fetch(photo)).blob();
      // The file is 240 x 120 (landscape) and tagged "rotate 90 degrees clockwise".
      const raw = await createImageBitmap(blob);
      const bitmap: ImageBitmap = await m.decodePhoto(blob);
      const c = document.createElement('canvas');
      c.width = bitmap.width;
      c.height = bitmap.height;
      const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
      ctx.drawImage(bitmap, 0, 0);
      const top = [...ctx.getImageData(Math.floor(c.width / 2), 20, 1, 1).data];
      const bottom = [...ctx.getImageData(Math.floor(c.width / 2), c.height - 20, 1, 1).data];
      return { rawW: raw.width, rawH: raw.height, w: bitmap.width, h: bitmap.height, top, bottom };
    },
    { decoder: DECODER, photo: ORIENTATION_PHOTO },
  );
  // The browser default also honours EXIF, so even the plain bitmap is upright.
  expect(out.rawW).toBeLessThan(out.rawH);
  // Portrait, 1920 px tall, aspect ratio 1:2 kept.
  expect(out.h).toBe(1920);
  expect(out.w).toBe(960);
  // Red half of the file is now on top, blue at the bottom.
  expect(out.top[0]).toBeGreaterThan(200);
  expect(out.top[2]).toBeLessThan(60);
  expect(out.bottom[2]).toBeGreaterThan(200);
  expect(out.bottom[0]).toBeLessThan(60);
});

test('evidence: the sticker over a light and a dark photo', async ({ page }, testInfo) => {
  test.skip(
    process.env.EVIDENCE_TASK !== 'T17' || testInfo.project.name !== 'desktop-light',
    'evidence runs only',
  );
  await warm(page);
  await mkdir(evidenceDir, { recursive: true });
  for (const [file, photoUrl] of [
    ['sticker-on-light.jpg', PHOTO],
    ['sticker-on-dark.jpg', DARK_PHOTO],
  ] as const) {
    const b64 = await page.evaluate(
      async ({ renderer, fixture, photoUrl }) => {
        const m = await import(/* @vite-ignore */ renderer);
        const f = await import(/* @vite-ignore */ fixture);
        const photo = await createImageBitmap(await (await fetch(photoUrl)).blob());
        const sticker = await m.renderSticker(f.londonWalk, { timeZone: 'Europe/London' });
        // A portrait story-sized photo, with the sticker placed over it at 80% width.
        const out = document.createElement('canvas');
        out.width = 540;
        out.height = 960;
        const g = out.getContext('2d') as CanvasRenderingContext2D;
        const scale = Math.max(540 / photo.width, 960 / photo.height);
        g.drawImage(
          photo,
          (photo.width - 540 / scale) / 2,
          0,
          540 / scale,
          960 / scale,
          0,
          0,
          540,
          960,
        );
        const w = 540 * 0.8;
        const h = (sticker.height / sticker.width) * w;
        g.drawImage(sticker, (540 - w) / 2, (960 - h) / 2, w, h);
        return out.toDataURL('image/jpeg', 0.8).split(',')[1] as string;
      },
      { renderer: RENDERER, fixture: FIXTURE, photoUrl },
    );
    await writeFile(path.join(evidenceDir, file), Buffer.from(b64, 'base64'));
  }
});
