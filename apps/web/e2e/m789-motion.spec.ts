import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { historyStrings as t } from '../src/features/history/historyStrings';
import { placeStrings } from '../src/features/places/placeStrings';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { evidence } from './evidence';
import { freezeAt, settled } from './motion-support';
import { realMotion } from './storage';

// About motion itself: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.use({ storageState: realMotion });

// M7 lists and M9 loading to content (DESIGN.md §5): walks history, the walk's detail, stats and
// "My places". Frames are held mid-animation (an observer pauses every animation the moment it
// starts, then `freezeAt` sets the clock of all of them), so the checks look at where things
// are, never at timing. Reduced motion: opacity only. The bin line (M8) is in bin.spec.ts.

const reduced = (testInfo: TestInfo) => testInfo.project.name === 'mobile-reduced-motion';
// The reduced-motion project runs only the test named for it; dark repeats the cheap ones.
const only = (testInfo: TestInfo) =>
  test.skip(reduced(testInfo), 'Covered by the reduced-motion test.');

const OCT = (day: number) => Date.UTC(2026, 9, day, 9);
const SEP = (day: number) => Date.UTC(2026, 8, day, 9);
const walks = [
  { ...fixtureFinished('m7-a'), startedAt: OCT(28) },
  { ...fixtureFinished('m7-b'), startedAt: OCT(21) },
  { ...fixtureFinished('m7-c'), startedAt: OCT(14) },
  { ...fixtureFinished('m7-d'), startedAt: OCT(7) },
  { ...fixtureFinished('m7-e'), startedAt: SEP(25) },
  { ...fixtureFinished('m7-f'), startedAt: SEP(12) },
];
const places = [
  { id: 'm7-p1', lat: 51.46, lng: -0.15, label: 'Good bin', createdAt: 1 },
  { id: 'm7-p2', lat: 51.461, lng: -0.151, label: 'Gate sticks', createdAt: 2 },
  { id: 'm7-p3', lat: 51.462, lng: -0.152, label: 'Dog-friendly cafe', createdAt: 3 },
];

/** Puts walks and places into the app's database (raw IndexedDB, once the app has made it). */
async function seed(page: Page, data: { walks?: unknown[]; places?: unknown[] }) {
  await page.goto('/');
  await page.evaluate(
    async ({ walks, places, loop }) => {
      for (let i = 0; i < 100; i++) {
        if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const h = open.result;
          const tx = h.transaction(['walks', 'loops', 'places'], 'readwrite');
          tx.objectStore('walks').clear();
          tx.objectStore('places').clear();
          tx.objectStore('loops').put(loop);
          for (const w of walks) tx.objectStore('walks').put(w);
          for (const p of places) tx.objectStore('places').put(p);
          tx.oncomplete = () => {
            h.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { walks: data.walks ?? [], places: data.places ?? [], loop: fixtureLoop },
  );
}

const count = (page: Page, store: 'walks' | 'places') =>
  page.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const c = open.result.transaction(name).objectStore(name).count();
          c.onsuccess = () => {
            open.result.close();
            resolve(c.result);
          };
        };
      }),
    store,
  );

declare global {
  interface Window {
    __hold?: boolean;
  }
}

/**
 * From now on every animation that starts is paused at once (a mutation observer, so before the
 * first frame), until `letGo`. Then `freezeAt` puts all of them at the same moment.
 */
async function hold(page: Page, only?: 'exits') {
  await page.evaluate((only) => {
    window.__hold = true;
    const sweep = () => {
      if (!window.__hold) return;
      for (const a of document.getAnimations()) {
        if (a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity) continue;
        const target = (a.effect as KeyframeEffect | null)?.target;
        // Only a list row on its way out (not the loading line, which leaves at the same time).
        if (only === 'exits' && !target?.parentElement?.closest('li[data-motion="exiting"]')) {
          if (!(target as Element | null)?.matches('li[data-motion="exiting"]')) continue;
        }
        a.pause();
      }
    };
    new MutationObserver(sweep).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    document.addEventListener('transitionrun', sweep, true);
    document.addEventListener('animationstart', sweep, true);
  }, only);
}

