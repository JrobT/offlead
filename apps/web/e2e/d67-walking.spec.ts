// Decision 67, walking: a loop starts at its point nearest the walker, which can be a few hundred
// metres from where they stand.
//
// 1. The loops map shows the walker (the position dot) and, when the selected loop starts more
//    than 150 m away, a faint dashed line to its start; the map frames both.
// 2. Walking out to such a loop, round it and back home says nothing about being off route, and
//    the walk still ends itself at home.
// 3. A free walk (a resumed draft with no loop) has a quiet "Way home" button, which shows the
//    walker's own way back.
//
// London fixtures only (Clapham Common), never anyone's real location. The basemap is the fixture
// tiles (map-support.ts); fixes come from geo-support.ts on Playwright's fake clock. Evidence
// (EVIDENCE_TASK=D67-walking) is taken at 375 px, in light and dark, and at 130% and 200% text.
import AxeBuilder from '@axe-core/playwright';
import { encodePolyline, type Line, type Position } from '@offlead/core';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syntheticWalk } from '../../../packages/core/src/syntheticWalk';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { loopStrings } from '../src/features/loops/loopStrings';
import { offRouteStrings } from '../src/features/walking/offRouteStrings';
import { WALKING_PATH } from '../src/features/walking/paths';
import { walkingStrings } from '../src/features/walking/walkingStrings';
import { fixtureDraft } from '../src/features/summary/fixtures';
import { strings } from '../src/strings';
import { installFakeGeolocation, type Fix } from './geo-support';
import { stubBasemap } from './map-support';

const PHONE = { width: 375, height: 812 };
const T0 = Date.UTC(2026, 9, 29, 9, 0, 0);

// -- helpers -----------------------------------------------------------------------

/**
 * A viewport screenshot (a full-page one would clear the WebGL canvas), saved as evidence. Only in an
 * evidence run (EVIDENCE_TASK): the pictures are kept in docs/evidence/D67-walking/, and taking them
 * on every CI run cost seconds of software rendering for nothing.
 */
async function shot(page: Page, testInfo: TestInfo, name: string, clocked = false) {
  if (!process.env.EVIDENCE_TASK) return;
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  // Two frames, so the last paint has landed. On the fake clock frames come from the clock.
  if (clocked) await page.clock.runFor(100);
  else {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  }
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

/**
 * Lets the map fetch its tiles (real time) and draw them (the page's fake clock) before an evidence
 * screenshot. Only for pictures: nothing is asserted on the wait.
 */
async function settleMap(page: Page) {
  if (!process.env.EVIDENCE_TASK) return;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(150);
    await page.clock.runFor(250);
  }
}

const scale = (page: Page, percent: number) =>
  page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });

