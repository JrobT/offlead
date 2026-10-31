import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { shareStrings } from '../src/features/share/shareStrings';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { summaryStrings as t } from '../src/features/summary/summaryStrings';
import { summaryPath } from '../src/features/walking/paths';
import { settled } from './motion-support';
import { realMotion } from './storage';

// J3 (S1): the walk summary is the share card. A finished London walk (core's synthetic
// walker) is put into Dexie, then the summary is opened. The draw-in runs on Motion, which
// Playwright's fake clock drives (lessons: CI-E2E); everything else waits on state.

const walkIds = { long: 'walk-long', short: 'walk-short', older: 'walk-older' } as const;
const long = fixtureFinished(walkIds.long, { durationSec: 41 * 60 });
const short = fixtureFinished(walkIds.short, { durationSec: 3 * 60 });
const c = shareStrings.composer;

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

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: t.heading });
const card = (page: Page) => page.getByRole('slider', { name: c.preview });
const heart = (page: Page) => page.getByRole('button', { name: t.save });

async function openSummary(page: Page, id: string) {
  await page.goto(summaryPath(id));
  await expect(heading(page)).toBeVisible();
}

/** The card is drawn whole and nothing on the screen is still moving. */
async function cardSettled(page: Page) {
  await expect(card(page)).toHaveAttribute('data-drawing', 'false');
  await settled(page.locator('main'));
}

const count = async (page: Page) => Number((await card(page).getAttribute('data-count')) ?? 0);

/**
 * Full-page by default. A card scrolled to another layout is shot in the viewport: Playwright's
 * full-page capture re-lays the page out, which sends the scroller back to its first card.
 */
