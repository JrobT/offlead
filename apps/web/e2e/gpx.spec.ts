import { expect, test, type Download, type Page } from '@playwright/test';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { historyStrings as t } from '../src/features/history/historyStrings';
import { settingsStrings } from '../src/features/settings/settingsStrings';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { evidence } from './evidence';
import { settled } from './motion-support';

// GPX export (decision 55): one walk from its detail screen, every walk from Settings. On the
// web the file is a download. London fixtures go into Dexie with raw IndexedDB.

const first = fixtureFinished('walk-first', { durationSec: 41 * 60 });
// A second walk with a pause in the middle: its track becomes two segments.
const second = (() => {
  const w = fixtureFinished('walk-second', { loopId: null, startT: Date.UTC(2026, 7, 3, 7) });
  const mid = w.track[Math.floor(w.track.length / 2)]!.t;
  return { ...w, pauses: [{ from: mid - 500, to: mid + 500 }] };
})();

async function seed(page: Page, walks: unknown[]) {
  await page.goto('/');
  await page.evaluate(
    async ({ walks, loop }) => {
      for (let i = 0; i < 100; i++) {
        if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const h = open.result;
          const tx = h.transaction(['walks', 'loops'], 'readwrite');
          tx.objectStore('walks').clear();
          tx.objectStore('loops').put(loop);
          for (const w of walks) tx.objectStore('walks').put(w);
          tx.oncomplete = () => {
            h.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { walks, loop: fixtureLoop },
  );
}

async function read(download: Download): Promise<string> {
  return readFile((await download.path())!, 'utf8');
}

/** With EVIDENCE_TASK set, keeps the downloaded file next to the screenshots. */
async function keep(download: Download, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  await copyFile((await download.path())!, path.join(dir, name));
}

/** The evidence screenshots: 375 px wide, light and dark. */
async function shots(page: Page, testInfo: Parameters<typeof evidence>[1], name: string) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: 'light' });
  await evidence(page, testInfo, `${name}-light-375`);
  await page.emulateMedia({ colorScheme: 'dark' });
  // Let the colour transitions finish, so the screenshot shows the settled dark theme.
  await settled(page.locator('body'));
  await evidence(page, testInfo, `${name}-dark-375`);
  await page.emulateMedia({ colorScheme: 'light' });
}

test.describe('GPX export', () => {
  test('a walk downloads as one GPX file from its detail screen', async ({ page }, testInfo) => {
    await seed(page, [first, second]);
    await page.goto('/walks/walk-first');
    await expect(
      page.getByRole('heading', { level: 1, name: fixtureLoop.autoName! }),
    ).toBeVisible();
    await shots(page, testInfo, 'walk-detail');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: t.detail.exportGpx }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^offlead-walk-2026-10-2\d\.gpx$/);
    const gpx = await read(download);
    expect(gpx).toContain('xmlns="http://www.topografix.com/GPX/1/1"');
    expect(gpx).toContain(`<name>${fixtureLoop.autoName}</name>`);
    expect(gpx.split('<trk>')).toHaveLength(2);
    expect(gpx.split('<trkpt ').length - 1).toBe(first.track.length);
    expect(gpx).not.toContain('NaN');
    await keep(download, 'sample-walk.gpx');
    await expect(page.getByText(t.detail.exportFailed)).toBeHidden();
  });

  test('Settings downloads every walk, oldest first, and splits a paused walk', async ({
    page,
  }, testInfo) => {
    await seed(page, [first, second]);
    await page.goto('/settings');
    const button = page.getByRole('button', { name: settingsStrings.exportButton });
    await button.scrollIntoViewIfNeeded();
    await shots(page, testInfo, 'settings-export');

    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toMatch(/^offlead-walks-\d{4}-\d{2}-\d{2}\.gpx$/);
    const gpx = await read(download);
    expect(gpx.split('<trk>')).toHaveLength(3);
    // Oldest (3 Aug, a free walk with a pause: two segments) before the newer loop walk.
    expect(gpx.indexOf('<name>Free walk</name>')).toBeLessThan(
      gpx.indexOf(`<name>${fixtureLoop.autoName}</name>`),
    );
    expect(gpx.split('<trkseg>')).toHaveLength(4);
    await keep(download, 'sample-all-walks.gpx');
  });

  test('Settings says so when there are no walks to export', async ({ page }, testInfo) => {
    await seed(page, []);
    await page.goto('/settings');
    await page.getByRole('button', { name: settingsStrings.exportButton }).click();
    await expect(page.getByText(settingsStrings.exportEmpty)).toBeVisible();
    await shots(page, testInfo, 'settings-export-empty');
  });
});