/** Waits until nothing is running but what `hold` is holding. */
const quiet = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity,
            ).length,
      ),
    )
    .toBe(0);

async function letGo(page: Page) {
  await page.evaluate(() => {
    window.__hold = false;
    for (const a of document.getAnimations()) if (a.playState === 'paused') a.play();
  });
}

/** Moves to a tab in the app without reloading, so what was held stays held. */
async function openTab(page: Page, name: string) {
  await page.getByRole('link', { name, exact: true }).click();
}

const opacityOf = (el: Locator) => el.evaluate((n) => Number(getComputedStyle(n).opacity));
const blurOf = (el: Locator) =>
  el.evaluate((n) => {
    const m = /blur\((.+?)px\)/.exec(getComputedStyle(n).filter);
    return m ? Number(m[1]) : 0;
  });
const translateY = (el: Locator) =>
  el.evaluate((n) => {
    const v = getComputedStyle(n).translate;
    return v === 'none' ? 0 : Number(v.split(' ')[1]?.replace('px', '') ?? 0);
  });
const heightOf = (el: Locator) => el.evaluate((n) => n.getBoundingClientRect().height);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
});

test.describe('walks history', () => {
  test('loading hands over to the list with a blur, then rows rise in staggered', async ({
    page,
  }, testInfo) => {
    only(testInfo);
    await seed(page, { walks });
    await hold(page);
    await openTab(page, 'Walks');
    const content = page.locator('.ol-handover-in');
    await expect(content).toBeVisible();
    const rows = page.getByTestId('walk-list').locator('.ol-presence-inner');
    await expect(rows.first()).toBeAttached();

    // 100 ms in: the content is part way out of its blur; the first rows are on their way and
    // the later ones (40 ms apart) have not started.
    await freezeAt(page.locator('body'), 100);
    const opacity = await opacityOf(content);
    expect(opacity).toBeGreaterThan(0);
    expect(opacity).toBeLessThan(1);
    const blur = await blurOf(content);
    expect(blur).toBeGreaterThan(0);
    expect(blur).toBeLessThan(4);
    expect(await opacityOf(rows.first())).toBeGreaterThan(0);
    expect(await translateY(rows.first())).toBeGreaterThan(0);
    expect(await translateY(rows.first())).toBeLessThanOrEqual(8);
    // Row 4 of the list has waited 160 ms: nothing yet.
    expect(await opacityOf(rows.nth(4))).toBe(0);
    await evidence(page, testInfo, 'walks-handover-mid');

    await letGo(page);
    const list = page.getByTestId('walk-list');
    await settled(list);
    await expect(page.getByTestId('walk-row')).toHaveCount(walks.length);
    expect(await opacityOf(rows.first())).toBe(1);
    expect(await blurOf(content)).toBe(0);
    // No filter is left on the content at rest (a map inside it must not sit under one).
    expect(await content.evaluate((n) => getComputedStyle(n).filter)).toBe('none');
    // Month headers are part of the list, in their places.
    await expect(page.getByRole('heading', { level: 2, name: /September 2026/ })).toBeVisible();
    await evidence(page, testInfo, 'walks-rest');
  });

  test('a deleted walk collapses away; the data is already gone', async ({ page }, testInfo) => {
    only(testInfo);
    await seed(page, { walks });
    await openTab(page, 'Walks');
    await expect(page.getByTestId('walk-row')).toHaveCount(walks.length);
    await settled(page.getByTestId('walk-list'));
    // Open the second walk of October.
    await page.getByTestId('walk-row').nth(1).click();
    await expect(page.getByTestId('detail-time')).toBeVisible();
    await settled(page.locator('main'));
    await page.getByRole('button', { name: t.detail.delete }).click();

    await hold(page, 'exits');
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: t.confirmDelete.confirm })
      .click();
    await expect(page).toHaveURL(/\/walks$/);
    // The list returns with the walk's row still there, leaving: the real rows are one fewer.
    const leaving = page.getByTestId('walk-list').locator('[data-motion="exiting"]');
    await expect(leaving).toHaveCount(1);
    await expect(page.getByTestId('walk-row')).toHaveCount(walks.length - 1);
    expect(await count(page, 'walks')).toBe(walks.length - 1);

    // The list has arrived (only the leaving row is held); 70 ms into its exit it is part
    // faded and its space part closed.
    await quiet(page);
    await freezeAt(leaving, 70);
    const full = await heightOf(page.getByTestId('walk-row').first().locator('xpath=../..'));
    const height = await heightOf(leaving);
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThan(full);
    const fade = await opacityOf(leaving.locator('.ol-presence-inner'));
    expect(fade).toBeGreaterThan(0);
    expect(fade).toBeLessThan(1);
    await evidence(page, testInfo, 'walk-delete-mid-collapse');

    await letGo(page);
    await settled(page.getByTestId('walk-list'));
    await expect(leaving).toHaveCount(0);
    await expect(page.getByTestId('walk-row')).toHaveCount(walks.length - 1);
    await evidence(page, testInfo, 'walk-delete-rest');
  });

  test('walk detail: loading hands over with a blur', async ({ page }, testInfo) => {
    only(testInfo);
    await seed(page, { walks });
    await openTab(page, 'Walks');
    await expect(page.getByTestId('walk-row').first()).toBeVisible();
    await settled(page.getByTestId('walk-list'));
    await hold(page);
    await page.getByTestId('walk-row').first().click();
    // The detail's own handover (the list's, still on its way out, is not it).
    const content = page
      .locator('.ol-handover-in')
      .filter({ has: page.getByTestId('detail-time') });
    await expect(content).toBeAttached();
    await freezeAt(page.locator('body'), 100);
    expect(await opacityOf(content)).toBeGreaterThan(0);
    expect(await opacityOf(content)).toBeLessThan(1);
    expect(await blurOf(content)).toBeGreaterThan(0);
    await evidence(page, testInfo, 'detail-handover-mid');
    await letGo(page);
    await settled(page.locator('main'));
    expect(await content.evaluate((n) => getComputedStyle(n).filter)).toBe('none');
  });
});