async function shot(page: Page, testInfo: TestInfo, name: string, fullPage = true) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  // Evidence of the screen at rest: let the confetti land (not in the frozen mid-draw-in frame).
  const confetti = page.getByTestId('confetti');
  if (!name.includes('mid') && (await confetti.count()) > 0) {
    await expect(confetti).toHaveAttribute('data-fired', 'done', { timeout: 10_000 });
  }
  await page.screenshot({
    path: path.join(dir, `${name}--${testInfo.project.name}.png`),
    fullPage,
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
  // The draw-in itself: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
  test.describe('draw-in', () => {
    test.use({ storageState: realMotion });

    test('the card draws itself in: the numbers count up, then it settles on the walk', async ({
      page,
    }, testInfo) => {
      test.skip(reducedMotion(testInfo), 'covered by the reduced-motion test');
      lightOnly(testInfo);
      await page.clock.install();
      await seed(page, [long]);
      // Freeze time before the summary opens, so the draw-in has not started.
      await page.clock.pauseAt(Date.now() + 10_000);
      await page.goto(summaryPath(walkIds.long));
      const started = async () =>
        (await card(page).count()) > 0 && (await card(page).getAttribute('data-count')) !== null;
      for (let i = 0; i < 200 && !(await started()); i++) {
        await page.clock.runFor(20);
      }
      await expect(card(page)).toHaveAttribute('data-motion', 'entering');
      const early = await count(page);
      expect(early).toBeLessThan(100);
      await page.clock.runFor(250);
      const mid = await count(page);
      expect(mid).toBeGreaterThan(early);
      expect(mid).toBeLessThan(100);
      if (process.env.EVIDENCE_TASK) {
        await shot(page, testInfo, 'summary-mid-draw-in');
      }
      await page.clock.runFor(2_500);
      await page.clock.resume();
      await expect(card(page)).toHaveAttribute('data-motion', 'settled');
      await expect(card(page)).toHaveAttribute('data-count', '100');
      await expect(card(page)).toHaveAttribute('data-drawing', 'false');
      // The card says the recorded walk (its description is the card's words).
      const describedBy = await card(page).getAttribute('aria-describedby');
      await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(
        new RegExp(
          `^Your route share card: 41 min, ${(long.distanceM / 1000).toFixed(1)} km, ` +
            `${long.stepsEst.toLocaleString('en-GB')} steps, 78% green\\.$`,
        ),
      );
    });
  });

  test('chips say what is true: first walk and new parks, then the stats line', async ({
    page,
  }, testInfo) => {
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await cardSettled(page);
    const chips = page.getByRole('list', { name: t.highlightsLabel }).getByRole('listitem');
    await expect(chips).toHaveText([t.highlights.first, t.highlights.newParks(3)]);
    await expect(page.getByTestId('stats-line')).toHaveText(t.statsLine(3));
    await shot(page, testInfo, 'summary');
  });

  test('a longer walk than the rest of the month says so, and is not the first', async ({
    page,
  }, testInfo) => {
    lightOnly(testInfo);
    const older = {
      ...fixtureFinished(walkIds.older, { durationSec: 20 * 60 }),
      startedAt: long.startedAt - 86_400_000,
      distanceM: 1200,
      newParks: [],
    };
    await seed(page, [long, older]);
    await openSummary(page, walkIds.long);
    await cardSettled(page);
    const chips = page.getByRole('list', { name: t.highlightsLabel }).getByRole('listitem');
    await expect(chips).toHaveText([t.highlights.newParks(3), t.highlights.longestMonth]);
  });

  test('reduced motion: no confetti, no draw-in; the card is whole at once', async ({
    page,
  }, testInfo) => {
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    const confetti = page.getByTestId('confetti');
    if (reducedMotion(testInfo)) {
      await expect(confetti).toHaveCount(0);
      await expect(card(page)).toHaveAttribute('data-motion', 'settled');
      await expect(card(page)).toHaveAttribute('data-drawing', 'false');
      // No count-up: the first time the card is shown it is the finished card.
      await expect(card(page)).toHaveAttribute('data-count', '100');
      await shot(page, testInfo, 'summary-reduced-motion');
    } else {
      await expect(confetti).toHaveAttribute('data-fired', /yes|done/);
      await expect(confetti).toHaveCount(1);
    }
  });

  test('has no axe violations, at 130% text too', async ({ page }) => {
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await cardSettled(page);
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

  for (const scale of [130, 200]) {
    test(`a 375 px phone at ${scale}% text keeps the card, chips and actions on the page`, async ({
      page,
    }, testInfo) => {
      lightOnly(testInfo);
      await page.setViewportSize({ width: 375, height: 812 });
      await seed(page, [long]);
      await openSummary(page, walkIds.long);
      await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
      await cardSettled(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      // The heart and the photo pill stay on the card.
      const box = (await card(page).boundingBox())!;
      for (const control of [heart(page), page.getByRole('button', { name: c.addPhoto })]) {
        const b = (await control.boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(box.x);
        expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
        expect(b.y).toBeGreaterThanOrEqual(box.y);
        expect(b.y + b.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
      }
      await expect(page.getByRole('button', { name: c.share })).toBeVisible();
      await expect(page.getByRole('button', { name: c.saveImage })).toBeVisible();
      await shot(page, testInfo, `summary-375-text-${scale}`);
    });
  }

  test('the heart saves the loop and takes it out again; Close goes home', async ({
    page,
  }, testInfo) => {
    lightOnly(testInfo);
    await seed(page, [long]);
    await openSummary(page, walkIds.long);
    await expect(heart(page)).toHaveAttribute('aria-pressed', 'false');
    await heart(page).click();
    await expect(heart(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status').filter({ hasText: t.saved })).toBeVisible();
    expect((await favourites(page)).map((f) => (f as { loopId: string }).loopId)).toEqual([
      fixtureLoop.id,
    ]);
    await heart(page).click();
    await expect(heart(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('status').filter({ hasText: t.removed })).toBeVisible();
    expect(await favourites(page)).toEqual([]);
    await page.getByRole('button', { name: t.close }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('a walk under five minutes asks "Save anyway?"', async ({ page }, testInfo) => {
    lightOnly(testInfo);
    await seed(page, [short]);
    await openSummary(page, walkIds.short);
    await heart(page).click();
    await expect(page.getByRole('heading', { name: t.saveAnywayTitle })).toBeFocused();
    expect(await favourites(page)).toEqual([]);
    await settled(page.locator('main'));
    await shot(page, testInfo, 'save-anyway');
    await page.getByRole('button', { name: t.saveAnyway }).click();
    await expect(heart(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(heart(page)).toBeFocused();
    expect(await favourites(page)).toHaveLength(1);
  });
});

test('evidence: the three layouts and a photo', async ({ page }, testInfo) => {
  test.skip(
    !process.env.EVIDENCE_TASK || testInfo.project.name === 'mobile-reduced-motion',
    'evidence runs only',
  );
  /** Which card the scroller rests on (a fraction while it moves). */
  const shown = () => card(page).evaluate((el) => el.scrollLeft / el.clientWidth);
  await seed(page, [long]);
  await openSummary(page, walkIds.long);
  await cardSettled(page);
  for (const layout of ['Stats', 'Teemo'] as const) {
    await page.getByRole('button', { name: c.showLayout(layout) }).click();
    await expect(card(page)).toHaveAttribute('data-layout', layout.toLowerCase());
    await expect.poll(shown).toBeCloseTo(layout === 'Stats' ? 1 : 2, 2);
    await settled(page.locator('main'));
    await expect(card(page)).toHaveAttribute('data-drawing', 'false');
    await shot(page, testInfo, `summary-layout-${layout.toLowerCase()}`, false);
  }
  await page.getByRole('button', { name: c.showLayout('Route') }).click();
  const photo = path.resolve(
    import.meta.dirname,
    '../src/features/share/fixtures/sample-photo.jpg',
  );
  await page.getByTestId('photo-input').setInputFiles(photo);
  await expect(card(page)).toHaveAttribute('data-style', 'photo');
  await expect(card(page)).toHaveAttribute('data-drawing', 'false');
  await expect.poll(shown).toBeCloseTo(0, 2);
  await settled(page.locator('main'));
  await shot(page, testInfo, 'summary-photo', false);
});
