// J1, from the chip to "Start walk" (T11): the route options screen on the fake loops hook
// (fixtures, so no Worker is needed), in both themes, with reduced motion, axe on every state.
//
// Waits use the app's own signals (data attributes on [data-testid=loop-options] and the map),
// never the wall clock. The fly and the draw are timed on the page's own clock, the way
// map.spec.ts does it (docs/evidence/CI-E2E): a slow renderer cannot stretch them.
//
// The loops hook is the fake (src/features/loops/useLoops.fake.ts): `?state=` on the Walk
// address picks a state, and the Walk screen's real chip does the navigation.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { routeDrawDuration } from '../src/lib/map/motion';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { loopStrings } from '../src/features/loops/loopStrings';
import { FORCED_STATES, type ForcedState } from '../src/features/loops/forcedStates';
import { WALKING_PATH } from '../src/features/walking/paths';
import { strings } from '../src/strings';
import { pauseClock, stubBasemap } from './map-support';
import { realMotion } from './storage';

// Not imported from useLoops.fake.ts: that file reads Vite's env, which Playwright's Node lacks.
const FAKE_SHUFFLE_MS = 350;
/** The cool-down the fake's `shuffle-busy` reports (FAKE_BUSY_RETRY_SEC), in ms. */
const FAKE_BUSY_RETRY_MS = 3000;
/** Longer than the fly (600 ms) and the longest draw (2 s) put together. */
const MOVE_AND_DRAW_MS = 3000;

// A London start (never a personal location): Clapham Common.
const LONDON = { latitude: 51.4618, longitude: -0.1384 };
test.use({ geolocation: LONDON, permissions: ['geolocation'] });

const isReduced = (testInfo: TestInfo) => testInfo.project.name === 'mobile-reduced-motion';
const isDesktop = (testInfo: TestInfo) => testInfo.project.name === 'desktop-light';
/**
 * The desktop project repeats only what the wide layout changes: the whole journey, the panel beside
 * the map, and axe on the ready screen. The rest is the same on any width.
 */
const phoneOnly = (testInfo: TestInfo) =>
  test.skip(isDesktop(testInfo), 'The same on any width: the phone project covers it.');

test.beforeEach(async ({ page }, testInfo) => {
  await stubBasemap(page);
  // The evidence is taken at 360 px, the narrowest phone DESIGN.md targets.
  if (!isDesktop(testInfo)) await page.setViewportSize({ width: 360, height: 740 });
});

// -- helpers -------------------------------------------------------------------

const screen = (page: Page) => page.getByTestId('loop-options');
const map = (page: Page) => page.getByTestId('walk-map');
const cards = (page: Page) => page.getByTestId('loop-card');
const attr = (page: Page, name: string) => screen(page).getAttribute(name);

/** Opens Walk (optionally forcing a fake state) and taps the 40-minute chip. */
async function tapChip(page: Page, state?: ForcedState) {
  await page.goto(`/?state=${state ?? 'ready'}`);
  await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
}

/** Cards are up, and the first loop is drawn on a map that has finished loading. */
async function waitForLoops(page: Page) {
  await expect(screen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await expect(cards(page).first()).toBeVisible();
  await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
}

/** A swipe to the next (or previous) card, by scrolling the carousel. */
async function swipe(page: Page, direction: 'next' | 'previous' = 'next') {
  const box = await page.getByTestId('loop-carousel').boundingBox();
  if (!box) throw new Error('No carousel on the page');
  // A horizontal wheel scroll past the snap midpoint: the browser's own
  // scrolling, scroll-snap and scrollend, which is what the carousel listens
  // to. CDP's synthesizeScrollGesture does nothing on GitHub's Linux
  // runners (the carousel never moved), so it isn't used.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(direction === 'next' ? box.width * 0.75 : -box.width * 0.75, 0);
}

async function noAxeViolations(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const builder = new AxeBuilder({ page });
  const { violations } = await builder.analyze();
  expect(violations).toEqual([]);
}

/**
 * A viewport screenshot (not full page: that would clear the WebGL canvas). Only in an evidence run
 * (EVIDENCE_TASK): the pictures are kept in docs/evidence/, and taking them on every CI run cost
 * seconds of software rendering for nothing.
 */
async function shot(page: Page, testInfo: TestInfo, name: string) {
  if (!process.env.EVIDENCE_TASK) return;
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
  if (!isDesktop(testInfo))
    await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const file = `${name}--${testInfo.project.name}.png`;
  const body = await page.screenshot();
  const task = process.env.EVIDENCE_TASK;
  if (task) {
    const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, file), body);
  }
  await testInfo.attach(file, { body, contentType: 'image/png' });
}