test('stats: loading hands over, and the tiles rise in staggered', async ({ page }, testInfo) => {
  only(testInfo);
  // The map on this screen costs seconds of CPU: once, in light.
  test.skip(testInfo.project.name === 'mobile-dark', 'Light only.');
  await seed(page, {
    walks: [{ ...fixtureFinished('m7-s1'), startedAt: Date.now() - 60_000 }],
  });
  await hold(page);
  await openTab(page, 'Stats');
  const content = page.locator('.ol-handover-in');
  await expect(content).toBeAttached();
  await expect(page.getByTestId('stat-walks')).toBeAttached();
  await freezeAt(page.locator('body'), 100);
  const tile = (id: string) => page.getByTestId(`stat-${id}`).locator('xpath=..');
  // Tile 0 has been rising for 100 ms; tile 3 waits until 120 ms.
  expect(await opacityOf(tile('walks'))).toBeGreaterThan(0);
  expect(await opacityOf(tile('time'))).toBe(0);
  expect(await opacityOf(content)).toBeLessThan(1);
  await evidence(page, testInfo, 'stats-handover-mid');
  await letGo(page);
  await settled(page.locator('main, body').first());
  expect(await opacityOf(tile('time'))).toBe(1);
});

test('my places: a deleted place collapses away and the rest close up', async ({
  page,
}, testInfo) => {
  only(testInfo);
  await seed(page, { places });
  await page.goto('/settings');
  const list = page.getByTestId('places-list');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await settled(list);
  await page.getByRole('button', { name: placeStrings.settings.edit('Gate sticks') }).click();
  await page.getByRole('button', { name: placeStrings.dialog.delete }).click();
  await hold(page, 'exits');
  await page
    .getByTestId('place-delete-confirm')
    .getByRole('button', { name: placeStrings.dialog.delete })
    .click();
  const leaving = list.locator('[data-motion="exiting"]');
  await expect(leaving).toHaveCount(1);
  await quiet(page);
  await freezeAt(leaving, 70);
  const row = list.getByRole('listitem').first();
  const full = await heightOf(row);
  const height = await heightOf(leaving);
  expect(height).toBeGreaterThan(0);
  expect(height).toBeLessThan(full);
  await evidence(page, testInfo, 'place-delete-mid-collapse');
  await letGo(page);
  await settled(list);
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByTestId('places-count')).toHaveText('2 places');
  expect(await count(page, 'places')).toBe(2);
});

