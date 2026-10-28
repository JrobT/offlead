import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fixtureFinished } from '../src/features/summary/fixtures';
import { statsStrings as t } from '../src/features/stats/statsStrings';
import { strings } from '../src/strings';

// J4: the Stats tab. Walks (core's synthetic London walker) go straight into
// Dexie with raw IndexedDB, then the tab is opened.

const DAY = 86_400_000;
const today = Date.now();
const walks = [
  fixtureFinished('stats-a', { durationSec: 41 * 60, startT: today - 60_000 }),
  fixtureFinished('stats-b', { durationSec: 30 * 60, startT: today - DAY - 60_000 }),
];

async function seed(page: Page, rows: unknown[]) {
  await page.goto('/');
  await page.evaluate(async (rows) => {
    for (let i = 0; i < 100; i++) {
      if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('offlead');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const dbh = open.result;
        const tx = dbh.transaction(['walks'], 'readwrite');
        tx.objectStore('walks').clear();
        for (const w of rows) tx.objectStore('walks').put(w);
        tx.oncomplete = () => {
          dbh.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, rows);
}

test.describe('J4 stats', () => {
  test('is empty until the first walk', async ({ page }) => {
    await seed(page, []);
    await page.goto('/stats');
    await expect(page.getByText(strings.stats.emptyTitle)).toBeVisible();
  });

  test('shows totals, switches period, and passes axe at 200% text', async ({ page }) => {
    await seed(page, walks);
    await page.goto('/stats');
    await expect(page.getByRole('heading', { level: 1, name: strings.stats.title })).toBeVisible();
    await expect(page.getByTestId('stat-steps')).toHaveText(/^\d[\d,]*$/);
    await expect(page.getByTestId('stat-distance')).toHaveText(/km$/);
    await expect(page.getByTestId('all-walks-map')).toBeVisible();
    await expect(page.getByTestId('new-parks-count')).toBeVisible();

    await page.getByRole('radio', { name: t.periods.year }).click();
    await expect(page.getByTestId('period-label')).toHaveText(String(new Date().getFullYear()));

    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations).toEqual([]);
  });
});
