// T41: the open access land line on a loop's card, England only.
//
// Everything is local, like pins.spec: the access archive is built in memory
// (src/lib/dogData/fixture.ts) and served by the page's own routes at /__e2e-data__, the Worker's
// /loops is stubbed, the basemap is the fixture tiles. A guard route aborts any request to R2's own
// hosts and the test fails if one is made. The date is the phone's own (the season picks the
// wording), so it is fixed per test with page.clock.setFixedTime (Date only: timers keep running).
//
// Clapham Common stands in for open access land: the polygon is a fixture, not the real layer
// (a public place, never a personal location). Two of the three loops cross it; the third does
// not, and has farmland on it, so it keeps T39's livestock line while the others get the access
// line and no second lead line.
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_BASE_STORAGE_KEY } from '../src/lib/dogData/config';
import {
  buildAccessArchive,
  buildGreenArchive,
  buildPinsArchive,
  rangeResponse,
} from '../src/lib/dogData/fixture';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { loopStrings } from '../src/features/loops/loopStrings';
import { strings } from '../src/strings';
import { stubBasemap } from './map-support';

const COMMON = { latitude: 51.4588, longitude: -0.1475 };
const KY = 111_195;
const KX = KY * Math.cos((COMMON.latitude * Math.PI) / 180);
const m = (x: number, y: number): [number, number] => [
  COMMON.longitude + x / KX,
  COMMON.latitude + y / KY,
];

/** 360 m squares: 1,440 m, the 20-minute target. The third (y 100 to 460) is clear of the land. */
const SQUARES = [
  [-400, -300],
  [0, -300],
  [-200, 100],
] as const;
const candidates = () =>
  SQUARES.map(([x, y], seed) => ({
    seed,
    distanceMeters: 1440,
    durationSeconds: 1200,
    // Farmland on the first and third (T39's livestock line, which the access line takes the place of).
    ...(seed !== 1 ? { livestockMeters: 500 } : {}),
    coordinates: [m(x, y), m(x + 360, y), m(x + 360, y + 360), m(x, y + 360), m(x, y)],
  }));

/** Open access land over the first two loops, ending 10 m below the third's bottom edge. */
const LAND = [{ ring: [m(-500, -400), m(400, -400), m(400, 50), m(-500, 50), m(-500, -400)] }];

const DATA_PATH = '/__e2e-data__';

