// The Google Play phone screenshots (tasks/play-release.md, section 12), made from the real app
// on London fixture data: the fake loops hook (`?pins=1`: dog spots on the loops), local dog-data
// archives, a mocked location stream, and the J3/J4 walks. Skipped unless PLAY_SHOTS=1:
//
//   MAP_LIVE=1 PLAY_SHOTS=1 PLAY_SHOTS_THEME=light PORT=5179 pnpm --filter @offlead/web exec \
//     playwright test play-screenshots --project=mobile-light --workers=1
//   (then again with PLAY_SHOTS_THEME=dark)
//
// MAP_LIVE=1 is needed: the stubbed fixture tiles are z14 only, so the zoomed-out loops map
// would be blank. It fetches real OpenFreeMap tiles, so run it online.
//
// Two stages. (1) Every run captures the bare screens, 1080 x 1920 (a 360 x 640 CSS viewport at
// 3x), to node_modules/.cache/play-bare/<theme>/, and the site's WebP copies to
// `apps/web/brand/assets/<theme>/` (W7). (2) The dark run, once both themes are captured,
// composes the Play listing frames: 1080 x 1920 colour fields with a big caption, one or two
// phones and an "Unlock" tag where the feature needs Offlead Unlock (tasks/plan.md, "Play
// screenshots, second round"). Eight frames, the most Play takes. PLAY_SHOTS_FRAMES=0 skips them.
// Needs `cwebp` (brew install webp).
import { decodePolyline, type Line } from '@offlead/core';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { syntheticLoop, syntheticWalk } from '../../../packages/core/src/syntheticWalk';
import { DATA_BASE_STORAGE_KEY } from '../src/lib/dogData/config';
import {
  buildAccessArchive,
  buildGreenArchive,
  buildPinsArchive,
  rangeResponse,
  type PinSpec,
} from '../src/lib/dogData/fixture';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { fixturePins, LONDON_START, makeLoops } from '../src/features/loops/fixtures';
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
const bareDir = path.resolve(import.meta.dirname, '../node_modules/.cache/play-bare');
const frames = process.env.PLAY_SHOTS_FRAMES !== '0';
const dark = process.env.PLAY_SHOTS_THEME === 'dark';
const theme = dark ? 'dark' : 'light';
const run = promisify(execFile);

const APP = { width: 360, height: 640 };
const T0 = Date.UTC(2026, 9, 28, 9, 0, 0);
const DATA_PATH = '/__e2e-data__';

test.skip(process.env.PLAY_SHOTS !== '1', 'Set PLAY_SHOTS=1 to regenerate the Play screenshots.');

// Clapham Common, London: never a personal location.
test.use({
  viewport: APP,
  deviceScaleFactor: 3,
  geolocation: { latitude: LONDON_START.lat, longitude: LONDON_START.lng },
  permissions: ['geolocation'],
  colorScheme: theme,
});

// -- the bare screens ----------------------------------------------------------------