// -- the journey -----------------------------------------------------------------

test('3 taps from opening the app: chip, choose a card, Start walk', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const taps: string[] = [];

  await page.goto('/?state=ready');
  await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
  taps.push('chip');
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await waitForLoops(page);
  await expect(cards(page)).toHaveCount(3);
  const ids = await cards(page).evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-loop-id')),
  );
  // The first loop is already chosen and drawn: the journey is two taps if you like it.
  expect(await attr(page, 'data-selected-loop')).toBe(ids[0]);
  await shot(page, testInfo, 'loops-ready');

  await swipe(page);
  taps.push('card');
  await expect(screen(page)).toHaveAttribute('data-selected-index', '1');
  expect(await attr(page, 'data-selected-loop')).toBe(ids[1]);
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await shot(page, testInfo, 'loops-second-card');

  await page.getByRole('button', { name: loopStrings.start }).click();
  taps.push('start');
  await expect(page).toHaveURL(new RegExp(`${WALKING_PATH}$`));
  await expect(page.getByTestId('walking-screen')).toHaveAttribute('data-loop-id', ids[1] ?? '');

  expect(taps).toEqual(['chip', 'card', 'start']);
  expect(errors).toEqual([]);
});

// Times the fly and the draw on the page clock: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.describe('with real motion', () => {
  test.use({ storageState: realMotion });

  test('swiping flies the map to the loop in 600 ms and draws it (jumps and draws at once under reduced motion)', async ({
    page,
  }, testInfo) => {
    phoneOnly(testInfo);
    // The page's own clock (see pauseClock): a slow renderer can't stretch the fly or the draw.
    await page.clock.install();
    await tapChip(page);
    await waitForLoops(page);
    await pauseClock(page);

    const moves = Number(await attr(page, 'data-map-moves'));
    const first = await attr(page, 'data-selected-loop');
    await swipe(page);
    await expect(screen(page)).toHaveAttribute('data-selected-index', '1');
    const second = await attr(page, 'data-selected-loop');
    expect(second).not.toBe(first);

    if (isReduced(testInfo)) {
      // A jump, and the route is there at once: no time has passed on the paused clock.
      await expect(screen(page)).toHaveAttribute('data-map-moves', String(moves + 1));
      await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
      expect(Number(await attr(page, 'data-map-last-move-ms'))).toBe(0);
      await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
    } else {
      // Flying and drawing: both start with the selection and the clock is paused.
      await expect(screen(page)).toHaveAttribute('data-map-moving', 'true');
      await expect(map(page)).toHaveAttribute('data-route-state', 'drawing');
      expect(await attr(page, 'data-map-moves')).toBe(String(moves));
      // 600 ms: still flying 5 ms short of it, landed 20 ms after.
      await page.clock.fastForward(595);
      await expect(screen(page)).toHaveAttribute('data-map-moving', 'true');
      await page.clock.fastForward(25);
      await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
      await expect(screen(page)).toHaveAttribute('data-map-moves', String(moves + 1));
      const tookMs = Number(await attr(page, 'data-map-last-move-ms'));
      expect(tookMs).toBeGreaterThanOrEqual(600);
      expect(tookMs).toBeLessThan(640);
      // The route is still drawing itself (1.2-2.0 s, DESIGN.md §5)...
      await expect(map(page)).toHaveAttribute('data-route-state', 'drawing');
      await page.clock.fastForward(routeDrawDuration(5000) + 100);
      await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
    }
    // ...and the camera ends with the whole loop in view.
    await expect(screen(page)).toHaveAttribute('data-framed-loop', second ?? '');
  });
});