/** Nothing is cut off: the element is inside the viewport, and its text fits its box. */
async function expectWhole(page: Page, testId: string) {
  const el = page.getByTestId(testId);
  await expect(el).toBeInViewport({ ratio: 1 });
  const fits = await el.evaluate(
    (node) =>
      node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1,
  );
  expect(fits, `${testId} clips its text`).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Metres east and north of `origin`, as [lng, lat]. */
function offset(origin: Position, east: number, north: number): Position {
  const kx = 111_320 * Math.cos((origin[1] * Math.PI) / 180);
  return [origin[0] + east / kx, origin[1] + north / 110_540];
}

// -- 1. the loops map --------------------------------------------------------------

// The middle of Clapham Common. The Worker's POST /loops is stubbed with one 360 m square routed
// from its own corner, as a loop planned round its grid square's centre would be: its nearest
// point to the walker is the middle of its east side, 220 m west.
const COMMON = { latitude: 51.4588, longitude: -0.1475 };
const here: Position = [COMMON.longitude, COMMON.latitude];
const SQUARE = [-580, -180] as const;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

async function stubLoops(page: Page) {
  const [x, y] = SQUARE;
  const coordinates = [
    offset(here, x, y),
    offset(here, x + 360, y),
    offset(here, x + 360, y + 360),
    offset(here, x, y + 360),
    offset(here, x, y),
  ];
  await page.route(
    (url) => url.pathname === '/loops',
    (route) =>
      route.request().method() === 'OPTIONS'
        ? route.fulfill({ status: 204, headers: CORS })
        : route.fulfill({
            headers: CORS,
            json: {
              candidates: [{ seed: 0, distanceMeters: 1440, durationSeconds: 1200, coordinates }],
              cached: false,
            },
          }),
  );
  await page.route('**/park-scores**', (route) => route.fulfill({ json: { scores: [] } }));
}

const loopsScreen = (page: Page) => page.getByTestId('loop-options');
const walkMap = (page: Page) => page.getByTestId('walk-map');

async function loopsSettled(page: Page) {
  await expect(walkMap(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(walkMap(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-moving', 'false');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
}

async function openLoops(page: Page, percent = 100) {
  await page.goto('/');
  if (percent !== 100) await scale(page, percent);
  await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await expect(loopsScreen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await loopsSettled(page);
}

test.describe('the loops map', () => {
  test.use({ geolocation: COMMON, permissions: ['geolocation'] });

  test.beforeEach(async ({ page }) => {
    await stubBasemap(page);
    await stubLoops(page);
    await page.setViewportSize(PHONE);
  });

  test('shows the walker, and a dashed line to a loop that starts 220 m away', async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    await openLoops(page);
    await expect(page.getByTestId('loop-starts-away')).toHaveText(loopStrings.startsAway('220 m'));
    await expect(loopsScreen(page)).toHaveAttribute('data-connector', 'true');
    // The walker is in the frame, above the sheet: the box framed reaches east to them.
    const box = (await loopsScreen(page).getAttribute('data-route-box'))!.split(',').map(Number);
    const sheetTop = (await page.getByTestId('sheet').boundingBox())!.y;
    expect(box[2]!).toBeLessThanOrEqual(PHONE.width);
    expect(box[3]!).toBeLessThanOrEqual(sheetTop);
    await shot(page, testInfo, 'loops-walker-light');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(walkMap(page)).toHaveAttribute('data-theme-resolved', 'dark');
    await loopsSettled(page);
    await shot(page, testInfo, 'loops-walker-dark');
    expect(errors).toEqual([]);
  });

  for (const percent of [130, 200]) {
    test(`at ${percent}% text the "Starts 220 m away" line is whole`, async ({
      page,
    }, testInfo) => {
      await openLoops(page, percent);
      const line = page.getByTestId('loop-starts-away');
      // At 200% the sheet's body scrolls (as it does for the badges, C1-C4): the line is
      // reachable, and once there it is whole, inside the body and above the buttons.
      await line.scrollIntoViewIfNeeded();
      await expect(async () => {
        const box = (await line.boundingBox())!;
        const body = (await page.getByTestId('sheet').locator('.overflow-y-auto').boundingBox())!;
        const start = (await page.getByRole('button', { name: loopStrings.start }).boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(body.y - 1);
        expect(box.y + box.height).toBeLessThanOrEqual(Math.min(start.y, body.y + body.height) + 1);
      }).toPass();
      await expectWhole(page, 'loop-starts-away');
      await shot(page, testInfo, `loops-walker-${percent}pct`);
    });
  }
});

// -- 2. out to a loop that starts 250 m away, round it, and home ---------------------

// A 250 x 150 m loop on Clapham Common (800 m, small to keep CI quick), starting at its
// south-west corner, and the walk's start 200 m south of that corner.
const corner: Position = [LONDON_START.lng, LONDON_START.lat];
const loopLine: Line = [
  corner,
  offset(corner, 250, 0),
  offset(corner, 250, 150),
  offset(corner, 0, 150),
  corner,
];
const homePos = offset(corner, 0, -200);
const fixtureLoop = makeLoops({
  goal: { kind: 'time', minutes: 20 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;
const awayLoop = {
  ...fixtureLoop,
  id: 'd67-away',
  geometry: encodePolyline(loopLine),
  distanceM: 800,
  start: { lat: homePos[1], lng: homePos[0] },
};
/** One fix every 10 s at 1.9 m/s: out 200 m, round 800 m, back 200 m, with a little GPS noise. */
const FIX_EVERY = 10;
const outAndBack = syntheticWalk([homePos, ...loopLine, homePos], {
  startT: T0 + 5_000,
  speedMps: 1.9,
  seed: 3,
  spikeEverySec: 0,
  jumpEverySec: 0,
}).fixes.filter((_, i) => i % FIX_EVERY === 0);

const walking = (page: Page) => page.getByTestId('walking-screen');

async function openWalking(page: Page, loop: object, first: Fix) {
  await page.goto('/');
  await page.evaluate(
    ({ l, f, p }) => {
      window.__geo.set(f);
      const state = { usr: { loopId: (l as { id: string }).id, loop: l }, key: 'e2e-d67', idx: 1 };
      history.pushState(state, '', p);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { l: loop, f: first, p: WALKING_PATH },
  );
  await expect(walking(page)).toHaveAttribute('data-status', 'recording');
}

/**
 * Moves the page's clock on in 20 s jumps until `done` (or `seconds` have passed). A jump
 * (`fastForward`) fires each due timer once and hands the page the fixes that came due; `runFor`
 * would fire every timer and frame on the way, at about 30 ms of CPU per simulated second with a
 * walk on the map (see j2-walking.spec.ts).
 */
async function runUntil(page: Page, seconds: number, done: () => Promise<boolean>) {
  for (let s = 0; s < seconds; s += 20) {
    if (await done()) return;
    await page.clock.fastForward(20_000);
  }
}

test.describe('walking', () => {
  test.beforeEach(async ({ page }) => {
    await stubBasemap(page);
    await installFakeGeolocation(page);
    await page.clock.install({ time: T0 });
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });

  // Kept small for CI (no screenshots: the evidence is in docs/evidence/D67-walking/); the
  // recorder itself is covered by the unit test on the same synthetic walk.
  test('out to a loop 200 m away, round it and back home: no "Back this way", and it ends at home', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openWalking(page, awayLoop, { ...outAndBack[0]!, t: T0 });
    await page.evaluate(({ list }) => window.__geo.play(list), { list: outAndBack });
    const nudge = page.getByTestId('off-route-nudge');
    const warnings: string[] = [];
    const watch = async (where: string) => {
      if (await nudge.count()) warnings.push(where);
    };

    // Half way out: still finding the loop, nothing said.
    await page.clock.fastForward(70_000);
    await expect(walking(page)).toHaveAttribute('data-progress-phase', 'locating');
    await expect(page.getByTestId('walk-progress-text')).toHaveText(walkingStrings.progressUnknown);
    await watch('out');

    // Round the loop, and on towards home until the loop is done.
    await runUntil(page, 900, async () => {
      await watch('round');
      return (await walking(page).getAttribute('data-homeward')) === 'true';
    });
    await expect(walking(page)).toHaveAttribute('data-homeward', 'true');
    // Half way home: well off the loop (the detector says so), and nothing on screen says so.
    for (let s = 0; s < 70; s += 20) {
      await page.clock.fastForward(20_000);
      await watch('back');
    }
    await expect(walking(page)).toHaveAttribute('data-homeward', 'true');
    await expect(nudge).toHaveCount(0);

    // Home: the walk ends itself.
    await runUntil(page, 300, async () => {
      if (/\/walk\/summary\//.test(page.url())) return true;
      await watch('home');
      return false;
    });
    await expect(page).toHaveURL(/\/walk\/summary\/[^/]+$/);
    expect(warnings).toEqual([]);
  });

  // A free walk is a draft with no loop (it is resumed from the recovery prompt). Its track goes
  // half way round a 900 x 600 m loop on Clapham Common, so it ends about 1 km from its start.
  const draft = fixtureDraft('d67-free', {
    loopId: null,
    fraction: 0.5,
    startT: T0 - 3 * 3_600_000,
  });
  const lastFix = draft.track.at(-1)!;

  async function seedDraft(page: Page) {
    await page.goto('/');
    await page.evaluate(async (walk) => {
      for (let i = 0; i < 100; i++) {
        if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('walks', 'readwrite');
          // Schema v2 stores a draft's `recording` as 1, so its index finds it (decision 58).
          tx.objectStore('walks').put({ ...walk, recording: 1 });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    }, draft);
  }

  /** Resumes the free walk, with the phone where the draft's track ended. */
  async function resumeFreeWalk(page: Page, percent = 100) {
    await seedDraft(page);
    await page.goto(WALKING_PATH);
    // The phone knows where it is (the fake starts empty on every load).
    await page.evaluate((f) => window.__geo.set({ ...f, t: Date.now() }), {
      lat: lastFix.lat,
      lng: lastFix.lng,
      accuracy: 5,
    });
    if (percent !== 100) await scale(page, percent);
    await page.getByRole('button', { name: walkingStrings.recovery.resume }).click();
    await expect(walking(page)).toHaveAttribute('data-status', 'recording');
    await expect(walking(page)).toHaveAttribute('data-progress-phase', '');
    // Hold the clock, then a fresh fix where the track ended (so GPS isn't "weak").
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1_000);
    await page.evaluate((f) => window.__geo.emit({ ...f, t: Date.now() }), {
      lat: lastFix.lat,
      lng: lastFix.lng,
      accuracy: 5,
    });
    await expect(page.getByTestId('gps-weak')).toHaveCount(0);
  }

  const freeButton = (page: Page) => page.getByTestId('free-way-home');

  test('a free walk offers "Way home", which shows the way back the walker came', async ({
    page,
  }, testInfo) => {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await resumeFreeWalk(page);
    await expect(freeButton(page)).toHaveText(offRouteStrings.freeAction);
    // Under Pause and End walk, in the panel.
    const end = (await page.getByRole('button', { name: walkingStrings.end }).boundingBox())!;
    const button = (await freeButton(page).boundingBox())!;
    expect(button.y).toBeGreaterThanOrEqual(end.y + end.height);
    await settleMap(page);
    await shot(page, testInfo, 'free-walk-way-home-button-light', true);

    const before = requests.length;
    await freeButton(page).click();
    await expect(walking(page)).toHaveAttribute('data-way-home', 'true');
    const card = page.getByTestId('way-home-card');
    await expect(card).toContainText(offRouteStrings.activeTrack);
    await expect(card).toContainText(/to the start, about \d+ min/);
    await expect(freeButton(page)).toHaveText(offRouteStrings.freeHide);
    await expect(freeButton(page)).toBeFocused();
    expect(requests.slice(before).filter((u) => /route-home|:8787\//.test(u))).toEqual([]);

    if (process.env.EVIDENCE_TASK) {
      for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
      await settleMap(page);
      await shot(page, testInfo, 'free-walk-way-home-light', true);
    }
    // Dark theme: axe (the pictures of both themes are in docs/evidence/D67-walking/).
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(walkMap(page)).toHaveAttribute('data-theme-resolved', 'dark');
    await settleMap(page);
    await shot(page, testInfo, 'free-walk-way-home-dark', true);
    // Motion's fades run on the real clock, the page's is held: skip them to their end.
    await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    // axe waits on timers: let the clock run again.
    await page.clock.resume();
    await page.evaluate(() => document.fonts.ready);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);

    // The same button hides it again.
    await freeButton(page).click();
    await expect(walking(page)).toHaveAttribute('data-way-home', 'false');
    await expect(freeButton(page)).toHaveText(offRouteStrings.freeAction);
  });

  for (const percent of [130, 200]) {
    test(`a free walk's way home at ${percent}% text: whole, and Pause and End walk stay reachable`, async ({
      page,
    }, testInfo) => {
      await resumeFreeWalk(page, percent);
      await freeButton(page).click();
      await expect(page.getByTestId('way-home-card')).toBeVisible();
      await expectWhole(page, 'free-way-home');
      for (const name of [walkingStrings.pause, walkingStrings.end]) {
        const target = page.getByRole('button', { name });
        await expect(target).toBeInViewport({ ratio: 1 });
        const hit = await target.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return top !== null && el.contains(top);
        });
        expect(hit, `${name} is covered`).toBe(true);
      }
      // The card sits over the map, never over the panel.
      const notices = (await page.getByTestId('walk-notices').boundingBox())!;
      const title = (await page.getByTestId('walk-title').boundingBox())!;
      expect(notices.y + notices.height).toBeLessThanOrEqual(title.y + 1);
      await settleMap(page);
      await shot(page, testInfo, `free-walk-way-home-${percent}pct`, true);
    });
  }
});