/** A bare screen: its name (the frames use it) and, for the site, its WebP stem. */
interface Shot {
  name: string;
  site?: string;
  /** CSS-pixel boxes the frames crop into callouts, by key. */
  boxes?: Record<string, { x: number; y: number; width: number; height: number } | null>;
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
  const bare = path.join(bareDir, theme);
  await mkdir(bare, { recursive: true });
  await writeFile(path.join(bare, `${shot.name}.png`), app);
  await writeFile(path.join(bare, `${shot.name}.json`), JSON.stringify(shot.boxes ?? {}));
  if (shot.site) {
    const siteOut = path.join(siteDir, theme);
    await mkdir(siteOut, { recursive: true });
    const tmp = path.join(siteOut, `${shot.site}.png`);
    await writeFile(tmp, app);
    await run('cwebp', ['-quiet', '-q', '82', tmp, '-o', path.join(siteOut, `${shot.site}.webp`)]);
    await rm(tmp);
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

async function seed(page: Page, walks: unknown[], places: unknown[] = []) {
  await page.goto('/');
  await page.evaluate(
    async ({ walks, loop, places }) => {
      for (let i = 0; i < 100; i++) {
        if ((await indexedDB.databases()).some((d) => d.name === 'offlead')) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('offlead');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const h = open.result;
          const tx = h.transaction(
            ['walks', 'loops', 'favourites', 'parksSeen', 'places'],
            'readwrite',
          );
          for (const s of ['walks', 'favourites', 'parksSeen', 'places']) tx.objectStore(s).clear();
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
    { walks, loop: fixtureLoop, places },
  );
}

/** Three saved places beside the Common: public spots, nobody's address. */
const SAVED_PLACES = [
  ['place-1', 'Water tap by the bandstand', 51.4636, -0.1423],
  ['place-2', 'Dog-friendly cafe', 51.4599, -0.1389],
  ['place-3', 'Common vets', 51.4583, -0.1462],
].map(([id, label, lat, lng], i) => ({
  id,
  label,
  lat,
  lng,
  createdAt: Date.UTC(2026, 9, 20 + i, 8, 0),
}));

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

// -- dog spots on the loops (P1) ------------------------------------------------------

const QUERY = {
  goal: { kind: 'time', minutes: 40 },
  start: LONDON_START,
  startSource: 'gps',
} as const;

/** The pins the cards count (`?pins=1`) plus the map-only ones: vets, cafes, bag dispensers, bins. */
function pinSpecs(): PinSpec[] {
  const loops = makeLoops(QUERY);
  const specs: PinSpec[] = [];
  for (const l of loops) {
    for (const p of fixturePins(l)) specs.push({ id: p.id, type: p.type, at: [p.lng, p.lat] });
  }
  const first = decodePolyline(loops[0]!.geometry);
  const near = (at: number, dx: number, dy: number): [number, number] => {
    const [lng, lat] = first[Math.floor(at * (first.length - 1))]!;
    return [lng + dx / 70_000, lat + dy / 111_000];
  };
  specs.push(
    { id: 'osm:fx-vet', type: 'vet', at: near(0.3, 25, 20), name: 'Common Vets' },
    { id: 'osm:fx-cafe', type: 'dog_cafe', at: near(0.52, -30, 15), name: 'The Dog Bowl' },
    { id: 'osm:fx-bag', type: 'bag_dispenser', at: near(0.72, 20, -20) },
    { id: 'osm:fx-bin', type: 'bin', at: near(0.2, -20, -15) },
  );
  return specs;
}

/** Serves local dog-data archives (with range support); nothing here reaches R2. */
async function stubDogData(page: Page) {
  const loops = makeLoops(QUERY);
  const line = decodePolyline(loops[0]!.geometry);
  const lngs = line.map((c) => c[0]);
  const lats = line.map((c) => c[1]);
  const [x0, x1] = [Math.min(...lngs) - 0.004, Math.max(...lngs) + 0.004];
  const [y0, y1] = [Math.min(...lats) - 0.003, Math.max(...lats) + 0.003];
  const archives: Record<string, Uint8Array> = {
    'pins-gb.pmtiles': buildPinsArchive(pinSpecs(), [
      {
        id: 'osm:w901',
        rule: 'leashed',
        shape: {
          ring: [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
            [x0, y0],
          ],
        },
        name: 'The Common',
      },
    ]),
    'green-gb.pmtiles': buildGreenArchive([]),
    'access-gb.pmtiles': buildAccessArchive([]),
  };
  await page.addInitScript(
    ([key, base]) => localStorage.setItem(key as string, base as string),
    [DATA_BASE_STORAGE_KEY, DATA_PATH],
  );
  await page.route(/r2\.cloudflarestorage\.com|\.r2\.dev/, (route) =>
    route.abort('blockedbyclient'),
  );
  await page.route(`**${DATA_PATH}/*.pmtiles`, (route) => {
    const request = route.request();
    const archive = archives[path.basename(new URL(request.url()).pathname)];
    if (!archive) return route.fulfill({ status: 404 });
    const { status, headers, body } = rangeResponse(archive, request.headers()['range']);
    return route.fulfill({ status, headers, body: Buffer.from(body) });
  });
}

// -- the loops screen ----------------------------------------------------------------

const loopsScreen = (page: Page) => page.getByTestId('loop-options');
const map = (page: Page) => page.getByTestId('walk-map');

async function openLoops(page: Page) {
  await stubDogData(page);
  await page.goto('/?state=ready&pins=1');
  await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await expect(loopsScreen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await expect(page.getByTestId('loop-card').first()).toBeVisible();
  await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(map(page)).toHaveAttribute('data-pins', 'ready');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(loopsScreen(page)).toHaveAttribute('data-map-moving', 'false');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
  // A loop with dog spots, never the "no dog spots mapped" line.
  await expect(page.getByTestId('loop-no-pins')).toHaveCount(0);
}

/** The first card's box, for the frames' callout. */
const cardBox = async (page: Page) => page.getByTestId('loop-card').first().boundingBox();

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
      await save(page, { name: `intro-${i + 1}`, site: step });
      await next.click();
    }
    await expect(
      page.getByRole('heading', { level: 1, name: strings.goal.explainerTitle }),
    ).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    await save(page, { name: 'intro-3', site: '03-intro3' });
  });
});