test('shuffle brings new loops and starts again from the first', async ({ page }, testInfo) => {
  phoneOnly(testInfo);
  // The fake's shuffle takes FAKE_SHUFFLE_MS on the page's clock; paused, "shuffling" can be
  // seen for as long as the test likes (see pauseClock).
  await page.clock.install();
  await tapChip(page);
  await waitForLoops(page);
  await pauseClock(page);
  await page.getByRole('button', { name: loopStrings.showLoop(2, 3) }).click();
  await expect(screen(page)).toHaveAttribute('data-selected-index', '1');
  await page.clock.fastForward(MOVE_AND_DRAW_MS);
  const before = await attr(page, 'data-selected-loop');

  await page.getByRole('button', { name: loopStrings.shuffle }).click();
  await expect(screen(page)).toHaveAttribute('data-shuffling', 'true');
  // The old loops stay up while the new ones come.
  await expect(cards(page)).toHaveCount(3);
  expect(await attr(page, 'data-selected-loop')).toBe(before);
  await page.clock.fastForward(FAKE_SHUFFLE_MS + 20);
  await expect(screen(page)).toHaveAttribute('data-shuffling', 'false');
  await expect(screen(page)).toHaveAttribute('data-selected-index', '0');
  const after = await attr(page, 'data-selected-loop');
  expect(after).not.toBe(before);
  // The map flies to the new first loop, draws it, and ends with all of it in view.
  await page.clock.fastForward(MOVE_AND_DRAW_MS);
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
  await expect(screen(page)).toHaveAttribute('data-framed-loop', after ?? '');
});

test('a shuffle the Worker refuses keeps the loops, says so, and counts down before Try again', async ({
  page,
}, testInfo) => {
  phoneOnly(testInfo);
  // The cool-down runs on the page's clock: jump over it rather than wait it out.
  await page.clock.install();
  await tapChip(page, 'shuffle-busy');
  await waitForLoops(page);
  const ids = await cards(page).evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-loop-id')),
  );
  await page.getByRole('button', { name: loopStrings.shuffle }).click();

  // The state is now "busy", but the three loops stay, and Start still works.
  await expect(screen(page)).toHaveAttribute('data-loops-state', 'busy');
  await expect(
    page.getByRole('heading', { level: 1, name: strings.errors.routingBusy }),
  ).toBeVisible();
  await expect(cards(page)).toHaveCount(3);
  expect(
    await cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-loop-id'))),
  ).toEqual(ids);
  await expect(page.getByRole('button', { name: loopStrings.start })).toBeEnabled();
  // Quick repeats are held back until the Worker's Retry-After has passed.
  const retry = page.getByTestId('loop-retry');
  await expect(retry).toBeDisabled();
  await expect(retry).toContainText(/Try again in \d s/);
  await noAxeViolations(page);
  await shot(page, testInfo, 'loops-busy-after-shuffle');

  await page.clock.fastForward(FAKE_BUSY_RETRY_MS + 200);
  await expect(retry).toBeEnabled();
  await expect(retry).toHaveText(loopStrings.retry);
  await retry.click();
  await expect(screen(page)).toHaveAttribute('data-loops-state', 'ready');
  await waitForLoops(page);
  expect(await attr(page, 'data-selected-loop')).not.toBe(ids[0]);
});

