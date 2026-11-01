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
// Each app screenshot is 1080 x 1920 (a 360 x 640 CSS viewport at 3x). Every run writes the
// bare screen, as WebP, to the site's `apps/web/brand/assets/<theme>/` (W7): run it once with
// PLAY_SHOTS_THEME=light and once with PLAY_SHOTS_THEME=dark (default light). Unless
// PLAY_SHOTS_CAPTIONS=0, it also writes the Play listing PNG: a caption band of 1080 x 240
// above the screen, so the file is 1080 x 2160, 9:18, the tallest Play accepts (the long side
// may be at most twice the short side). The listing uses the light run, except the share card
// (dark). Needs `cwebp` (brew install webp).
import { decodePolyline, type Line } from '@offlead/core';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { syntheticLoop, syntheticWalk } from '../../../packages/core/src/syntheticWalk';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { shareStrings } from '../src/features/share/shareStrings';
import { statsStrings } from '../src/features/stats/statsStrings';
import { fixtureFinished, fixtureLoop } from '../src/features/summary/fixtures';
import { summaryPath, WALKING_PATH } from '../src/features/walking/paths';
import { strings } from '../src/strings';
import { installFakeGeolocation, type Fix } from './geo-support';
import { stubBasemap } from './map-support';
import { firstVisit } from './storage';

const outDir = path.resolve(import.meta.dirname, '../../../docs/play-assets/screenshots');
const fontDir = path.resolve(import.meta.dirname, '../node_modules/@fontsource-variable');
const siteDir = path.resolve(import.meta.dirname, '../brand/assets');
const captions = process.env.PLAY_SHOTS_CAPTIONS !== '0';
const dark = process.env.PLAY_SHOTS_THEME === 'dark';
const theme = dark ? 'dark' : 'light';
const run = promisify(execFile);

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
  colorScheme: theme,
});

// -- captions ------------------------------------------------------------------------

const font = async (family: string, file: string) =>
  (await readFile(path.join(fontDir, family, 'files', file))).toString('base64');

