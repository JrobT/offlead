// The Google Play phone screenshots (docs/play-release.md, section 12), made from the real app
// on London fixture data: the fake loops hook, a mocked location stream, and the J3/J4 walks.
// Skipped unless PLAY_SHOTS=1, so the normal e2e run never writes them:
//
//   MAP_LIVE=1 PLAY_SHOTS=1 PORT=5179 pnpm --filter @offlead/web exec playwright test play-screenshots \
//     --project=mobile-light
//
// MAP_LIVE=1 is needed: the stubbed fixture tiles are z14 only, so the zoomed-out loops map
// would be blank. It fetches real OpenFreeMap tiles, so run it online.
//
// Each app screenshot is 1080 x 1920 (a 360 x 640 CSS viewport at 3x). A caption band of
// 1080 x 240 goes above it, so the file is 1080 x 2160: 9:18, the tallest Play accepts
// (the long side may be at most twice the short side). PLAY_SHOTS_CAPTIONS=0 skips the band
// and writes the bare app screenshot instead.
import { decodePolyline, type Line } from '@offlead/core';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { syntheticWalk } from '../../../packages/core/src/syntheticWalk';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { shareStrings } from '../src/features/share/shareStrings';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { summaryPath, WALKING_PATH } from '../src/features/walking/paths';
import { strings } from '../src/strings';
import { installFakeGeolocation, type Fix } from './geo-support';
import { stubBasemap } from './map-support';

const outDir = path.resolve(import.meta.dirname, '../../../docs/play-assets/screenshots');
const fontDir = path.resolve(import.meta.dirname, '../node_modules/@fontsource-variable');
const captions = process.env.PLAY_SHOTS_CAPTIONS !== '0';

const CAPTION_H = 240;
const APP = { width: 360, height: 640 };
const T0 = Date.UTC(2026, 9, 28, 9, 0, 0);

test.skip(process.env.PLAY_SHOTS !== '1', 'Set PLAY_SHOTS=1 to regenerate the Play screenshots.');

// Clapham Common, London: never a personal location.
test.use({
  viewport: APP,
  deviceScaleFactor: 3,
  geolocation: { latitude: LONDON_START.lat, longitude: LONDON_START.lng },
  permissions: ['geolocation'],
});

// -- captions ------------------------------------------------------------------------

const font = async (family: string, file: string) =>
  (await readFile(path.join(fontDir, family, 'files', file))).toString('base64');

/** Puts the caption above the app screenshot, in the brand fonts and the theme's colours. */
async function compose(browser: Browser, png: Buffer, caption: string, dark: boolean) {
  const page = await browser.newPage({
    viewport: { width: 1080, height: 2160 },
    deviceScaleFactor: 1,
  });
  const nunito = await font('nunito', 'nunito-latin-wght-normal.woff2');
  const bg = dark ? '#0C1410' : '#FFFFFF';
  const ink = dark ? '#EAF1EC' : '#14532D';
  await page.setContent(`<style>
    @font-face { font-family: Nunito; font-weight: 200 1000; src: url(data:font/woff2;base64,${nunito}) format('woff2'); }
    * { margin: 0; box-sizing: border-box; }
    body { width: 1080px; height: 2160px; background: ${bg}; }
    .band { height: ${CAPTION_H}px; display: flex; align-items: center; justify-content: center;
      padding: 0 72px; text-align: center; font: 900 68px/1.12 Nunito, ui-rounded, system-ui, sans-serif;
      color: ${ink}; letter-spacing: -0.01em; text-wrap: balance; }
    img { display: block; width: 1080px; height: 1920px; }
  </style>
  <div class="band">${caption}</div>
  <img src="data:image/png;base64,${png.toString('base64')}">`);
  await page.evaluate(() => document.fonts.ready);
  const out = await page.screenshot({ type: 'png' });
  await page.close();
  return out;
}

let browserRef: Browser;
async function save(page: Page, name: string, caption: string, dark = false) {
  // Two frames, so the last paint (the map, a count-up) has landed.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const app = await page.screenshot({ type: 'png' });
  const png = captions ? await compose(browserRef, app, caption, dark) : app;
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, `${name}.png`), png);
}

// -- seeding -------------------------------------------------------------------------

const DAY = 86_400_000;

/** London walks for the history and the stats; the newest started this morning. */
function walkHistory() {
  const now = Date.now();
  const spec: [string, number, number, boolean][] = [
    ['shot-1', 41, 0, true],
    ['shot-2', 28, 1, true],
    ['shot-3', 52, 3, true],
    ['shot-4', 35, 4, true],
    ['shot-5', 22, 6, false],
    ['shot-6', 47, 9, true],
    ['shot-7', 33, 12, true],
  ];
  const day0 = new Date(now).setHours(0, 0, 0, 0);
  return spec.map(([id, minutes, daysAgo, onLoop], i) => {
    // The synthetic walker always walks the same loop: vary the totals so the list reads as
    // different walks (about 4 km/h, plus a little).
    const distanceM = Math.round(minutes * 68 + (i % 3) * 120);
    return {
      ...fixtureFinished(id, {
        durationSec: minutes * 60,
        startT: day0 - daysAgo * DAY + (7 + (i % 4) * 3) * 3_600_000,
        ...(onLoop ? {} : { loopId: null }),
      }),
      distanceM,
      stepsEst: Math.round(distanceM * 1.35),
    };
  });
}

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
          const tx = h.transaction(['walks', 'loops', 'favourites', 'parksSeen'], 'readwrite');
          for (const s of ['walks', 'favourites', 'parksSeen']) tx.objectStore(s).clear();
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

