import { expect, test, type Page } from '@playwright/test';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { evidence } from './evidence';

// Offlead Unlock (U3 review): screenshots of the free tier and the paywall, for the owner. Not an
// assertion suite: it runs only in an evidence run (`EVIDENCE_TASK=U3 pnpm test:e2e unlock-evidence`)
// and is skipped otherwise, so it costs the normal e2e run nothing. U5 adds the real e2e checks.
test.skip(!process.env.EVIDENCE_TASK, 'evidence run only');

const walks = Array.from({ length: 7 }, (_, i) => ({
  ...fixtureFinished(`walk-${i}`, { durationSec: (20 + i * 3) * 60 }),
  startedAt: Date.UTC(2026, 9, 1 + i, 8),
  endedAt: Date.UTC(2026, 9, 1 + i, 9),
  loopId: i % 2 ? fixtureLoop.id : undefined,
}));

/** The free version: the fake billing adapter starts locked. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('offlead.billing.fake', 'locked'));
});

async function seed(page: Page) {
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

test('history stops at 5 walks, with a lock chip', async ({ page }, info) => {
  await seed(page);
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row')).toHaveCount(5);
  await expect(page.getByTestId('lock-chip')).toBeVisible();
  await page.waitForTimeout(800);
  await evidence(page, info, 'free-history');
});

test('stats are locked, and the chip opens the paywall', async ({ page }, info) => {
  await seed(page);
  await page.goto('/stats');
  await expect(page.getByTestId('lock-chip')).toBeVisible();
  await page.waitForTimeout(800);
  await evidence(page, info, 'free-stats');
  await page.getByTestId('lock-chip').click();
  const dialog = page.getByRole('dialog', { name: 'Offlead Unlock' });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(1200);
  await evidence(page, info, 'paywall-from-stats');
  await dialog.getByRole('button', { name: 'Restore purchase' }).click();
  // The fake billing adapter answers "found" to a restore.
  await expect(page.getByRole('status').filter({ hasText: /Welcome back/ })).toBeVisible();
  await evidence(page, info, 'paywall-restore-found');
});

test('GPX export is locked in settings and on a walk', async ({ page }, info) => {
  await seed(page);
  await page.goto('/settings');
  await expect(page.getByTestId('lock-chip').first()).toBeVisible();
  await page.getByRole('heading', { name: 'Export your walks' }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await evidence(page, info, 'free-settings-gpx');
  await page.goto('/walks/walk-1');
  await expect(page.getByTestId('lock-chip')).toBeVisible();
  await page.waitForTimeout(800);
  await evidence(page, info, 'free-walk-detail-gpx');
});

test('the summary: layouts 2 and 3 and the photo are locked', async ({ page }, info) => {
  await seed(page);
  await page.goto('/walk/summary/walk-1');
  await expect(page.getByRole('slider', { name: 'Card preview' })).toBeVisible();
  await page.waitForTimeout(2500);
  await evidence(page, info, 'free-summary-layout1');
  await page.getByRole('button', { name: 'Stats layout' }).click();
  await expect(page.getByTestId('share-preview')).toHaveAttribute('data-layout', 'stats');
  await page.waitForTimeout(1000);
  // Not full page: resizing the viewport would reset the card slider to layout 1.
  await evidence(page, info, 'free-summary-layout2', { fullPage: false });
});