test('1 home: choosing a goal', async ({ page }) => {
  // The greeting follows the clock: fix it in the morning, whenever the shots are taken.
  await page.clock.setFixedTime(T0);
  await seed(page, []);
  await page.goto('/?state=ready');
  await expect(
    page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // Scrolled to the end, so the privacy row sits whole above the tab bar (the screen scrolls on a
  // short phone; the app's layout is as it is).
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('*')) {
      if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    }
  });
  await save(page, { name: 'home', site: '04-home' });
});

test('2 loops: three loops with dog spots', async ({ page }) => {
  await openLoops(page);
  await save(page, {
    name: 'loops',
    site: '05-loops',
    boxes: { card: await cardBox(page) },
  });
});

test('2b map: the dog spots on the loop', async ({ page }) => {
  await openLoops(page);
  // The sheet down to its peek: the map is most of the screen, so it frames the loop at a zoom
  // where the pins are drawn (they start at z13).
  await page.getByTestId('sheet-handle').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-snap', 'peek');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
  await expect
    .poll(async () => Number(await map(page).getAttribute('data-pins-rendered')), {
      timeout: 20_000,
    })
    .toBeGreaterThan(2);
  await expect(loopsScreen(page)).toHaveAttribute('data-map-idle', 'true');
  await save(page, { name: 'map' });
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
  await page.waitForTimeout(600);
  await save(page, {
    name: 'detail',
    site: '06-loop-detail',
    boxes: { card: await cardBox(page) },
  });
});

test('3b loop options: well-lit on', async ({ page }) => {
  await openLoops(page);
  await page.getByTestId('loop-modes-toggle').click();
  await page.getByTestId('loop-mode-lit').click();
  await page.getByTestId('loop-mode-paved').click();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
  await save(page, { name: 'options' });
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
  await save(page, { name: 'walking', site: '07-walking' });
});

test('6 walks history', async ({ page }) => {
  await seed(page, walkHistory());
  await page.goto('/walks');
  await expect(page.getByTestId('walk-row').first()).toBeVisible();
  await save(page, { name: 'walks', site: '09-walks' });
});

test('7 stats', async ({ page }) => {
  await seed(page, walkHistory());
  await page.goto('/stats');
  await page.getByText('Month', { exact: true }).click();
  await expect(page.getByTestId('all-walks-map')).toBeVisible();
  await expect(page.getByTestId('stat-steps')).toHaveText(/^\d[\d,]*$/);
  await page.waitForTimeout(1500);
  await save(page, { name: 'stats', site: '10-stats' });
});

test('9 paywall: Offlead Unlock', async ({ page, context }) => {
  // The free app (fake billing, locked): the free Stats tab's button opens the paywall.
  await context.addInitScript(() => localStorage.setItem('offlead.billing.fake', 'locked'));
  await seed(page, walkHistory());
  await page.goto('/stats');
  await page.getByRole('button', { name: statsStrings.unlock.lockedAction }).click();
  const dialog = page.getByRole('dialog', { name: 'Offlead Unlock' });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(1500);
  await save(page, { name: 'unlock', site: '12-unlock' });
});

