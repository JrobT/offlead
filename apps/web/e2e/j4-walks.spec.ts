import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { historyStrings as t } from '../src/features/history/historyStrings';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { strings } from '../src/strings';
import { settled } from './motion-support';

// J4: the Walks tab and the walk detail. London fixtures go into Dexie with raw
// IndexedDB once the app has created its database.

const recent = { ...fixtureFinished('walk-recent', { durationSec: 41 * 60 }) };
const older = {
  ...fixtureFinished('walk-older', { durationSec: 25 * 60, loopId: null }),
  startedAt: Date.UTC(2026, 7, 3, 7),
};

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
          const tx = h.transaction(['walks', 'loops', 'favourites'], 'readwrite');
          tx.objectStore('walks').clear();
          tx.objectStore('favourites').clear();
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

const walkCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const c = open.result.transaction('walks').objectStore('walks').count();
          c.onsuccess = () => {
            open.result.close();
            resolve(c.result);
          };
        };
      }),
  );

test.describe('J4 walks', () => {
  test('empty history says where walks will live', async ({ page }) => {
    await seed(page, []);
    await page.goto('/walks');
    await expect(page.getByText(strings.walks.emptyTitle)).toBeVisible();
    await page.getByRole('button', { name: strings.walks.emptyAction }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('lists walks by month, opens one, and deletes it after confirming', async ({ page }) => {
    await seed(page, [recent, older]);
    await page.goto('/walks');
    await expect(page.getByTestId('walk-row')).toHaveCount(2);
    await expect(page.getByRole('heading', { level: 2, name: /August 2026/ })).toBeVisible();
    // Axe reads colours through opacity: let the rows finish rising in first.
    await settled(page.getByTestId('walk-list'));

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);

    await page.getByTestId('walk-row').first().click();
    await expect(
      page.getByRole('heading', { level: 1, name: fixtureLoop.autoName! }),
    ).toBeVisible();
    await expect(page.getByTestId('route-preview')).toBeVisible();
    await expect(page.getByTestId('detail-time')).toHaveText('41 min');
    await expect(page.getByRole('button', { name: t.detail.again })).toBeVisible();

    await page.getByRole('button', { name: t.detail.delete }).click();
    await page.getByRole('button', { name: t.confirmDelete.cancel }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(await walkCount(page)).toBe(2);

    await page.getByRole('button', { name: t.detail.delete }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: t.confirmDelete.confirm })
      .click();
    await expect(page).toHaveURL(/\/walks$/);
    await expect(page.getByTestId('walk-row')).toHaveCount(1);
    expect(await walkCount(page)).toBe(1);
  });
});