// -- the loops screen ----------------------------------------------------------------

const loopsScreen = (page: Page) => page.getByTestId('loop-options');
const map = (page: Page) => page.getByTestId('walk-map');

async function openLoops(page: Page) {
  await page.goto('/?state=ready');
  await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await expect(loopsScreen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await expect(page.getByTestId('loop-card').first()).toBeVisible();
  await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-moving', 'false');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
}

// -- the walk ------------------------------------------------------------------------

const loop = makeLoops({
  goal: { kind: 'time', minutes: 20 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;
const line: Line = decodePolyline(loop.geometry);
const walk = syntheticWalk(line, { startT: T0 + 5_000, speedMps: 1.9, seed: 7 });
const START_FIX: Fix = { ...walk.fixes[0]!, t: T0, accuracy: 5 };
const fixes = walk.fixes.filter((_, i) => i % 6 === 0);

// -- the shots -----------------------------------------------------------------------

test.describe.configure({ mode: 'serial' });
test.beforeEach(async ({ page, browser }) => {
  browserRef = browser;
  await stubBasemap(page);
});

test('1 home: choosing a goal', async ({ page }) => {
  await seed(page, []);
  await page.goto('/?state=ready');
  await expect(
    page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await save(page, '01-choose-a-goal', 'Tell Teemo how long you have');
});

test('2 loops: three loops on the map', async ({ page }) => {
  await openLoops(page);
  await save(page, '02-three-loops', 'Three loops, to the minute');
});

test('3 loop detail: a second card, off-lead estimate', async ({ page }) => {
  await openLoops(page);
  const box = await page.getByTestId('loop-carousel').boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.wheel(box!.width * 0.75, 0);
  await expect(loopsScreen(page)).toHaveAttribute('data-selected-index', '1');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
  await save(page, '03-loop-detail', 'Green, and clearly an estimate');
});

test('4 walking: the route filling in', async ({ page }) => {
  test.setTimeout(180_000);
  await installFakeGeolocation(page);
  await page.clock.install({ time: T0 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(
    ({ loop: l, first, route }) => {
      window.__geo.set(first);
      const state = { usr: { loopId: l.id, loop: l }, key: 'shots', idx: 1 };
      history.pushState(state, '', route);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { loop, first: START_FIX, route: WALKING_PATH },
  );
  const screen = page.getByTestId('walking-screen');
  await expect(screen).toHaveAttribute('data-status', 'recording');
  await page.evaluate(
    ({ list, t0 }) => {
      const shift = Date.now() - t0;
      window.__geo.play(list.map((f) => ({ ...f, t: f.t + shift })));
    },
    { list: fixes, t0: T0 },
  );
  for (let s = 0; s < 9 * 60; s += 30) await page.clock.runFor(30_000);
  await expect
    .poll(async () => Number(await screen.getAttribute('data-progress')))
    .toBeGreaterThan(0.4);
  await expect(screen).toHaveAttribute('data-map-idle', 'true');
  // The web build's "keep this screen on" notice doesn't exist in the Android app.
  const notice = page.getByTestId('screen-on-notice');
  if (await notice.isVisible()) await notice.getByRole('button').click();
  await page.clock.runFor(1_000);
  await save(page, '04-walking', 'Pocket the phone. It keeps recording');
});

test('5 summary: Walk done, Teemo celebrating', async ({ page }) => {
  await seed(page, [fixtureFinished('shot-summary', { durationSec: 41 * 60 })]);
  await page.goto(summaryPath('shot-summary'));
  await expect(page.getByRole('slider', { name: shareStrings.composer.preview })).toHaveAttribute(
    'data-drawing',
    'false',
    { timeout: 15_000 },
  );
  await page.waitForTimeout(1500); // the confetti lands
  await save(page, '05-walk-done', 'A walk done. Teemo approves');
});

test('6 walks history', async ({ page }) => {
  await seed(page, walkHistory());
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row').first()).toBeVisible();
  await save(page, '06-walks', 'Every walk, kept on your phone');
});

test('7 stats', async ({ page }) => {
  await seed(page, walkHistory());
  await page.goto('/stats');
  await page.getByText('Month', { exact: true }).click();
  await expect(page.getByTestId('all-walks-map')).toBeVisible();
  await expect(page.getByTestId('stat-steps')).toHaveText(/^\d[\d,]*$/);
  await page.waitForTimeout(1500);
  await save(page, '07-stats', 'Steps, distance and new parks');
});

test('8 share card (dark)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await seed(page, [fixtureFinished('shot-share', { durationSec: 41 * 60 })]);
  await page.goto(summaryPath('shot-share'));
  const composer = page.getByRole('region', { name: shareStrings.composer.label, exact: true });
  await expect(
    composer.getByRole('slider', { name: shareStrings.composer.preview }),
  ).toHaveAttribute('data-drawing', 'false');
  await composer.getByTestId('share-preview').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="share-preview"]')!;
    el.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -16);
  });
  await save(page, '08-share-card', 'Share the walk. Not where you live', true);
});