for (const percent of [130, 200]) {
  test(`at ${percent}% text the lists, the detail and My places fit, with their motion at rest`, async ({
    page,
  }, testInfo) => {
    only(testInfo);
    await seed(page, { walks, places });
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
    await page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });
    await openTab(page, 'Walks');
    // (The list is windowed: at large text only the rows near the screen are drawn.)
    await expect(page.getByTestId('walk-row').first()).toBeVisible();
    await settled(page.getByTestId('walk-list'));
    expect(await overflow()).toBe(false);
    await evidence(page, testInfo, `walks-text-${percent}`);
    await page.getByTestId('walk-row').first().click();
    await expect(page.getByTestId('detail-time')).toBeVisible();
    await settled(page.locator('main'));
    expect(await overflow()).toBe(false);
    await evidence(page, testInfo, `detail-text-${percent}`);
    await page.goto('/settings');
    const list = page.getByTestId('places-list');
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });
    await settled(list);
    expect(await overflow()).toBe(false);
    await list.scrollIntoViewIfNeeded();
    await evidence(page, testInfo, `places-text-${percent}`);
  });
}

test('reduced motion: lists and loading fade only, nothing moves or blurs', async ({
  page,
}, testInfo) => {
  test.skip(!reduced(testInfo), 'Runs in the reduced-motion project.');
  await seed(page, { walks, places });
  await hold(page);
  await openTab(page, 'Walks');
  const content = page.locator('.ol-handover-in');
  await expect(content).toBeVisible();
  const rows = page.getByTestId('walk-list').locator('.ol-presence-inner');
  await expect(rows.first()).toBeAttached();
  await freezeAt(page.locator('body'), 75);
  // Half way through its 150 ms fade, with no blur and no rise, and no stagger.
  const fade = await opacityOf(content);
  expect(fade).toBeGreaterThan(0);
  expect(fade).toBeLessThan(1);
  expect(await blurOf(content)).toBe(0);
  expect(await translateY(rows.first())).toBe(0);
  expect(await translateY(rows.nth(4))).toBe(0);
  expect(await opacityOf(rows.nth(4))).toBeGreaterThan(0);
  await evidence(page, testInfo, 'walks-reduced-mid');
  await letGo(page);
  await settled(page.getByTestId('walk-list'));
  await expect(page.getByTestId('walk-row')).toHaveCount(walks.length);

  // A deleted place only fades, and its space closes after the fade.
  await page.goto('/settings');
  const list = page.getByTestId('places-list');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await settled(list);
  await page.getByRole('button', { name: placeStrings.settings.edit('Gate sticks') }).click();
  await page.getByRole('button', { name: placeStrings.dialog.delete }).click();
  await page
    .getByTestId('place-delete-confirm')
    .getByRole('button', { name: placeStrings.dialog.delete })
    .click();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  expect(await count(page, 'places')).toBe(2);
});