test('a deep link with no goal goes back to Walk', async ({ page }, testInfo) => {
  phoneOnly(testInfo);
  await page.goto(LOOPS_PATH);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: strings.home.question })).toBeVisible();
});

// -- every state of useLoops ---------------------------------------------------------

interface StateCase {
  state: ForcedState;
  heading: string | RegExp;
  buttons: string[];
  cards: number;
  /** What "Try again" does: shuffle to the loops (`none`), or recover to them (the error states). */
  recovers?: boolean;
}
const CASES: StateCase[] = [
  {
    state: 'loading',
    heading: strings.loops.loading,
    buttons: [],
    cards: 0,
  },
  {
    state: 'ready',
    heading: strings.loops.ready,
    buttons: [loopStrings.shuffle, loopStrings.start],
    cards: 3,
  },
  {
    state: 'partial',
    heading: strings.loops.onlyTwo,
    buttons: [loopStrings.shuffle, loopStrings.start],
    cards: 2,
  },
  {
    state: 'partial-one',
    heading: strings.loops.weakHidden,
    buttons: [loopStrings.shuffle, loopStrings.start],
    cards: 1,
  },
  {
    state: 'none',
    heading: strings.loops.noneGood,
    buttons: [loopStrings.retry, loopStrings.changeTime],
    cards: 0,
    recovers: true,
  },
  {
    state: 'offline',
    heading: strings.errors.noSignal,
    buttons: [loopStrings.changeTime, loopStrings.retry],
    cards: 0,
    recovers: true,
  },
  {
    state: 'busy',
    heading: strings.errors.routingBusy,
    buttons: [loopStrings.changeTime, loopStrings.retry],
    cards: 0,
    recovers: true,
  },
  {
    state: 'error',
    heading: strings.loops.error,
    buttons: [loopStrings.changeTime, loopStrings.retry],
    cards: 0,
    recovers: true,
  },
];

test.describe('every state', () => {
  // The fake has a case for every state of the real hook; if one is added, so is a test.
  test('the cases cover every forced state', () => {
    // `shuffle-busy` starts as `ready` and has its own test (above).
    expect([...CASES.map((c) => c.state), 'shuffle-busy'].sort()).toEqual(
      [...FORCED_STATES].sort(),
    );
  });

  for (const c of CASES) {
    test(`${c.state}: copy, actions, axe${c.recovers ? ' and Try again' : ''}`, async ({
      page,
    }, testInfo) => {
      if (c.state !== 'ready') phoneOnly(testInfo);
      await tapChip(page, c.state);
      await expect(page.getByRole('heading', { level: 1, name: c.heading })).toBeVisible();
      await expect(cards(page)).toHaveCount(c.cards);
      for (const name of c.buttons) {
        await expect(page.getByRole('button', { name })).toBeVisible();
      }
      if (c.state === 'loading') {
        await expect(page.getByTestId('loop-teemo')).toHaveAttribute('data-pose', 'sniff');
        await expect(page.getByTestId('teemo')).toHaveAttribute('data-pose', 'sniff');
      }
      if (c.cards > 0) await waitForLoops(page);
      else await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
      await noAxeViolations(page);
      await shot(page, testInfo, `loops-${c.state}`);

      if (c.recovers) {
        // Offline, busy and error recover with Try again; with no good loops it shuffles to some.
        await page.getByRole('button', { name: loopStrings.retry }).click();
        await expect(screen(page)).toHaveAttribute('data-loops-state', 'ready');
        await expect(cards(page)).toHaveCount(3);
      }
      if (c.state === 'none') {
        // Change time (Back) goes back to Walk.
        await page.getByRole('button', { name: strings.nav.back }).click();
        await expect(
          page.getByRole('heading', { level: 1, name: strings.home.question }),
        ).toBeVisible();
      }
    });
  }
});

// -- the sheet -----------------------------------------------------------------------

