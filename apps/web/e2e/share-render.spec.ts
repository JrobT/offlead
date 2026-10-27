import { expect, test, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Golden-image tests for the share card renderer (T17). The cards are drawn
// by the real renderer on a real canvas (headless Chromium) and compared with
// the committed PNGs in e2e/share-goldens/, within a tolerance.
//
//   Update the goldens on purpose with:  UPDATE_GOLDENS=1 pnpm test:e2e share-render
//
// This runs in all four projects: the cards use theme-independent tokens, so
// the light, dark and reduced-motion runs must all match the same golden.

const goldenDir = path.resolve(import.meta.dirname, 'share-goldens');
const evidenceDir = path.resolve(import.meta.dirname, '../../../docs/evidence/T17');

/** A pixel differs when any channel (alpha included) is further apart than this. */
const CHANNEL_TOLERANCE = 32;
/** Share of pixels allowed to differ (text anti-aliasing varies by platform). */
const MAX_DIFF_RATIO = 0.01;

const RENDERER = '/src/features/share/renderCard.ts';
const FIXTURE = '/src/features/share/fixtures/londonWalk.ts';
const PHOTO = '/src/features/share/fixtures/sample-photo.jpg';

const layouts = ['route', 'stats', 'teemo'] as const;
const styles = ['graphic', 'photo'] as const;
const combos = styles.flatMap((style) => layouts.map((layout) => ({ layout, style })));

type Spec = { kind: 'card'; layout: string; style: string } | { kind: 'sticker' };
const name = (s: Spec) => (s.kind === 'sticker' ? 'sticker' : `${s.layout}-${s.style}`);

interface Rendered {
  width: number;
  height: number;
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
  await page.waitForSelector('canvas[data-rendered="true"][data-testid="output-sticker"]');
  await page.evaluate(() => document.fonts.ready);
}

async function render(page: Page, spec: Spec, golden: string | null): Promise<Rendered> {
  return page.evaluate(
    async ({ spec, golden, urls, tolerance }) => {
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

      const canvas = document.createElement('canvas');
      const opts = { canvas, units: 'km', timeZone: 'Europe/London' };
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

      const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
      const mine = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const px = (x: number, y: number) => mine.data[(y * canvas.width + x) * 4 + 3] as number;
      let minAlpha = 255;
      for (let y = 0; y < canvas.height; y += 37)
        for (let x = 0; x < canvas.width; x += 41) minAlpha = Math.min(minAlpha, px(x, y));

      let diffRatio: number | null = null;
      if (golden) {
        const bytes = Uint8Array.from(atob(golden), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const other = document.createElement('canvas');
        other.width = bitmap.width;
        other.height = bitmap.height;
        const octx = other.getContext('2d', {
          willReadFrequently: true,
        }) as CanvasRenderingContext2D;
        octx.drawImage(bitmap, 0, 0);
        if (bitmap.width !== canvas.width || bitmap.height !== canvas.height) {
          diffRatio = 1;
        } else {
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
        width: canvas.width,
        height: canvas.height,
        png: canvas.toDataURL('image/png').split(',')[1] as string,
        diffRatio,
        corner: px(2, 2),
        centre: px(canvas.width / 2, canvas.height / 2),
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
    await warm(page);
    const golden = await readGolden(spec);
    const update = process.env.UPDATE_GOLDENS === '1';
    const out = await render(page, spec, update ? null : golden);

    // Size: cards are 1080 x 1920, the sticker 1080 x 1240.
    expect(out.width).toBe(1080);
    expect(out.height).toBe(spec.kind === 'sticker' ? 1240 : 1920);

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

    // Opaque cards; the sticker has transparent corners and an opaque body.
    if (spec.kind === 'sticker') {
      expect(out.corner).toBe(0);
      expect(out.centre).toBe(255);
    } else {
      expect(out.minAlpha).toBe(255);
    }

    // Evidence: every output at full size, from one project only.
    if (process.env.EVIDENCE_TASK === 'T17' && testInfo.project.name === 'desktop-light') {
      await mkdir(evidenceDir, { recursive: true });
      const file = spec.kind === 'sticker' ? 'sticker.png' : `card-${name(spec)}.png`;
      await writeFile(path.join(evidenceDir, file), Buffer.from(out.png, 'base64'));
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
    await m.loadCardFonts(m.readCardTokens());
    return {
      nunito900: document.fonts.check('900 200px "Nunito Variable"', '41'),
      nunito800: document.fonts.check('800 60px "Nunito Variable"', 'min'),
      figtree600: document.fonts.check('600 48px "Figtree Variable"', '2.9 km'),
      loaded: [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family),
    };
  }, RENDERER);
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
  });
});
