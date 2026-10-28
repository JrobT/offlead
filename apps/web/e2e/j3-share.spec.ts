import { expect, test, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { shareStrings } from '../src/features/share/shareStrings';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { summaryStrings } from '../src/features/summary/summaryStrings';
import { summaryPath } from '../src/features/walking/paths';

// J3, T18: share delivery on the web. A finished walk is put into Dexie, the
// summary opens the composer, and "Share to Stories" / "Save image" hand the
// card over: a download where the browser has no Web Share for files
// (desktop Chrome), the Web Share sheet where it has (Android Chrome).
// Instagram's story intent is Android-only (InstagramStoriesPlugin).

const t = shareStrings.composer;
const walk = fixtureFinished('walk-share', { durationSec: 41 * 60 });

async function seed(page: Page) {
  await page.goto('/');
  await page.evaluate(
    async ({ walk, loop }) => {
      for (let i = 0; i < 100; i++) {
        const names = (await indexedDB.databases()).map((d) => d.name);
        if (names.includes('offlead')) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const dbh = open.result;
          const tx = dbh.transaction(['walks', 'loops'], 'readwrite');
          tx.objectStore('loops').put(loop);
          tx.objectStore('walks').put(walk);
          tx.oncomplete = () => {
            dbh.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { walk, loop: fixtureLoop },
  );
}

/** Opens the summary, then the composer, and waits for the card to be drawn. */
async function openComposer(page: Page) {
  await seed(page);
  await page.goto(summaryPath(walk.id));
  await expect(page.getByRole('heading', { level: 1, name: summaryStrings.heading })).toBeVisible();
  await page.getByRole('button', { name: shareStrings.walk.open }).click();
  const composer = page.getByRole('region', { name: t.label, exact: true });
  await expect(composer.getByRole('slider', { name: t.preview })).toHaveAttribute(
    'data-drawing',
    'false',
  );
  return composer;
}

/** Width and height from a PNG's IHDR chunk. */
async function pngSize(download: Download) {
  const file = await readFile((await download.path()) ?? '');
  expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
  return { width: file.readUInt32BE(16), height: file.readUInt32BE(20) };
}

const FILE_NAME = /^offlead-walk-\d{4}-\d{2}-\d{2}\.png$/;

test('without Web Share, "Share to Stories" and "Save image" download the 1080 x 1920 card', async ({
  page,
}) => {
  // Desktop Chrome on Linux and many other browsers have no Web Share for files.
  await page.addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, 'share');
    Reflect.deleteProperty(Navigator.prototype, 'canShare');
  });
  const composer = await openComposer(page);

  const [shared] = await Promise.all([
    page.waitForEvent('download'),
    composer.getByRole('button', { name: t.shareToStories }).click(),
  ]);
  expect(shared.suggestedFilename()).toMatch(FILE_NAME);
  expect(await pngSize(shared)).toEqual({ width: 1080, height: 1920 });

  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    composer.getByRole('button', { name: t.saveImage }).click(),
  ]);
  expect(saved.suggestedFilename()).toBe(shared.suggestedFilename());
  await expect(composer.getByText(t.saved)).toBeVisible();
});

test('with Web Share for files, "Share to Stories" opens the share sheet with the PNG', async ({
  page,
}) => {
  // Stand in for Android Chrome's sheet: record what it was given.
  await page.addInitScript(() => {
    const w = window as unknown as { shared?: { name: string; type: string; size: number }[] };
    Object.defineProperty(Navigator.prototype, 'canShare', {
      configurable: true,
      value: (data: ShareData) => Boolean(data.files?.length),
    });
    Object.defineProperty(Navigator.prototype, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        w.shared = (data.files ?? []).map((f) => ({ name: f.name, type: f.type, size: f.size }));
      },
    });
  });
  const composer = await openComposer(page);
  let downloaded = false;
  page.on('download', () => (downloaded = true));

  await composer.getByRole('button', { name: t.shareToStories }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { shared?: unknown[] }).shared))
    .toEqual([
      { name: expect.stringMatching(FILE_NAME), type: 'image/png', size: expect.any(Number) },
    ]);
  expect(downloaded).toBe(false);
  await expect(composer.getByText(t.shareFailed)).toHaveCount(0);
});

test('builds the Stories assets: the sticker, the card colours and a re-encoded photo', async ({
  page,
}) => {
  await openComposer(page);
  const assets = await page.evaluate(
    async (data) => {
      const modulePath = '/src/features/share/shareImage.ts';
      const { buildShareImage } = (await import(
        /* @vite-ignore */ modulePath
      )) as typeof import('../src/features/share/shareImage');
      const size = async (blob: Blob) => {
        const bitmap = await createImageBitmap(blob);
        const out = { width: bitmap.width, height: bitmap.height, type: blob.type };
        bitmap.close();
        return out;
      };
      const card = document.querySelector<HTMLCanvasElement>(
        '[data-testid="share-preview"] canvas',
      );
      if (!card) throw new Error('no card canvas');
      const photo = await createImageBitmap(
        Object.assign(document.createElement('canvas'), { width: 1600, height: 1200 }),
      );
      const image = await buildShareImage({
        card,
        data: { ...data, line: data.line as [number, number][] },
        fileName: 'offlead-walk.png',
        stories: true,
        photo,
      });
      return {
        png: await size(image.png),
        sticker: image.sticker && (await size(image.sticker)),
        photo: image.backgroundPhoto && (await size(image.backgroundPhoto)),
        top: image.backgroundTopColor,
        bottom: image.backgroundBottomColor,
      };
    },
    {
      startedAt: walk.startedAt,
      durationSec: walk.durationSec,
      distanceM: walk.distanceM,
      stepsEst: walk.stepsEst,
      greenShare: walk.greenShare,
      line: walk.track.map((p) => [p.lng, p.lat]),
    },
  );
  expect(assets).toEqual({
    png: { width: 1080, height: 1920, type: 'image/png' },
    sticker: { width: 1080, height: 960, type: 'image/png' },
    photo: { width: 1080, height: 1920, type: 'image/jpeg' },
    top: '#14532d',
    bottom: '#0b3a1e',
  });
});