test('10 saved places (Settings)', async ({ page }) => {
  await seed(page, [], SAVED_PLACES);
  await page.goto('/settings');
  const section = page.getByTestId('places-section');
  await expect(section.getByTestId('places-list').locator('li')).toHaveCount(3);
  await section.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    document.querySelector('[data-testid="places-section"]')!.scrollIntoView({ block: 'start' });
  });
  await page.waitForTimeout(500);
  await save(page, { name: 'places' });
});

// The summary and the share screen are taller than a 360 x 640 phone, and a shot of the
// first 640 px cuts a control in half. These use a 400 x 711 viewport at 2.7x: still 9:16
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
      await save(page, { name: 'summary', site: '08-summary' });
    });
  });

  test('8 share card: the three layouts', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seed(page, [calmWalk('shot-share', { durationSec: 41 * 60 })]);
    await page.goto(summaryPath('shot-share'));
    const composer = page.getByRole('region', { name: shareStrings.composer.label, exact: true });
    const t = shareStrings.composer;
    for (const [layout, name, site] of [
      ['route', 'share-route', '11-share'],
      ['stats', 'share-stats', undefined],
      ['teemo', 'share-teemo', undefined],
    ] as const) {
      await composer.getByRole('button', { name: t.showLayout(t.layouts[layout]) }).click();
      await expect(composer.getByRole('slider', { name: t.preview })).toHaveAttribute(
        'data-drawing',
        'false',
      );
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="share-preview"]')!;
        el.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -16);
      });
      await save(page, { name, ...(site ? { site } : {}) });
    }
  });
});

// -- the Play listing frames ---------------------------------------------------------

const FRAME_W = 1080;
const FRAME_H = 1920;

const font = async (family: string, file: string) =>
  (await readFile(path.join(fontDir, family, 'files', file))).toString('base64');

const bareFile = (t: string, name: string) => path.join(bareDir, t, `${name}.png`);
const dataUri = async (t: string, name: string) =>
  `data:image/png;base64,${(await readFile(bareFile(t, name))).toString('base64')}`;
const boxesOf = async (t: string, name: string) =>
  JSON.parse(await readFile(path.join(bareDir, t, `${name}.json`), 'utf8')) as NonNullable<
    Shot['boxes']
  >;

const LOCK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h1Zm2 0h6V8a3 3 0 0 0-6 0v2Z"/></svg>';

interface PhoneSpec {
  name: string;
  theme: 'light' | 'dark';
  style: string;
}
interface FrameSpec {
  file: string;
  theme: 'light' | 'dark' | 'split';
  caption: string;
  sub: string;
  tag: boolean;
  phones: PhoneSpec[];
  /** A cropped piece of a bare screen, as a card beside the phones. */
  callout?: { name: string; theme: 'light' | 'dark'; box: string; style: string };
}