async function stubDogData(page: Page) {
  const archives: Record<string, Uint8Array> = {
    'pins-gb.pmtiles': buildPinsArchive([]),
    'green-gb.pmtiles': buildGreenArchive([]),
    'access-gb.pmtiles': buildAccessArchive(LAND),
  };
  const seen = { r2: [] as string[], files: [] as string[] };
  await page.addInitScript(
    ([key, base]) => localStorage.setItem(key as string, base as string),
    [DATA_BASE_STORAGE_KEY, DATA_PATH],
  );
  await page.route(/r2\.cloudflarestorage\.com|\.r2\.dev/, (route) => {
    seen.r2.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  await page.route(`**${DATA_PATH}/*.pmtiles`, (route) => {
    const request = route.request();
    const file = path.basename(new URL(request.url()).pathname);
    seen.files.push(file);
    const archive = archives[file];
    if (!archive) return route.fulfill({ status: 404 });
    const { status, headers, body } = rangeResponse(archive, request.headers()['range']);
    return route.fulfill({ status, headers, body: Buffer.from(body) });
  });
  return seen;
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

async function stubWorker(page: Page) {
  await page.route(
    (url) => url.pathname === '/loops',
    (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      return route.fulfill({ headers: CORS, json: { candidates: candidates(), cached: false } });
    },
  );
}

const screen = (page: Page) => page.getByTestId('loop-options');
const sheet = (page: Page) => page.getByTestId('sheet');
const map = (page: Page) => page.getByTestId('walk-map');
const cards = (page: Page) => page.getByTestId('loop-card');

/** The phone's own date, fixed: 12 May is inside the lead season, 30 October is not. */
const SPRING = new Date(2026, 4, 12, 10, 0, 0);
const AUTUMN = new Date(2026, 9, 30, 10, 0, 0);

const EVIDENCE = Boolean(process.env.EVIDENCE_TASK);
const PHONE = { width: EVIDENCE ? 375 : 360, height: 740 };

async function settled(page: Page) {
  await expect(screen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await expect(cards(page)).toHaveCount(3);
  await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
  await expect(sheet(page)).toHaveAttribute('data-settled', 'true');
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  if (!process.env.EVIDENCE_TASK) return;
  await settled(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const file = `${name}--${testInfo.project.name}.png`;
  const body = await page.screenshot();
  const dir = path.resolve(
    import.meta.dirname,
    '../../../docs/evidence',
    process.env.EVIDENCE_TASK,
  );
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, file), body);
  await testInfo.attach(file, { body, contentType: 'image/png' });
}

async function openLoops(page: Page, date: Date, scale = 100) {
  await stubBasemap(page);
  await page.route('**/park-scores**', (route) => route.fulfill({ json: { scores: [] } }));
  await page.clock.setFixedTime(date);
  await page.setViewportSize(PHONE);
  const seen = await stubDogData(page);
  await stubWorker(page);
  await page.goto('/');
  if (scale !== 100)
    await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
  await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await settled(page);
  return seen;
}

test.use({ geolocation: COMMON, permissions: ['geolocation'] });
/** Where the shown loop is on the screen (the app's own `data-route-box`), as x0, y0, x1, y1. */
async function routeBox(page: Page): Promise<number[]> {
  const value = (await screen(page).getAttribute('data-route-box')) ?? '';
  const box = value.split(',').map(Number);
  if (box.length !== 4 || box.some(Number.isNaN)) throw new Error(`No route box yet: "${value}"`);
  return box;
}

/** The loop is whole in the map above the sheet and big enough to see (the sheet's height is fragile). */
async function expectLoopVisible(page: Page, minHeight: number) {
  await expect(async () => {
    const [, y0, , y1] = await routeBox(page);
    const sheetTop = (await sheet(page).boundingBox())?.y ?? 0;
    expect(y1!).toBeLessThanOrEqual(sheetTop);
    expect(y1! - y0!).toBeGreaterThanOrEqual(minHeight);
  }).toPass();
}

/** The sheet's own keyboard step: half to full. */
async function fullSheet(page: Page) {
  await page.getByTestId('sheet-handle').focus();
  await page.keyboard.press('ArrowUp');
  await expect(sheet(page)).toHaveAttribute('data-snap', 'full');
  await settled(page);
}

test('spring: the two loops on open access land say a lead is needed, the third keeps the livestock line', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
  const seen = await openLoops(page, SPRING);

  // On the card: the title and the gist, about as long as the livestock line it replaces.
  const notes = page.getByTestId('loop-access-land');
  await expect(notes).toHaveCount(2);
  for (const note of await notes.all()) {
    await expect(note).toHaveText(
      'Dogs on a lead here. Part of this loop crosses open access land. Check signs on the day.',
    );
  }
  // One lead line per loop: the third loop, off the land, has only the livestock line.
  await expect(page.getByTestId('loop-livestock')).toHaveCount(1);
  // The card did not grow: the access line is no taller than the livestock line it replaces
  // (the sheet's height is fragile), so the loop is framed as it is with that line.
  const access = await notes.first().boundingBox();
  const livestock = await page.getByTestId('loop-livestock').boundingBox();
  expect(access!.height).toBeLessThanOrEqual(livestock!.height + 2);
  await expectLoopVisible(page, 50);

  // The access archive was read like the others, from the page's own path, never the bucket.
  expect(seen.files).toContain('access-gb.pmtiles');
  expect(seen.r2).toEqual([]);
  await shot(page, testInfo, 'access-spring');
  if (EVIDENCE) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(map(page)).toHaveAttribute('data-theme-resolved', 'dark');
    await shot(page, testInfo, 'access-spring-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(map(page)).toHaveAttribute('data-theme-resolved', 'light');
  }

  // The full banner, with the link to the rules, is in "About this loop" at the full sheet.
  await fullSheet(page);
  const detail = page.getByTestId('loop-access-land-detail');
  await expect(detail).toHaveCount(1);
  await expect(detail).toContainText(
    'Until 31 July, keep your dog on a lead of 2 metres or less, and near livestock at any time of year. Check signs on the day.',
  );
  await expect(detail).not.toContainText(/required|by law/i);
  await expect(detail.getByRole('link', { name: loopStrings.accessLand.link })).toHaveAttribute(
    'href',
    loopStrings.accessLand.href,
  );
  await shot(page, testInfo, 'access-spring-full');
  expect(errors).toEqual([]);
});

test('autumn: the same loops are told to keep a lead near livestock, and that March to July is stricter', async ({
  page,
}, testInfo) => {
  await openLoops(page, AUTUMN);
  const notes = page.getByTestId('loop-access-land');
  await expect(notes).toHaveCount(2);
  await expect(notes.first()).toHaveText(
    'Lead near livestock. Part of this loop crosses open access land. Check signs on the day.',
  );
  await shot(page, testInfo, 'access-autumn');
  await fullSheet(page);
  await expect(page.getByTestId('loop-access-land-detail')).toContainText(
    'From 1 March to 31 July it is needed everywhere on this land.',
  );
  await shot(page, testInfo, 'access-autumn-full');
});

for (const scale of [130, 200] as const) {
  test(`${scale}% text: the card with the access line is whole, the loop stays framed, nothing runs off the side`, async ({
    page,
  }, testInfo) => {
    await openLoops(page, SPRING, scale);
    const start = page.getByRole('button', { name: loopStrings.start });
    const shuffle = page.getByRole('button', { name: loopStrings.shuffle });
    const body = sheet(page).locator('.overflow-y-auto');
    const buttonsTop = async () =>
      Math.min((await start.boundingBox())?.y ?? 0, (await shuffle.boundingBox())?.y ?? 0);
    const note = page.getByTestId('loop-access-land').first();

    // Read to the end: the last line of the note sits above the buttons. At 130% the whole note
    // is inside the body; at 200% the body is shorter than the note, so it is read by scrolling
    // (as the badges are in loops-text-scale.spec).
    await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(async () => {
      const box = await note.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y + box!.height).toBeLessThanOrEqual(await buttonsTop());
      if (scale === 130) expect(box!.y).toBeGreaterThanOrEqual((await body.boundingBox())!.y);
    }).toPass();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wide).toBeLessThanOrEqual(1);

    // The loop is whole in the map above the sheet, as without the line.
    await body.evaluate((el) => el.scrollTo(0, 0));
    // 70 at 130%: X1 gave the squeezed sheet 78% of the screen (was 65%), so the map has less room.
    await expectLoopVisible(page, scale === 130 ? 70 : 60);
    await shot(page, testInfo, `access-${scale}`);
    if (EVIDENCE) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(map(page)).toHaveAttribute('data-theme-resolved', 'dark');
      await shot(page, testInfo, `access-${scale}-dark`);
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(map(page)).toHaveAttribute('data-theme-resolved', 'light');
    }

    // At the full sheet the banner and its link are there, reachable and inside the screen.
    await fullSheet(page);
    const detail = page.getByTestId('loop-access-land-detail');
    const link = detail.getByRole('link', { name: loopStrings.accessLand.link });
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeVisible();
    await expect(async () => {
      const box = await detail.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    }).toPass();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await shot(page, testInfo, `access-${scale}-full`);
  });
}
