import { expect, test, type Page } from '@playwright/test';
import { settingsStrings as t } from '../src/features/settings/settingsStrings';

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