const FRAMES: FrameSpec[] = [
  {
    file: '01-walks-that-fit-your-time',
    theme: 'light',
    caption: 'Walks that fit your time.',
    sub: 'Say 40 minutes. Get three loops from your door.',
    tag: true,
    phones: [
      { name: 'loops', theme: 'light', style: 'width:600px;right:-40px;top:600px;rotate:6deg' },
      { name: 'home', theme: 'light', style: 'width:640px;left:70px;top:680px;rotate:-3deg' },
    ],
  },
  {
    file: '02-three-green-loops',
    theme: 'dark',
    caption: 'Three green loops.',
    sub: 'Each one starts at your door and shows how green it is.',
    tag: true,
    phones: [
      { name: 'detail', theme: 'dark', style: 'width:560px;right:-180px;top:700px;rotate:7deg' },
      { name: 'loops', theme: 'dark', style: 'width:700px;left:170px;top:520px' },
    ],
  },
  {
    file: '03-see-where-dogs-can-run',
    theme: 'light',
    caption: 'See where dogs can run.',
    sub: 'Dog spots, rules and an off-lead estimate, marked as one.',
    tag: true,
    phones: [{ name: 'map', theme: 'light', style: 'width:660px;left:70px;top:600px' }],
    callout: {
      name: 'loops',
      theme: 'light',
      box: 'card',
      style: 'width:620px;right:40px;top:1250px',
    },
  },
  {
    file: '04-well-lit-paved-or-cooler',
    theme: 'dark',
    caption: 'Well-lit, paved or cooler.',
    sub: 'Pick what the walk needs. Loops are found again.',
    tag: true,
    phones: [
      { name: 'loops', theme: 'dark', style: 'width:560px;right:-180px;top:700px;rotate:7deg' },
      { name: 'options', theme: 'dark', style: 'width:700px;left:170px;top:520px' },
    ],
  },
  {
    file: '05-pocket-the-phone',
    theme: 'dark',
    caption: 'Pocket the phone.',
    sub: 'It keeps recording. Your walks stay on your phone.',
    tag: false,
    phones: [
      { name: 'map', theme: 'dark', style: 'width:560px;right:-160px;top:700px;rotate:7deg' },
      { name: 'walking', theme: 'dark', style: 'width:700px;left:150px;top:520px' },
    ],
  },
  {
    file: '06-share-the-walk-not-your-street',
    theme: 'light',
    caption: 'Share the walk, not your street.',
    sub: 'Three card layouts. Your exact route stays private.',
    tag: true,
    phones: [
      {
        name: 'share-route',
        theme: 'light',
        style: 'width:460px;left:-30px;top:760px;rotate:-8deg',
      },
      {
        name: 'share-teemo',
        theme: 'light',
        style: 'width:460px;right:-30px;top:760px;rotate:8deg',
      },
      { name: 'share-stats', theme: 'light', style: 'width:540px;left:270px;top:640px' },
    ],
  },
  {
    file: '07-every-walk-every-week',
    theme: 'light',
    caption: 'Every walk, every week.',
    sub: 'Your history and stats, kept on your phone.',
    tag: true,
    phones: [
      { name: 'walks', theme: 'light', style: 'width:600px;left:20px;top:640px;rotate:-5deg' },
      { name: 'stats', theme: 'light', style: 'width:640px;right:30px;top:700px;rotate:4deg' },
    ],
  },
  {
    file: '08-one-unlock-no-subscription',
    theme: 'split',
    caption: 'One unlock. No subscription.',
    sub: 'Everything included, for a single payment.',
    tag: false,
    phones: [
      { name: 'unlock', theme: 'light', style: 'width:560px;left:40px;top:560px;rotate:-3deg' },
      { name: 'places', theme: 'dark', style: 'width:520px;right:40px;top:760px;rotate:4deg' },
    ],
  },
];

const PALETTE = {
  light: {
    bg: '#E3F0E6',
    text: '#122117',
    muted: '#4D5C52',
    accent: '#B0245F',
    tag: 'rgb(176 36 95 / .12)',
  },
  dark: {
    bg: '#0C1410',
    text: '#EAF1EC',
    muted: '#A2B3A8',
    accent: '#FF7FB0',
    tag: 'rgb(255 127 176 / .16)',
  },
} as const;

