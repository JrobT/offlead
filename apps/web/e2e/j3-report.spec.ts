import { expect, test, type Page } from '@playwright/test';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { offLeadStrings as t } from '../src/features/summary/offLeadStrings';
import { REPORTED_KEY } from '../src/features/summary/reportedToday';
import { summaryPath } from '../src/features/walking/paths';

// J3: the off-lead question on the summary. The network is mocked: no Worker runs.

const PARK = 'osm:w4242';
const walk = { ...fixtureFinished('walk-report', { durationSec: 41 * 60 }), parksPassed: [PARK] };

async function openSummary(page: Page) {
  await page.goto('/');
  await page.evaluate(
    async ({ walk, loop }) => {
      for (let i = 0; i < 100; i++) {
        if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(['walks', 'loops'], 'readwrite');
          tx.objectStore('loops').put(loop);
          tx.objectStore('walks').put(walk);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { walk, loop: fixtureLoop },
  );
  await page.goto(summaryPath(walk.id));
}

test.describe('J3 off-lead report', () => {
  test('sends the answer without a position or an install id, then says thanks', async ({
    page,
  }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route('**/reports', async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ parkId: PARK, yes: 1, no: 0, unsure: 0 }),
      });
    });
    await openSummary(page);
    await page.getByRole('button', { name: t.yes, exact: true }).click();
    await expect(page.getByTestId('report-thanks')).toHaveText(t.thanks);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toEqual({ parkId: PARK, answer: 'yes' });
  });

  test('asks once a day per park: the same summary opened again does not ask', async ({ page }) => {
    let posts = 0;
    await page.route('**/reports', async (route) => {
      posts++;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ parkId: PARK, yes: 1, no: 0, unsure: 0 }),
      });
    });
    await openSummary(page);
    await page.getByRole('button', { name: t.no, exact: true }).click();
    await expect(page.getByTestId('report-thanks')).toBeVisible();

    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('off-lead-question')).toHaveCount(0);
    expect(posts).toBe(1);

    // A record from an earlier day doesn't count: the question is back.
    await page.evaluate(
      ([key, park]) =>
        localStorage.setItem(key!, JSON.stringify({ date: '2000-01-01', parks: [park] })),
      [REPORTED_KEY, PARK],
    );
    await page.reload();
    await expect(page.getByTestId('off-lead-question')).toBeVisible();
  });

  test('a 409 (the park has had its reports today) is calm, not an error, and not asked again', async ({
    page,
  }) => {
    let posts = 0;
    await page.route('**/reports', (route) => {
      posts++;
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'conflict',
          message: 'This park has had enough reports for today.',
        }),
      });
    });
    await openSummary(page);
    await page.getByRole('button', { name: t.no, exact: true }).click();
    await expect(page.getByTestId('report-full')).toHaveText(t.full);
    await expect(page.getByTestId('off-lead-question')).toHaveCount(0);
    await expect(page.getByTestId('report-thanks')).toHaveCount(0);
    await expect(page.getByText(t.failed)).toHaveCount(0);

    // The park counts as reported today: opened again, the summary doesn't ask.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('off-lead-question')).toHaveCount(0);
    expect(posts).toBe(1);
  });
});