test('dots and arrow keys choose a card; on a phone the loops are on a bottom sheet you can resize; wide, a panel beside the map', async ({
  page,
}, testInfo) => {
  await tapChip(page);
  await waitForLoops(page);

  // Dots, arrow keys and the buttons choose a card without a gesture (on any width).
  await page.getByRole('button', { name: loopStrings.showLoop(3, 3) }).click();
  await expect(screen(page)).toHaveAttribute('data-selected-index', '2');
  await expect(page.getByRole('button', { name: loopStrings.showLoop(3, 3) })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.getByTestId('loop-carousel').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(screen(page)).toHaveAttribute('data-selected-index', '1');
  await page.keyboard.press('Home');
  await expect(screen(page)).toHaveAttribute('data-selected-index', '0');
  // Only the chosen loop is drawn, whichever way it was chosen.
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await waitForLoops(page);

  const sheet = page.getByTestId('sheet');
  if (isDesktop(testInfo)) {
    await expect(sheet).toHaveAttribute('data-sheet-mode', 'panel');
    await expect(page.getByTestId('sheet-handle')).toHaveCount(0);
    expect((await sheet.boundingBox())?.width).toBe(420);
    // The map's own credit line is visible beside the panel.
    await expect(page.getByTestId('map-credits')).toBeVisible();
    await shot(page, testInfo, 'loops-panel');
    return;
  }
  await expect(sheet).toHaveAttribute('data-sheet-mode', 'sheet');
  await expect(sheet).toHaveAttribute('data-snap', 'half');
  // The sheet covers the map's own credit line, so the credits are a compact "i" at the top right
  // (C3), clear of Back: closed to start with, and opening the same credit line.
  const credits = page.getByTestId('sheet-credits');
  await expect(page.getByTestId('map-credits')).toBeHidden();
  await expect(page.getByTestId('credits-panel')).toHaveCount(0);
  const creditsButton = page.getByRole('button', { name: 'Map credits' });
  await creditsButton.click();
  await expect(page.getByTestId('credits-panel')).toContainText(
    '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles',
  );
  await creditsButton.click();
  await expect(page.getByTestId('credits-panel')).toHaveCount(0);
  const edge = await credits.boundingBox();
  const top = (await sheet.boundingBox())?.y ?? 0;
  expect(edge && edge.y + edge.height).toBeLessThanOrEqual(top);
  const handle = page.getByTestId('sheet-handle');
  const heightAt = async () => (await sheet.boundingBox())?.height ?? 0;
  await expect(sheet).toHaveAttribute('data-settled', 'true');
  const half = await heightAt();

  // Keyboard: Down peeks (the cards are hidden, Start stays), Up and Up again go back and to full.
  await handle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(sheet).toHaveAttribute('data-snap', 'peek');
  await expect(sheet).toHaveAttribute('data-settled', 'true');
  // `data-snap` changes in one render and `data-settled` is reset by an effect after it, so the
  // attributes can read "peek" and "settled" while the height is still the old one: poll the height.
  await expect.poll(heightAt).toBeLessThan(half);
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByRole('button', { name: loopStrings.start })).toBeVisible();
  await shot(page, testInfo, 'loops-sheet-peek');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(sheet).toHaveAttribute('data-snap', 'full');
  await expect(sheet).toHaveAttribute('data-settled', 'true');
  await expect.poll(heightAt).toBeGreaterThan(half);
  await expect(page.getByRole('region', { name: loopStrings.detailsTitle })).toBeVisible();
  await shot(page, testInfo, 'loops-sheet-full');

  // Dragging the handle down follows the finger and snaps to the nearest height.
  const box = await handle.boundingBox();
  if (!box) throw new Error('No handle');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 120, { steps: 8 });
  await page.mouse.move(x, y + 240, { steps: 8 });
  await page.mouse.up();
  await expect(sheet).toHaveAttribute('data-snap', /half|peek/);
  await expect(sheet).toHaveAttribute('data-settled', 'true');
  await noAxeViolations(page);
});