async function frameHtml(f: FrameSpec, fonts: { figtree: string }) {
  const base = f.theme === 'split' ? 'light' : f.theme;
  const c = PALETTE[base];
  const phones = await Promise.all(
    f.phones.map(
      async (p) =>
        `<div class="phone" style="${p.style}"><div class="screen"><img src="${await dataUri(p.theme, p.name)}" alt=""></div></div>`,
    ),
  );
  let callout = '';
  if (f.callout) {
    const k = f.callout;
    const boxes = await boxesOf(k.theme, k.name);
    const b = k.box === 'lower' ? { x: 0, y: 440, width: 360, height: 150 } : boxes[k.box];
    if (b) {
      // The bare screen is 1080 px wide for 360 CSS px: 3 px per CSS px; the frame shows it wider.
      const w = Number(/width:(\d+)px/.exec(k.style)![1]);
      const scale = w / (b.width * 3);
      callout = `<div class="callout" style="${k.style};height:${Math.round(b.height * 3 * scale)}px"><img src="${await dataUri(k.theme, k.name)}" alt="" style="width:${Math.round(1080 * scale)}px;max-width:none;margin:-${Math.round(b.y * 3 * scale)}px 0 0 -${Math.round(b.x * 3 * scale)}px"></div>`;
    }
  }
  const field =
    f.theme === 'split'
      ? `linear-gradient(180deg, ${PALETTE.light.bg} 0 560px, ${PALETTE.dark.bg} 560px)`
      : c.bg;
  return `<style>
    @font-face { font-family: Figtree; font-weight: 300 900; src: url(data:font/woff2;base64,${fonts.figtree}) format('woff2'); }
    * { box-sizing: border-box; margin: 0; }
    body { width: ${FRAME_W}px; height: ${FRAME_H}px; overflow: hidden; background: ${field}; color: ${c.text}; font-family: Figtree, sans-serif; position: relative; }
    .glow { position: absolute; inset: 0; background: radial-gradient(900px 700px at 85% 55%, ${base === 'dark' ? 'rgb(61 168 111 / .22)' : 'rgb(255 255 255 / .75)'}, transparent 70%); }
    .copy { position: absolute; left: 88px; right: 88px; top: 180px; display: grid; gap: 26px; }
    .copy h1 { font: 700 104px/0.96 Figtree, sans-serif; letter-spacing: -0.035em; text-wrap: balance; max-width: 8.5em; }
    .copy p { font-size: 38px; line-height: 1.3; color: ${c.muted}; max-width: 22ch; }
    .tag { position: absolute; left: 88px; top: 92px; font: 600 30px/1 Figtree, sans-serif; color: ${c.accent}; background: ${c.tag}; padding: 14px 20px 14px 16px; border-radius: 999px; display: inline-flex; gap: 10px; align-items: center; }
    .tag svg { width: 26px; height: 26px; }
    .phone { position: absolute; aspect-ratio: 1080 / 1920; border-radius: 76px; padding: 18px; background: linear-gradient(145deg, #2a302c, #0b0e0c 40%, #1a1f1c);
      box-shadow: 0 2px 4px rgb(0 0 0 / .08), 0 60px 120px -40px rgb(10 30 18 / .55), inset 0 0 0 2px rgb(255 255 255 / .08); }
    .phone .screen { width: 100%; height: 100%; border-radius: 60px; overflow: hidden; background: #fff; }
    .phone img { width: 100%; height: 100%; object-fit: cover; object-position: top; display: block; }
    .callout { position: absolute; z-index: 5; border-radius: 36px; overflow: hidden; background: #fff; border: 3px solid ${base === 'dark' ? '#283930' : '#CFE0D3'}; box-shadow: 0 50px 100px -30px rgb(10 30 18 / .5); }
    .callout img { display: block; }
  </style>
  <div class="glow"></div>
  <div class="copy"><h1>${f.caption}</h1><p>${f.sub}</p></div>
  ${f.tag ? `<span class="tag">${LOCK}Unlock</span>` : ''}
  ${phones.join('')}${callout}`;
}

test('Play listing frames (dark run, after both themes are captured)', async () => {
  test.skip(!dark || !frames, 'Frames compose in the dark run (PLAY_SHOTS_FRAMES=0 skips them).');
  test.setTimeout(180_000);
  const needed = [
    ...new Set(FRAMES.flatMap((f) => [...f.phones, ...(f.callout ? [f.callout] : [])])),
  ];
  for (const p of needed) {
    expect(existsSync(bareFile(p.theme, p.name)), `${p.theme}/${p.name} captured`).toBe(true);
  }
  const figtree = await font('figtree', 'figtree-latin-wght-normal.woff2');
  await mkdir(outDir, { recursive: true });
  const page = await browserRef.newPage({
    viewport: { width: FRAME_W, height: FRAME_H },
    deviceScaleFactor: 1,
  });
  for (const f of FRAMES) {
    await page.setContent(await frameHtml(f, { figtree }));
    await page.evaluate(() => document.fonts.ready);
    await Promise.all(
      (await page.$$('img')).map((i) => i.evaluate((el: HTMLImageElement) => el.decode())),
    );
    await writeFile(path.join(outDir, `${f.file}.png`), await page.screenshot({ type: 'png' }));
  }
  await page.close();
});