/** Puts the caption above the app screenshot, in the brand fonts and the theme's colours. */
async function compose(browser: Browser, png: Buffer, caption: string, darkBand: boolean) {
  const page = await browser.newPage({
    viewport: { width: 1080, height: 2160 },
    deviceScaleFactor: 1,
  });
  const nunito = await font('nunito', 'nunito-latin-wght-normal.woff2');
  const bg = darkBand ? '#0C1410' : '#FFFFFF';
  const ink = darkBand ? '#EAF1EC' : '#14532D';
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

/** A shot: the site's file stem, and the Play listing's (file stem and caption), if it has one. */
interface Shot {
  site: string;
  listing?: { name: string; caption: string; dark?: boolean };
}

let browserRef: Browser;
async function save(page: Page, shot: Shot) {
  // Two frames, so the last paint (the map, a count-up) has landed.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const app = await page.screenshot({ type: 'png' });
  const siteOut = path.join(siteDir, theme);
  await mkdir(siteOut, { recursive: true });
  const tmp = path.join(siteOut, `${shot.site}.png`);
  await writeFile(tmp, app);
  await run('cwebp', ['-quiet', '-q', '82', tmp, '-o', path.join(siteOut, `${shot.site}.webp`)]);
  await rm(tmp);
  const { listing } = shot;
  if (captions && listing && dark === Boolean(listing.dark)) {
    await mkdir(outDir, { recursive: true });
    const png = await compose(browserRef, app, listing.caption, dark);
    await writeFile(path.join(outDir, `${listing.name}.png`), png);
  }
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

// A calmer route than the shared fixture's (a wiggle of 15 m, which a share card draws as a
// jagged blob): same corner, same rounded shape, no wiggle, and a clean track (no GPS spikes or jumps). The shots with a route card use it.
const calmLine = syntheticLoop(900, 600, 0);
function calmWalk(id: string, options: Parameters<typeof fixtureFinished>[1]) {
  const walk = fixtureFinished(id, options);
  return {
    ...walk,
    track: syntheticWalk(calmLine, {
      seed: 7,
      startT: walk.startedAt,
      whiteSigmaM: 0.2,
      driftSigmaM: 0.3,
      spikeEverySec: 0,
      jumpEverySec: 0,
    }).fixes,
  };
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

test.describe('first visit', () => {
  test.use({ storageState: firstVisit });

  test('0 the three intro steps (the site only)', async ({ page }) => {
    await page.goto('/');
    const next = page.getByRole('button', { name: strings.intro.next });
    for (const [i, step] of ['01-intro1', '02-intro2'].entries()) {
      await expect(page.getByText(strings.intro.step(i + 1, 3))).toBeAttached();
      await page.evaluate(() => document.fonts.ready);
      await save(page, { site: step });
      await next.click();
    }
    await expect(
      page.getByRole('heading', { level: 1, name: strings.goal.explainerTitle }),
    ).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    await save(page, { site: '03-intro3' });
  });
});

test('1 home: choosing a goal', async ({ page }) => {
  await seed(page, []);
  await page.goto('/?state=ready');
  await expect(
    page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await save(page, {
    site: '04-home',
    listing: { name: '01-choose-a-goal', caption: 'Tell Teemo how long you have' },
  });
});

test('2 loops: three loops on the map', async ({ page }) => {
  await openLoops(page);
  await save(page, {
    site: '05-loops',
    listing: { name: '02-three-loops', caption: 'Three loops, to the minute' },
  });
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
  await save(page, {
    site: '06-loop-detail',
    listing: { name: '03-loop-detail', caption: 'Green, and clearly an estimate' },
  });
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
  await save(page, {
    site: '07-walking',
    listing: { name: '04-walking', caption: 'Pocket the phone. It keeps recording' },
  });
});

test('6 walks history', async ({ page }) => {
  await seed(page, walkHistory());
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row').first()).toBeVisible();
  await save(page, {
    site: '09-walks',
    listing: { name: '06-walks', caption: 'Every walk, kept on your phone' },
  });
});

test('7 stats', async ({ page }) => {
  await seed(page, walkHistory());
  await page.goto('/stats');
  await page.getByText('Month', { exact: true }).click();
  await expect(page.getByTestId('all-walks-map')).toBeVisible();
  await expect(page.getByTestId('stat-steps')).toHaveText(/^\d[\d,]*$/);
  await page.waitForTimeout(1500);
  await save(page, {
    site: '10-stats',
    listing: { name: '07-stats', caption: 'Steps, distance and new parks' },
  });
});

test('9 paywall: Offlead Unlock', async ({ page, context }) => {
  // The free app (fake billing, locked): the free Stats tab's button opens the paywall (X3).
  await context.addInitScript(() => localStorage.setItem('offlead.billing.fake', 'locked'));
  await seed(page, walkHistory());
  await page.goto('/stats');
  await page.getByRole('button', { name: statsStrings.unlock.lockedAction }).click();
  const dialog = page.getByRole('dialog', { name: 'Offlead Unlock' });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(1500);
  await save(page, {
    site: '12-unlock',
    listing: { name: '09-unlock', caption: 'One payment. Yours for good' },
  });
});

// The summary and the share screen are taller than a 360 x 640 phone, and a shot of the
// first 640 px cuts a control in half. These two use a 400 x 711 viewport at 2.7x: still 9:16
// and 1080 x 1920, with the room the whole card and its last button need.
test.describe('tall phone', () => {
  test.use({ viewport: { width: 400, height: 711 }, deviceScaleFactor: 2.7 });
  // The summary has the card, two chips, a note and two buttons: 540 x 960 at 2x.
  test.describe('summary', () => {
    test.use({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 });
    test('5 summary: Walk done, Teemo celebrating', async ({ page }) => {
      // Reduced motion: no confetti, which a still picture would freeze into stray dots.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await seed(page, [calmWalk('shot-summary', { durationSec: 41 * 60 })]);
      await page.goto(summaryPath('shot-summary'));
      await expect(
        page.getByRole('slider', { name: shareStrings.composer.preview }),
      ).toHaveAttribute('data-drawing', 'false', { timeout: 15_000 });
      await save(page, {
        site: '08-summary',
        listing: { name: '05-walk-done', caption: 'A walk done. Teemo approves' },
      });
    });
  });

  test('8 share card', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seed(page, [calmWalk('shot-share', { durationSec: 41 * 60 })]);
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
    await save(page, {
      site: '11-share',
      listing: { name: '08-share-card', caption: 'Share the walk. Not where you live', dark: true },
    });
  });
});
