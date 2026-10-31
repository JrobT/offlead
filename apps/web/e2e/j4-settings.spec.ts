import { expect, test, type Page } from '@playwright/test';
import { settingsStrings as t } from '../src/features/settings/settingsStrings';
import { evidence } from './evidence';
import { settled } from './motion-support';

// J4: settings and data controls. Units and theme stick across a reload, and
// "Delete all data" empties IndexedDB and puts first-run settings back.

async function waitForDatabase(page: Page) {
  await page.evaluate(async () => {
    for (let i = 0; i < 100; i++) {
      if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  });
}

/** Counts rows in every object store of the app database, with raw IndexedDB. */
function countRows(page: Page): Promise<Record<string, number>> {
  return page.evaluate(
    () =>
      new Promise<Record<string, number>>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const dbh = open.result;
          const names = Array.from(dbh.objectStoreNames);
          const tx = dbh.transaction(names, 'readonly');
          const out: Record<string, number> = {};
          for (const name of names) {
            tx.objectStore(name).count().onsuccess = (e) => {
              out[name] = (e.target as IDBRequest<number>).result;
            };
          }
          tx.oncomplete = () => {
            dbh.close();
            resolve(out);
          };
        };
      }),
  );
}

test('units and theme stick, and Delete all data resets the app', async ({ page }) => {
  await page.goto('/settings');
  await waitForDatabase(page);
  await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible();

  await expect(page.getByRole('radio', { name: t.units.mi })).toBeEnabled(); // enabled once settings load
  // Tap the labels, as a person does (the inputs are visually hidden).
  await page.getByText(t.units.mi, { exact: true }).click();
  await expect(page.getByRole('radio', { name: t.units.mi })).toBeChecked();
  await page.getByText(t.theme.dark, { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // Put a walk in so there is something to delete.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const dbh = open.result;
          const tx = dbh.transaction('walks', 'readwrite');
          tx.objectStore('walks').put({ id: 'e2e-walk', startedAt: 1, endedAt: 2 });
          tx.oncomplete = () => {
            dbh.close();
            resolve();
          };
        };
      }),
  );

  await page.reload();
  await expect(page.getByRole('radio', { name: t.units.mi })).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect((await countRows(page)).walks).toBe(1);

  // Keeping does nothing; confirming wipes.
  await page.getByRole('button', { name: t.deleteAll.button }).click();
  await expect(page.getByText(t.deleteAll.prompt)).toBeVisible();
  await page.getByRole('button', { name: t.deleteAll.cancel }).click();
  expect((await countRows(page)).walks).toBe(1);

  await page.getByRole('button', { name: t.deleteAll.button }).click();
  // The delete ends with a hard reload of Settings (review S8), which then says it's done.
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('button', { name: t.deleteAll.confirm }).click(),
  ]);
  await expect(page.getByText(t.deleteAll.done)).toBeVisible();

  const rows = await countRows(page);
  expect(rows.walks).toBe(0);
  expect(rows.loops).toBe(0);
  expect(rows.favourites).toBe(0);
  expect(rows.parksSeen).toBe(0);
  expect(rows.settings).toBe(1); // first-run defaults
  await expect(page.getByRole('radio', { name: t.units.km })).toBeChecked();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
});

test('walking pace shows mph and inches in miles, and metres in kilometres', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/settings');
  await waitForDatabase(page);
  await expect(page.getByRole('radio', { name: t.units.mi })).toBeEnabled();

  await page.getByText(t.paceMode.manual, { exact: true }).click();
  await expect(page.getByLabel(t.perMinuteLabel.km)).toHaveValue('72');
  await expect(page.getByLabel(t.perStepLabel.km)).toHaveValue('0.7');

  // Switching to miles converts the open form.
  await page.getByText(t.units.mi, { exact: true }).click();
  await expect(page.getByLabel(t.perMinuteLabel.mi)).toHaveValue('2.7');
  await expect(page.getByLabel(t.perStepLabel.mi)).toHaveValue('28');
  await expect(page.getByLabel(t.perMinuteLabel.km)).toHaveCount(0);

  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page.locator('body'));
  await evidence(page, testInfo, 'settings-pace-miles-light');

  // A metric number is out of range in miles, and the error speaks miles.
  await page.getByLabel(t.perMinuteLabel.mi).fill('72');
  await page.getByRole('button', { name: t.paceSave }).click();
  await expect(
    page.getByText('Pick 1.5 to 5.2 miles per hour and 16 to 43 inches per step.'),
  ).toBeVisible();
  await evidence(page, testInfo, 'settings-pace-miles-error-light');

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByLabel(t.perMinuteLabel.mi).fill('3');
  await page.getByRole('button', { name: t.paceSave }).click();
  await expect(page.getByText(t.paceSaved)).toBeVisible();
  // Let the theme transition settle before the picture.
  await settled(page.locator('body'));
  await evidence(page, testInfo, 'settings-pace-miles-saved-dark');

  // After a reload the saved 3.0 mph is still 3.0, and kilometres show it in metres.
  await page.reload();
  await expect(page.getByLabel(t.perMinuteLabel.mi)).toHaveValue('3.0');
  await page.getByText(t.units.km, { exact: true }).click();
  await expect(page.getByLabel(t.perMinuteLabel.km)).toHaveValue('80.4672');
});

// The tab screens scroll inside <main>; the page itself never does. When it did (screen-reader-only
// text placed against the page), a swipe past the end of Settings slid the screen up over blank space.
test('the page itself never scrolls on the tab screens and Settings, only their content', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ['/', '/walks', '/stats', '/settings']) {
    await page.goto(path);
    await expect(page.locator('main').first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), {
        message: path,
      })
      .toBeLessThanOrEqual(0);
  }
});
