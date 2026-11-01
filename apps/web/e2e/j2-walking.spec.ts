// J2, the walking screen (T12): a recorded walk on a mocked location stream and
// Playwright's fake clock (docs/evidence/CI-E2E: never wall-clock waits), in both
// themes, with axe on every state.
//
// The fixes come from core's synthetic walk (GPS spikes, excursions, a London loop),
// delivered to the page by `geo-support.ts` when the page's own clock reaches their
// times. The heavy tests ask for reduced motion, so following the walker jumps instead
// of easing for 900 ms of every second: on the 2-vCPU CI runner the software-rendered
// map can't draw hundreds of animation frames per simulated minute.
import AxeBuilder from '@axe-core/playwright';
import { decodePolyline, lineLengthMeters, type Line } from '@offlead/core';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syntheticWalk } from '../../../packages/core/src/syntheticWalk';
import { LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { WALKING_PATH } from '../src/features/walking/paths';
import { walkingStrings } from '../src/features/walking/walkingStrings';
import { installFakeGeolocation, type Fix } from './geo-support';
import { stubBasemap } from './map-support';
import { settled } from './motion-support';

/** Where the page's fake clock starts. */
const T0 = Date.UTC(2026, 9, 28, 9, 0, 0);

// A 10-minute loop from the fixtures: London (Clapham), never anyone's real route. Short on
// purpose: every second walked is a frame drawn by a software-rendered map on CI's 2 vCPUs.
const loop = makeLoops({
  goal: { kind: 'time', minutes: 10 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;
const line: Line = decodePolyline(loop.geometry);
const LOOP_M = lineLengthMeters(line);
/** The walker sets off 5 s after the page loads and walks the whole loop at 1.9 m/s (6.8 km/h). */
const walk = syntheticWalk(line, { startT: T0 + 5_000, speedMps: 1.9, seed: 7 });
const START_FIX: Fix = { ...walk.fixes[0]!, t: T0, accuracy: 5 };
/**
 * The replayed stream: one fix every 10 s. Each fix redraws the map, and the
 * 2-vCPU CI runner draws it in software, so a 1 Hz walk is hundreds of slow
 * frames (even every 6 s was too slow there). The recorder's accuracy at 1 Hz
 * is covered by its unit tests.
 */
const FIX_EVERY_S = 10;
const fixes = walk.fixes.filter((_, i) => i % FIX_EVERY_S === 0);
/** How long the whole loop takes at the walker's pace, in seconds. */
const LOOP_S = Math.round(LOOP_M / 1.9);

test.use({ viewport: { width: 375, height: 740 } });

const isReduced = (testInfo: TestInfo) => testInfo.project.name === 'mobile-reduced-motion';
const isDesktop = (testInfo: TestInfo) => testInfo.project.name === 'desktop-light';
/**
 * The long replays (minutes of walking through a live map) run in one project:
 * they test the recorder, not the theme. The short state tests cover dark,
 * desktop and reduced motion, with axe.
 */
const longReplayOnly = (testInfo: TestInfo) =>
  test.skip(testInfo.project.name !== 'mobile-light', 'Long replay: mobile-light only.');

test.beforeEach(async ({ page }, testInfo) => {
  await stubBasemap(page);
  await installFakeGeolocation(page);
  await page.clock.install({ time: T0 });
  if (isDesktop(testInfo)) await page.setViewportSize({ width: 1280, height: 800 });
});

// -- helpers -----------------------------------------------------------------------

const screen = (page: Page) => page.getByTestId('walking-screen');
const attr = (page: Page, name: string) => screen(page).getAttribute(name);
const text = (page: Page, id: string) => page.getByTestId(id).innerText();

/**
 * Opens the walking screen the way the loops screen's Start button does: a history
 * entry at WALKING_PATH whose router state is the loop. (The J1 spec covers the
 * button itself; this skips the loops map, which costs seconds of CPU per run.)
 */
async function openWalking(page: Page) {
  await page.goto('/');
  await page.evaluate(
    ({ loop: l, first, path }) => {
      window.__geo.set(first);
      const state = { usr: { loopId: l.id, loop: l }, key: 'e2e-walk', idx: 1 };
      history.pushState(state, '', path);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { loop, first: START_FIX, path: WALKING_PATH },
  );
  await expect(screen(page)).toHaveAttribute('data-status', 'recording');
}

/**
 * Stops the fake clock and restarts the no-fix timer with a fresh fix, so only
 * the test moves time. `clock.install` lets the clock run in real time, and on
 * the slow CI runner loading alone can pass the 15 s no-fix limit. Only for
 * tests that count seconds: a paused clock also pauses the map's frames.
 */
async function pauseWithFreshFix(page: Page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1_000);
  await emitNow(page, { lat: START_FIX.lat, lng: START_FIX.lng, accuracy: START_FIX.accuracy });
  await expect(page.getByTestId('gps-weak')).toHaveCount(0);
}

/** Replays the walk from now on the page's clock (the fixes' times shifted to start 5 s from now). */
async function playWalk(page: Page) {
  await page.evaluate(
    ({ list, t0 }) => {
      const shift = Date.now() - t0;
      window.__geo.play(list.map((f) => ({ ...f, t: f.t + shift })));
    },
    { list: fixes, t0: T0 },
  );
}

/**
 * Moves the page's clock on in 20 s jumps, until `done`. A jump (`fastForward`) fires each due
 * timer once, so the replay hands the page every fix that came due in it; stepping through the
 * same time with `runFor` fires every timer and frame on the way, and with a walk on the map that
 * cost 30 ms of CPU per simulated second (5 ms idle), most of the suite's time on a laptop and
 * five times that on CI. The recorder works on the fixes' own times, so a jump changes nothing it
 * can see. Tests about timers (no fix for 15 s) step with `runFor` instead.
 */
async function runUntil(page: Page, seconds: number, done?: () => Promise<boolean>) {
  for (let s = 0; s < seconds; s += 20) {
    if (done && (await done())) return;
    await page.clock.fastForward(Math.min(20, seconds - s) * 1000);
  }
}

/** One fix now, on the page's clock. */
async function emitNow(page: Page, fix: Omit<Fix, 't'>) {
  await page.evaluate((f) => window.__geo.emit({ ...f, t: Date.now() }), fix);
}

/**
 * Joins the loop with a few fixes, then from a vertex (by default the one furthest from the
 * loop's centre; `atShare` picks the one that far along the loop) walks straight outwards at
 * 1.9 m/s for `seconds`, stopping `maxM` out: off the route, then (after a minute off) the
 * way-home offer.
 */
async function walkAwayFromLoop(
  page: Page,
  seconds: number,
  { maxM = Infinity, atShare }: { maxM?: number; atShare?: number } = {},
) {
  for (const fix of walk.fixes.slice(0, 4)) {
    await page.clock.fastForward(1000);
    await emitNow(page, { lat: fix.lat, lng: fix.lng, accuracy: 5 });
  }
  const cx = line.reduce((sum, p) => sum + p[0], 0) / line.length;
  const cy = line.reduce((sum, p) => sum + p[1], 0) / line.length;
  const far =
    atShare === undefined
      ? line.reduce((best, p) =>
          Math.hypot(p[0] - cx, p[1] - cy) > Math.hypot(best[0] - cx, best[1] - cy) ? p : best,
        )
      : line[Math.round((line.length - 1) * atShare)]!;
  const mLat = 111_320;
  const mLng = 111_320 * Math.cos((far[1] * Math.PI) / 180);
  const norm = Math.hypot((far[0] - cx) * mLng, (far[1] - cy) * mLat);
  const dx = ((far[0] - cx) * mLng) / norm;
  const dy = ((far[1] - cy) * mLat) / norm;
  await page.clock.fastForward(1000);
  await emitNow(page, { lat: far[1], lng: far[0], accuracy: 5 });
  // A fix every 5 s (9.5 m apart): every fix redraws the map, and the minute off the loop that
  // earns the offer is counted in seconds, not fixes.
  for (let s = 5; s <= seconds; s += 5) {
    await page.clock.fastForward(5000);
    const out = Math.min(1.9 * s, maxM);
    await emitNow(page, {
      lat: far[1] + (dy * out) / mLat,
      lng: far[0] + (dx * out) / mLng,
      accuracy: 5,
    });
  }
}

/**
 * The walk saved in IndexedDB, straight from the database (not through the app). Since schema
 * v2 a draft's fixes are in `walkChunks` and its `recording` is stored as 1 (decision 58), so
 * this puts each track back together and reads `recording` as a boolean.
 */
async function storedWalks(page: Page) {
  return page.evaluate(
    () =>
      new Promise<
        {
          id: string;
          recording?: boolean;
          endedAt: number;
          distanceM: number;
          track: { t: number }[];
          pauses?: { from: number; to: number }[];
        }[]
      >((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(['walks', 'walkChunks']);
          const walks = tx.objectStore('walks').getAll();
          const chunks = tx.objectStore('walkChunks').getAll();
          tx.oncomplete = () => {
            open.result.close();
            type Row = { id: string; recording?: unknown; track: { t: number }[] };
            const rows = walks.result as Row[];
            const parts = chunks.result as { walkId: string; fixes: { t: number }[] }[];
            resolve(
              rows.map((row) => {
                const byT = new Map(row.track.map((p) => [p.t, p]));
                for (const c of parts)
                  if (c.walkId === row.id) for (const p of c.fixes) byT.set(p.t, p);
                const track = [...byT.values()].sort((a, b) => a.t - b.t);
                const { recording, ...rest } = row;
                return {
                  ...rest,
                  track,
                  ...(recording ? { recording: true } : {}),
                } as never;
              }),
            );
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

async function noAxeViolations(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  // The map canvas is the one thing axe can't see into; it has its own name.
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
}

/**
 * A viewport screenshot (not full page: that would clear the WebGL canvas). Only in an evidence run
 * (EVIDENCE_TASK): the pictures are kept in docs/evidence/, and taking them on every CI run cost
 * seconds of software rendering for nothing.
 */
async function shot(page: Page, testInfo: TestInfo, name: string) {
  if (!process.env.EVIDENCE_TASK) return;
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

// -- the journey ---------------------------------------------------------------------

test('records a walk round the loop, fills the line, and ends itself back at the start', async ({
  page,
}, testInfo) => {
  longReplayOnly(testInfo);
  test.setTimeout(300_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await openWalking(page);
  await expect(page.getByTestId('walk-status')).toHaveText(walkingStrings.waitingForGps);
  await expect(page.getByTestId('walk-title')).toHaveText(loop.autoName);
  await expect(page.getByTestId('screen-on-notice')).toBeVisible();
  await shot(page, testInfo, 'walking-start');

  await playWalk(page);
  // Not quite half way round.
  await runUntil(page, Math.round(LOOP_S * 0.45));
  const progress = Number(await attr(page, 'data-progress'));
  expect(progress).toBeGreaterThan(0.3);
  expect(progress).toBeLessThan(0.7);
  await expect(screen(page)).toHaveAttribute('data-progress-phase', 'tracking');
  expect(Number(await attr(page, 'data-distance-m'))).toBeGreaterThan(LOOP_M * 0.3);
  // The clock reads like a clock, and the distance carries its unit.
  expect(await text(page, 'walk-elapsed')).toMatch(/^[0-9]+:[0-9]{2}$/);
  expect(await text(page, 'walk-distance')).toMatch(/ (km|m)$/);
  await expect(page.getByTestId('walk-progress-text')).toHaveText(
    walkingStrings.progressValue(Math.round(progress * 100)),
  );
  await expect(screen(page)).toHaveAttribute('data-following', 'true');
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await shot(page, testInfo, 'walking-half-way');
  await noAxeViolations(page);

  // On round to the start: after 50% of the loop, within 30 m of it, the walk ends by itself.
  await runUntil(page, LOOP_S, async () => /\/walk\/summary\//.test(page.url()));
  await expect(page).toHaveURL(/\/walk\/summary\/[^/]+$/);
  const [saved] = await storedWalks(page);
  expect(saved!.recording).toBeUndefined();
  expect(saved!.endedAt).toBeGreaterThan(T0);
  // Raw fixes only: every fix up to the moment it ended (the last few metres to the door
  // come after the auto-end).
  expect(saved!.track.length).toBeGreaterThan(fixes.length * 0.95);
  const truth = walk.walkedM.at(-1)!;
  expect(Math.abs(saved!.distanceM - truth) / truth).toBeLessThan(0.05);
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

test('reloading mid-walk offers to resume, resuming carries on with the same walk, and "Save walk" finishes it as it is', async ({
  page,
}, testInfo) => {
  longReplayOnly(testInfo);
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWalking(page);
  await playWalk(page);
  await runUntil(page, 90);
  const walkId = await attr(page, 'data-walk-id');
  const inMemory = Number(await attr(page, 'data-fix-count'));
  const progressBefore = Number(await attr(page, 'data-progress'));
  const distanceBefore = Number(await attr(page, 'data-distance-m'));
  expect(inMemory).toBeGreaterThanOrEqual(8); // 90 s at one fix per 10 s is 9;
  expect(progressBefore).toBeGreaterThan(0.1);
  await expect.poll(async () => (await storedWalks(page))[0]?.track.length ?? 0).toBeGreaterThan(0);
  const [before] = await storedWalks(page);
  expect(before!.recording).toBe(true);
  // At most 10 s of track (about 2 fixes) is not yet in IndexedDB.
  expect(inMemory - before!.track.length).toBeLessThanOrEqual(3);

  await page.reload();
  // The phone still knows where it is (the fake starts empty on every load).
  await page.evaluate((first) => window.__geo.set(first), START_FIX);
  const prompt = page.getByTestId('recovery-prompt');
  await expect(prompt).toBeVisible();
  await expect(prompt).toHaveAttribute('data-walk-id', walkId ?? '');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(walkingStrings.recovery.title);
  await shot(page, testInfo, 'recovery-prompt');
  await noAxeViolations(page);

  await page.getByRole('button', { name: walkingStrings.recovery.resume }).click();
  await expect(screen(page)).toHaveAttribute('data-status', 'recording');
  await expect(screen(page)).toHaveAttribute('data-walk-id', walkId ?? '');
  // The saved fixes were replayed: the line, progress and distance are back where they were
  // (less the last fix or two that had not reached IndexedDB).
  expect(Number(await attr(page, 'data-fix-count'))).toBeGreaterThanOrEqual(before!.track.length);
  expect(Number(await attr(page, 'data-progress'))).toBeGreaterThan(progressBefore * 0.6);
  expect(Number(await attr(page, 'data-distance-m'))).toBeGreaterThan(distanceBefore * 0.6);
  await shot(page, testInfo, 'walking-resumed');

  // Reload again: the draft is still offered, and "Save walk" finishes it as it is.
  await page.reload();
  await page.getByRole('button', { name: walkingStrings.recovery.save }).click();
  await expect(page).toHaveURL(new RegExp(`/walk/summary/${walkId}$`));
  const [saved] = await storedWalks(page);
  expect(saved!.recording).toBeUndefined();
  expect(saved!.endedAt).toBeGreaterThan(saved!.track[0]!.t);
});

test('a draft saved before schema v2 is still offered after the upgrade, and saved whole', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-light', 'A storage upgrade: one project is enough.');
  const id = '0192c0de-0000-7000-8000-00000000d1a7';
  const track = fixes.slice(0, 20);
  // A same-origin page that doesn't open the app's database; then the database as version 1
  // left it (Dexie's version 1 is IndexedDB version 10), holding a draft with its whole track.
  await page.goto('/favicon.svg');
  await page.evaluate(
    ({ walkId, points, startedAt }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead', 10);
        open.onupgradeneeded = () => {
          const db = open.result;
          const walks = db.createObjectStore('walks', { keyPath: 'id' });
          walks.createIndex('startedAt', 'startedAt');
          walks.createIndex('loopId', 'loopId');
          db.createObjectStore('loops', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
          db.createObjectStore('favourites', { keyPath: 'loopId' }).createIndex(
            'savedAt',
            'savedAt',
          );
          db.createObjectStore('parksSeen', { keyPath: 'parkId' }).createIndex(
            'firstSeenAt',
            'firstSeenAt',
          );
          db.createObjectStore('settings', { keyPath: 'key' });
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('walks', 'readwrite');
          tx.objectStore('walks').put({
            id: walkId,
            startedAt,
            endedAt: 0,
            durationSec: 0,
            movingSec: 0,
            distanceM: 0,
            stepsEst: 0,
            goal: { kind: 'time', minutes: 20 },
            track: points,
            greenShare: 0,
            parksPassed: [],
            newParks: [],
            pauses: [],
            schemaVersion: 1,
            syncState: 'local',
            recording: true,
          });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { walkId: id, points: track, startedAt: track[0]!.t },
  );

  await page.goto(WALKING_PATH);
  const prompt = page.getByTestId('recovery-prompt');
  await expect(prompt).toBeVisible();
  await expect(prompt).toHaveAttribute('data-walk-id', id);
  await shot(page, testInfo, 'recovery-prompt-after-upgrade');
  // Upgraded: the draft is in the `recording` index and its track moved to one chunk.
  const raw = await page.evaluate(
    () =>
      new Promise<{ version: number; recording: unknown; rowFixes: number; chunks: number[] }>(
        (resolve, reject) => {
          const open = indexedDB.open('offlead');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction(['walks', 'walkChunks']);
            const walks = tx.objectStore('walks').getAll();
            const chunks = tx.objectStore('walkChunks').getAll();
            tx.oncomplete = () => {
              const [row] = walks.result as { recording: unknown; track: unknown[] }[];
              const result = {
                version: db.version,
                recording: row?.recording,
                rowFixes: row?.track.length ?? -1,
                chunks: (chunks.result as { fixes: unknown[] }[]).map((c) => c.fixes.length),
              };
              db.close();
              resolve(result);
            };
            tx.onerror = () => reject(tx.error);
          };
        },
      ),
  );
  // Dexie's version 3 (My places, T36) is IndexedDB version 30; the draft is upgraded all the way.
  expect(raw).toEqual({ version: 30, recording: 1, rowFixes: 0, chunks: [20] });

  await page.getByRole('button', { name: walkingStrings.recovery.save }).click();
  await expect(page).toHaveURL(new RegExp(`/walk/summary/${id}$`));
  const [saved] = await storedWalks(page);
  expect(saved!.recording).toBeUndefined();
  expect(saved!.track.map((p) => p.t)).toEqual(track.map((p) => p.t));
});

test('"GPS is weak here" shows after 15 s of poor accuracy and goes with a good fix, and shows after 15 s with no fixes at all', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWalking(page);
  await pauseWithFreshFix(page);
  const here = walk.fixes[0]!;
  const poor = { lat: here.lat, lng: here.lng, accuracy: 80 };
  // A poor fix every 4 s: the first at 4 s, so the 4th (16 s) has been poor for 12 s, not yet
  // "weak" (15 s), and the 5th (20 s) for 16 s.
  for (let i = 0; i < 4; i++) {
    await page.clock.runFor(4000);
    await emitNow(page, poor);
  }
  await expect(page.getByTestId('gps-weak')).toHaveCount(0);
  await page.clock.runFor(4000);
  await emitNow(page, poor);
  await expect(page.getByTestId('gps-weak')).toHaveText(walkingStrings.gpsWeak);
  await expect(screen(page)).toHaveAttribute('data-weak-gps', 'true');
  // The screenshot waits for animation frames, which a paused clock holds back.
  await page.clock.resume();
  // The banner fades in (M3): axe reads its colour, so wait until it has stopped moving.
  await settled(page.getByTestId('walk-notices'));
  await shot(page, testInfo, 'walking-gps-weak');
  await noAxeViolations(page);
  await page.clock.runFor(1000);
  await emitNow(page, { lat: here.lat, lng: here.lng, accuracy: 6 });
  await expect(page.getByTestId('gps-weak')).toHaveCount(0);

  // No fixes at all for 15 s also says the GPS is weak. (Stopped again, with a fresh fix, so
  // only this test moves time: the clock ran while the screenshot and axe waited.)
  await pauseWithFreshFix(page);
  await page.clock.runFor(14_000);
  await expect(page.getByTestId('gps-weak')).toHaveCount(0);
  await page.clock.runFor(2_000);
  await expect(page.getByTestId('gps-weak')).toBeVisible();
});

test('pause stops the clock and the distance, resume carries on; End early asks first, keeping on walking closes it, ending saves the walk', async ({
  page,
}, testInfo) => {
  longReplayOnly(testInfo);
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWalking(page);
  await playWalk(page);
  await runUntil(page, 40);
  await page.getByRole('button', { name: walkingStrings.pause }).click();
  await expect(screen(page)).toHaveAttribute('data-status', 'paused');
  await expect(page.getByTestId('walk-status')).toHaveText(walkingStrings.paused);
  // The page clock runs on in real time between steps, so the pause may land a second after the
  // last tick the screen drew: let one tick show the paused time before reading it.
  await page.clock.runFor(1100);
  const elapsed = await text(page, 'walk-elapsed');
  const distance = await attr(page, 'data-distance-m');
  const count = await attr(page, 'data-fix-count');
  await shot(page, testInfo, 'walking-paused');
  await runUntil(page, 30);
  expect(await text(page, 'walk-elapsed')).toBe(elapsed);
  expect(await attr(page, 'data-distance-m')).toBe(distance);
  expect(await attr(page, 'data-fix-count')).toBe(count);
  await page.getByRole('button', { name: walkingStrings.resume }).click();
  await expect(screen(page)).toHaveAttribute('data-status', 'recording');
  await runUntil(page, 30);
  expect(await text(page, 'walk-elapsed')).not.toBe(elapsed);
  await expect.poll(async () => (await storedWalks(page))[0]?.pauses?.length ?? 0).toBe(1);

  // End early asks first.
  await page.getByRole('button', { name: walkingStrings.end }).click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(walkingStrings.confirmEnd.title);
  await shot(page, testInfo, 'walking-confirm-end');
  // axe reads colour through opacity: check once the dialog and its scrim have finished fading in.
  await settled(page.locator('body'));
  await noAxeViolations(page);
  await dialog.getByRole('button', { name: walkingStrings.confirmEnd.keep }).click();
  await expect(dialog).toHaveCount(0);
  await expect(screen(page)).toHaveAttribute('data-status', 'recording');

  await page.getByRole('button', { name: walkingStrings.end }).click();
  await dialog.getByRole('button', { name: walkingStrings.confirmEnd.end }).click();
  await expect(page).toHaveURL(/\/walk\/summary\/[^/]+$/);
  const [saved] = await storedWalks(page);
  expect(saved!.recording).toBeUndefined();
  expect(saved!.pauses).toHaveLength(1);
  expect(saved!.track.length).toBeGreaterThan(5);
});

test('refused location explains what to do and can try again', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.evaluate(
    ({ loop: l, path }) => {
      window.__geo.deny();
      const state = { usr: { loopId: l.id, loop: l }, key: 'e2e-denied', idx: 1 };
      history.pushState(state, '', path);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { loop, path: WALKING_PATH },
  );
  const failed = page.getByTestId('walking-failed');
  await expect(failed).toHaveAttribute('data-failure', 'denied');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(walkingStrings.denied.title);
  await shot(page, testInfo, 'walking-denied');
  await noAxeViolations(page);
  expect(await storedWalks(page)).toEqual([]);
  // Allowed in the settings now: the phone knows where it is again.
  await page.evaluate((first) => {
    window.__geo.deny(false);
    window.__geo.set(first);
  }, START_FIX);
  await page.getByRole('button', { name: walkingStrings.denied.retry }).click();
  await expect(screen(page)).toHaveAttribute('data-status', 'recording');
});

test('with no walk to resume, the walking address goes back to Walk', async ({ page }) => {
  await page.goto(WALKING_PATH);
  await expect(page).toHaveURL(/\/$/);
});

test('following the walker eases the map along, and a drag stops it until "Centre on me"', async ({
  page,
}, testInfo) => {
  test.skip(isReduced(testInfo), 'Under reduced motion the map jumps; the other tests cover it.');
  await openWalking(page);
  // The map first. The follow camera and the move counter each wait for it a frame at a time
  // (useFollowCamera, useMapSignals): on CI the fixes came before the map, which then jumped once
  // as it arrived, and the counter missed that move.
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true', { timeout: 30_000 });
  // Runs the clock in small steps until the map has made more than `n` moves. As few frames as it
  // takes: every simulated second is about 55 software-rendered frames, and on a slow CI runner
  // one second took 7 to 21 s, so whole seconds ran past the 60 s timeout.
  const moves = async () => Number(await attr(page, 'data-map-moves'));
  const movedPast = (n: number) =>
    expect
      .poll(
        async () => {
          await page.clock.runFor(200);
          return moves();
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThan(n);
  // Two fixes: the first jumps to street level, the second eases along.
  const [first, second] = walk.fixes;
  const before = await moves();
  await emitNow(page, { lat: first!.lat, lng: first!.lng, accuracy: 5 });
  await movedPast(before);
  const jumped = await moves();
  await emitNow(page, { lat: second!.lat, lng: second!.lng, accuracy: 5 });
  await expect(screen(page)).toHaveAttribute('data-following', 'true');
  await movedPast(jumped);
  // The walker pans the map away: following stops and the control appears. The clock is held for
  // the drag: it runs in real time otherwise, and on CI the press and the first move were 0.9 s
  // apart (each is a round trip), past the 600 ms of a press and hold, which opened "Add a place".
  const box = (await page.getByTestId('walk-map').boundingBox())!;
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
  // Let the clock run again: the map applies the drag on its next frame, and Playwright waits for
  // the button to stop moving, which a held clock starves (lesson T36). On CI the click timed out.
  await page.clock.resume();
  await expect(screen(page)).toHaveAttribute('data-following', 'false');
  await expect(page.getByTestId('place-dialog')).toHaveCount(0);
  const recentre = page.getByRole('button', { name: walkingStrings.recentre });
  await expect(recentre).toBeVisible();
  await shot(page, testInfo, 'walking-panned');
  await recentre.click();
  await expect(screen(page)).toHaveAttribute('data-following', 'true');
  await expect(recentre).toHaveCount(0);
});

test('at 130% text the panel still fits and the buttons are reachable', async ({
  page,
}, testInfo) => {
  longReplayOnly(testInfo);
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWalking(page);
  // The A15 runs font scale 1.3 (docs/evidence/lessons.md): the root size scales every rem.
  await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
  await playWalk(page);
  await runUntil(page, 40);
  const panel = (await page.getByTestId('walk-panel').boundingBox())!;
  const viewport = page.viewportSize()!;
  // The controls are on screen and the panel leaves the map most of the screen.
  for (const name of [walkingStrings.pause, walkingStrings.end]) {
    const box = (await page.getByRole('button', { name }).boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  }
  expect(panel.height).toBeLessThan(viewport.height * 0.6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await shot(page, testInfo, 'walking-130pct');
});

// T26, B2: at 200% text the cards over the map (the screen-on notice, "Back this way", the way-home
// offer) used to spill over the panel and cover Pause, End walk and the numbers. The cards now sit
// in the map's box and scroll there; Pause and End walk stay on screen and are what a tap hits.
test('at 200% text, off route, nothing covers Pause and End walk', async ({ page }, testInfo) => {
  longReplayOnly(testInfo);
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 568 });
  await openWalking(page);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await walkAwayFromLoop(page, 100);
  await expect(page.getByRole('button', { name: 'Find a way home from here' })).toBeAttached({
    timeout: 10_000,
  });

  const viewport = page.viewportSize()!;
  for (const name of [walkingStrings.pause, walkingStrings.end]) {
    const button = page.getByRole('button', { name });
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    // What is at the middle of the button is the button (nothing is on top of it).
    const hit = await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top !== null && el.contains(top);
    });
    expect(hit).toBe(true);
  }
  // The cards end where the panel's title begins: they never reach over it.
  const notices = (await page.getByTestId('walk-notices').boundingBox())!;
  const title = (await page.getByTestId('walk-title').boundingBox())!;
  expect(notices.y + notices.height).toBeLessThanOrEqual(title.y + 1);
  // A card taller than its strip of map scrolls; its button is still reachable by keyboard, and
  // focusing it scrolls it into view.
  const offer = page.getByRole('button', { name: 'Find a way home from here' });
  await offer.focus();
  await expect(offer).toBeFocused();
  expect(
    await offer.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const box = document.querySelector('[data-testid=walk-notices]')!.getBoundingClientRect();
      // At 200% the button's text wraps to four lines and is taller than the strip: some of it
      // is in view, and none of it spills below the strip, over the panel.
      return r.bottom > box.top && r.top < box.bottom;
    }),
  ).toBe(true);
  await shot(page, testInfo, 'walking-200pct-off-route');
});

/**
 * Motion starts its fades on the page's fake clock, but the browser plays them on the real one, so
 * under `clock.install` a card can sit at opacity 0. Skips every running animation to its end
 * before a screenshot (what a walker sees a moment later).
 */
async function finishAnimations(page: Page) {
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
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
  await finishAnimations(page);
}

// Decision 67: the way home is worked out on the phone, at once and offline, by following the loop
// back the shorter way; nothing is sent. The line replaces the remaining loop on the map.
test('"Find a way home" draws the way back at once, with no request', async ({
  page,
}, testInfo) => {
  longReplayOnly(testInfo);
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await openWalking(page);
  // A third of the way round, about 100 m off the loop for a minute and a half: the offer.
  await walkAwayFromLoop(page, 90, { maxM: 100, atShare: 0.3 });
  const offer = page.getByRole('button', { name: 'Find a way home from here' });
  await expect(offer).toBeVisible({ timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.clock.runFor(1000);
  await finishAnimations(page);
  await shot(page, testInfo, 'way-home-offer-light');

  // Offline on purpose: the way home needs no network.
  const before = requests.length;
  await page.context().setOffline(true);
  await offer.click();
  await expect(page.getByRole('heading', { name: 'Heading home' })).toBeVisible();
  await expect(screen(page)).toHaveAttribute('data-way-home', 'true');
  await expect(page.getByTestId('way-home-card')).toContainText(/to the start, about \d+ min/);
  // 100 m off is a connector, not a long straight leg.
  await expect(page.getByTestId('way-home-card')).not.toContainText('straight line');
  // Nothing went to the Worker (the map may still ask the stubbed basemap for tiles).
  expect(requests.slice(before).filter((u) => /route-home|:8787\//.test(u))).toEqual([]);
  await page.context().setOffline(false);

  // The pictures of the whole way back, in both themes, are in docs/evidence (an evidence run
  // zooms out and settles the map for them); here the dark theme is checked with axe.
  if (process.env.EVIDENCE_TASK) {
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
    await settleMap(page);
    await shot(page, testInfo, 'way-home-light');
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.getByTestId('walk-map')).toHaveAttribute('data-theme-resolved', 'dark');
  await settleMap(page);
  await finishAnimations(page);
  await shot(page, testInfo, 'way-home-dark');
  await noAxeViolations(page);

  // "Back to the loop" puts the loop back.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Back to the loop' }).click();
  await expect(screen(page)).toHaveAttribute('data-way-home', 'false');
});
