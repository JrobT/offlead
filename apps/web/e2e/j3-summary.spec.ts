import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { summaryPath } from '../src/features/walking/paths';
import { summaryStrings as t } from '../src/features/summary/summaryStrings';

// J3: the walk summary. A finished London walk (core's synthetic walker) is put
// into Dexie, then the summary is opened. Count-up timing runs on Playwright's
// fake clock (lessons: CI-E2E), never on wall-clock waits.

const walkIds = { long: 'walk-long', short: 'walk-short' } as const;
const long = fixtureFinished(walkIds.long, { durationSec: 41 * 60 });
const short = fixtureFinished(walkIds.short, { durationSec: 3 * 60 });

/** Waits for the app to create its database, then writes the fixtures with raw IndexedDB. */
async function seed(page: Page, walks: unknown[]) {
  await page.goto('/');
  await page.evaluate(
    async ({ walks, loop }) => {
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
          const tx = dbh.transaction(['walks', 'loops', 'favourites', 'parksSeen'], 'readwrite');
          tx.objectStore('favourites').clear();
          tx.objectStore('parksSeen').clear();
          tx.objectStore('loops').put(loop);
          for (const w of walks) tx.objectStore('walks').put(w);
          tx.oncomplete = () => {
            dbh.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { walks, loop: fixtureLoop },
  );
}

const favourites = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('favourites').objectStore('favourites').getAll();
          get.onsuccess = () => {
            open.result.close();
            resolve(get.result);
          };
        };
      }),
  );

async function openSummary(page: Page, id: string) {
  await page.goto(summaryPath(id));
  await expect(page.getByRole('heading', { level: 1, name: t.heading })).toBeVisible();
}

const value = (page: Page, id: string) => page.getByTestId(`stat-${id}`);

async function shot(page: Page, testInfo: TestInfo, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  await page.screenshot({
    path: path.join(dir, `${name}--${testInfo.project.name}.jpg`),
    type: 'jpeg',
    quality: 80,
    fullPage: true,
  });
}

const reducedMotion = (testInfo: TestInfo) => testInfo.project.name === 'mobile-reduced-motion';
/** The dark project is for what colour changes (axe, the layouts); the logic is the same in light. */
const lightOnly = (testInfo: TestInfo) =>
  test.skip(
    testInfo.project.name === 'mobile-dark',
    'Not about colour: the light project covers it.',
  );

test.describe('J3 summary', () => {
  test('counts the stats up over 600 ms and settles on the recorded values', async ({
    page,
  }, testInfo) => {
    test.skip(reducedMotion(testInfo), 'covered by the reduced-motion test');
    lightOnly(testInfo);
    await page.clock.install();
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await page.clock.pauseAt(Date.now() + 60_000);
    await page.clock.runFor(1_000);
    await expect(value(page, 'time')).toHaveText('41 min');
    await expect(value(page, 'distance')).toHaveText(
      new RegExp(`^${(long.distanceM / 1000).toFixed(1)}\\u00a0km$`),
    );
    await expect(value(page, 'steps')).toHaveText(long.stepsEst.toLocaleString('en-GB'));
    await expect(value(page, 'green')).toHaveText('78%');
    await expect(value(page, 'parks')).toHaveText('3');
    await expect(value(page, 'new-parks')).toHaveText('3');
    await expect(page.getByTestId('route-preview')).toBeVisible();
    await shot(page, testInfo, 'summary');
  });

  test('starts at zero and is part-way after 300 ms', async ({ page }, testInfo) => {
    test.skip(reducedMotion(testInfo), 'static values under reduced motion');
    lightOnly(testInfo);
    await page.clock.install();
    await seed(page, [long]);
    // Freeze time before the summary opens, so the count-up has not started.
    await page.clock.pauseAt(Date.now() + 10_000);
    await page.goto(summaryPath(walkIds.long));
    // The screen loads lazily: step the paused clock until it is there.
    const heading = page.getByRole('heading', { level: 1, name: t.heading });
    for (let i = 0; i < 100 && !(await heading.isVisible()); i++) await page.clock.runFor(20);
    await expect(heading).toBeVisible();
    const early = Number((await value(page, 'steps').textContent())!.replace(/,/g, ''));
    expect(early).toBeLessThan(long.stepsEst);
    await page.clock.runFor(300);
    const mid = Number((await value(page, 'steps').textContent())!.replace(/,/g, ''));
    expect(mid).toBeGreaterThan(early);
    expect(mid).toBeLessThan(long.stepsEst);
    await page.clock.runFor(600);
    await expect(value(page, 'steps')).toHaveText(long.stepsEst.toLocaleString('en-GB'));
  });

  test('fires confetti once, or never under reduced motion', async ({ page }, testInfo) => {
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    const confetti = page.getByTestId('confetti');
    if (reducedMotion(testInfo)) {
      await expect(confetti).toHaveCount(0);
      // Static values straight away, with no count-up.
      await expect(value(page, 'time')).toHaveText('41 min');
      await expect(value(page, 'parks')).toHaveText('3');
      await shot(page, testInfo, 'summary-reduced-motion');
    } else {
      await expect(confetti).toHaveAttribute('data-fired', /yes|done/);
      await expect(confetti).toHaveCount(1);
    }
  });

  test('has no axe violations, at 130% text too', async ({ page }) => {
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await expect(value(page, 'parks')).toHaveText('3');
    const check = async () => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
    };
    await check();
    await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
    await check();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('130% text keeps every stat and button on screen', async ({ page }, testInfo) => {
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
    await expect(value(page, 'parks')).toHaveText('3');
    await expect(page.getByRole('button', { name: t.save })).toBeVisible();
    await expect(page.getByRole('button', { name: t.done })).toBeVisible();
    await shot(page, testInfo, 'summary-130');
  });

  test('fits a 375 px wide phone', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('desktop'), 'phone width only');
    await page.setViewportSize({ width: 375, height: 812 });
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await expect(value(page, 'parks')).toHaveText('3');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, testInfo, 'summary-375');
  });

  test('Save adds the loop to favourites; Done goes home', async ({ page }, testInfo) => {
    lightOnly(testInfo);
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await page.getByRole('button', { name: t.save }).click();
    await expect(page.getByRole('button', { name: t.savedButton })).toBeDisabled();
    await expect(page.getByRole('status').filter({ hasText: t.saved })).toBeVisible();
    expect((await favourites(page)).map((f) => (f as { loopId: string }).loopId)).toEqual([
      fixtureLoop.id,
    ]);
    await page.getByRole('button', { name: t.done }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('a walk under five minutes asks "Save anyway?"', async ({ page }, testInfo) => {
    lightOnly(testInfo);
    await seed(page, [short]);
    await openSummary(page, walkIds.short);
    await page.getByRole('button', { name: t.save }).click();
    await expect(page.getByRole('heading', { name: t.saveAnywayTitle })).toBeVisible();
    expect(await favourites(page)).toEqual([]);
    await shot(page, testInfo, 'save-anyway');
    await page.getByRole('button', { name: t.saveAnyway }).click();
    await expect(page.getByRole('button', { name: t.savedButton })).toBeVisible();
    expect(await favourites(page)).toHaveLength(1);
  });
});
