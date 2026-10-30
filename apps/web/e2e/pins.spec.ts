// T23: dog pins on the loops map, "N dog spots" on the cards, and the "no dog spots mapped along this loop yet" note.
// T38: vets, dog cafes and bag dispensers on the map (never counted as dog spots), the "Mapped rule" line for a
// lead rule, and a loop through a mapped dog=no area left out.
//
// Everything is local: the dog-data archives are built in memory (src/lib/dogData/fixture.ts) and
// served by the page's own routes at /__e2e-data__, the Worker's /loops is stubbed, the basemap is
// the fixture tiles (map-support.ts). A guard route aborts any request to R2's own hosts and the
// test fails if one is made, so this spec can never read (or cost) the real bucket.
//
// 1. London, real loops hook: three loops on Clapham Common with pins on them; each card says how
//    many dog spots, the map draws the pins in the light theme and again in the dark one.
// 2. Paris (fake loops hook, so the loops are there whatever the tiles hold): the loops render and
//    each card says no dog spots are mapped along the loop yet; the map draws no pins and nothing fails.
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_BASE_STORAGE_KEY } from '../src/lib/dogData/config';
import {
  buildAccessArchive,
  buildGreenArchive,
  buildPinsArchive,
  rangeResponse,
  type RuleSpec,
} from '../src/lib/dogData/fixture';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { loopStrings } from '../src/features/loops/loopStrings';
import { strings } from '../src/strings';
import { stubBasemap } from './map-support';

// Clapham Common, London (a public place, never a personal location): the middle of the Common.
const COMMON = { latitude: 51.4588, longitude: -0.1475 };
const PARIS = { latitude: 48.8566, longitude: 2.3522 };

const KY = 111_195;
const KX = KY * Math.cos((COMMON.latitude * Math.PI) / 180);
/** [lng, lat] for a point x m east and y m north of the middle of the Common. */
const m = (x: number, y: number): [number, number] => [
  COMMON.longitude + x / KX,
  COMMON.latitude + y / KY,
];

/**
 * 360 m squares round the Common: 1,440 m, the 20-minute target, 40 m or more apart. The fourth is
 * the one the mapped dog=no area below covers: it never reaches a card.
 */
const SQUARES = [
  [-400, -300],
  [0, -300],
  [-200, 100],
  [1500, -300],
] as const;

function candidates() {
  return SQUARES.map(([x, y], seed) => ({
    seed,
    distanceMeters: 1440,
    durationSeconds: 1200,
    coordinates: [m(x, y), m(x + 360, y), m(x + 360, y + 360), m(x, y + 360), m(x, y)],
  }));
}

// Two dog spots on the first loop (one 20 m outside it), one on each of the others, a plain bin
// beside the first (never counted) and a dog pub far away (on no loop).
const PINS = [
  { id: 'osm:n101', type: 'water', at: m(-400, -300) },
  { id: 'osm:n102', type: 'dog_bin', at: m(-220, -320) },
  { id: 'osm:n103', type: 'dog_park', at: m(360, -120) },
  { id: 'osm:n104', type: 'dog_bin', at: m(-200, 460) },
  { id: 'osm:n105', type: 'bin', at: m(-380, -300) },
  { id: 'osm:n106', type: 'dog_pub', at: m(900, 900), name: 'Far Away Arms' },
  // T38: map-only pins beside the first loop. They are drawn, and never counted as dog spots.
  { id: 'osm:n107', type: 'vet', at: m(-300, -250), name: 'Common Vets' },
  { id: 'osm:n108', type: 'dog_cafe', at: m(-100, -330), name: 'The Dog Bowl' },
  { id: 'osm:n109', type: 'bag_dispenser', at: m(-340, -330) },
] as const;

const ring = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  m(x0, y0),
  m(x1, y0),
  m(x1, y1),
  m(x0, y1),
  m(x0, y0),
];

/** The mapped rules: dogs on lead over the Common (the first three loops), none on the fourth. */
const RULES: RuleSpec[] = [
  {
    id: 'osm:w901',
    rule: 'leashed',
    shape: { ring: ring(-600, -500, 600, 600) },
    name: 'The Common',
  },
  { id: 'osm:w902', rule: 'no', shape: { ring: ring(1400, -400, 2000, 200) } },
];

const DATA_PATH = '/__e2e-data__';

/** Serves the local archives (with HTTP range support) and stops any request to R2's own hosts. */
async function stubDogData(page: Page): Promise<{ r2Requests: string[]; dataRequests: string[] }> {
  const archives: Record<string, Uint8Array> = {
    'pins-gb.pmtiles': buildPinsArchive(
      PINS.map((p) => ({ ...p, at: [...p.at] })),
      RULES,
    ),
    'green-gb.pmtiles': buildGreenArchive([]),
    // England's open access land (T41): none here, so the cards say nothing about it.
    'access-gb.pmtiles': buildAccessArchive([]),
  };
  const seen = { r2Requests: [] as string[], dataRequests: [] as string[] };
  await page.addInitScript(
    ([key, base]) => localStorage.setItem(key as string, base as string),
    [DATA_BASE_STORAGE_KEY, DATA_PATH],
  );
  await page.route(/r2\.cloudflarestorage\.com|\.r2\.dev/, (route) => {
    seen.r2Requests.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  await page.route(`**${DATA_PATH}/*.pmtiles`, (route) => {
    const request = route.request();
    seen.dataRequests.push(request.url());
    const archive = archives[path.basename(new URL(request.url()).pathname)];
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

/** The Worker's POST /loops, answered with the three squares. */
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
const map = (page: Page) => page.getByTestId('walk-map');
const cards = (page: Page) => page.getByTestId('loop-card');

async function pinsDrawn(page: Page) {
  await expect(map(page)).toHaveAttribute('data-pins', 'ready');
  await expect
    .poll(async () => Number(await map(page).getAttribute('data-pins-rendered')))
    .toBeGreaterThan(0);
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  // Pictures only in an evidence run: they are kept in docs/evidence/, and taking one on every
  // run costs seconds of software rendering on CI.
  if (!process.env.EVIDENCE_TASK) return;
  await expect(screen(page)).toHaveAttribute('data-map-idle', 'true');
  await expect(screen(page)).toHaveAttribute('data-map-moving', 'false');
  await expect(page.getByTestId('sheet')).toHaveAttribute('data-settled', 'true');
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

test.beforeEach(async ({ page }) => {
  await stubBasemap(page);
  // No Worker runs under e2e: walkers' park scores (T16) answer "none yet".
  await page.route('**/park-scores**', (route) => route.fulfill({ json: { scores: [] } }));
  await page.setViewportSize({ width: 360, height: 740 });
});

test.describe('London', () => {
  test.use({ geolocation: COMMON, permissions: ['geolocation'] });

  test('the cards count the dog spots within 50 m, and the map draws the pins in both themes', async ({
    page,
  }, testInfo) => {
    const seen = await stubDogData(page);
    await stubWorker(page);
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

    await page.goto('/');
    await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
    await expect(screen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
    await expect(cards(page)).toHaveCount(3);

    // 2, 1 and 1 dog spots: the plain bin and the far-away pub aren't counted.
    const texts = await cards(page).evaluateAll((els) =>
      els.map((el) => /(\d+) dog spots?/.exec(el.textContent ?? '')?.[0] ?? null),
    );
    expect(texts.sort()).toEqual(['1 dog spot', '1 dog spot', '2 dog spots']);
    await expect(page.getByTestId('loop-no-pins')).toHaveCount(0);

    // T38: the fourth square runs through a mapped dog=no area, so it is dropped (and says why);
    // the lead rule over the Common is a line of text, worded as a mapped rule.
    const dropped = await page.evaluate(
      () =>
        (globalThis as { __loopsDebug?: { dropped: { seed: number; reason: string }[] } })
          .__loopsDebug?.dropped ?? [],
    );
    expect(dropped.filter((d) => d.reason === 'dog_no').map((d) => d.seed)).toEqual([3]);
    const note = page.getByTestId('loop-rule-note');
    await expect(note).toHaveText(loopStrings.ruleNote.lead);

    await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
    await expect(map(page)).toHaveAttribute('data-theme-resolved', 'light');
    await pinsDrawn(page);
    await shot(page, testInfo, 'pins-light');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(map(page)).toHaveAttribute('data-theme-resolved', 'dark');
    await pinsDrawn(page);
    await shot(page, testInfo, 'pins-dark');

    // Only the local archives were read; the bucket was never touched.
    expect(seen.dataRequests.length).toBeGreaterThan(0);
    expect(seen.r2Requests).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe('Paris', () => {
  test.use({ geolocation: PARIS, permissions: ['geolocation'] });

  test('loops still render, and every card says no dog spots are mapped along the loop yet', async ({
    page,
  }, testInfo) => {
    const seen = await stubDogData(page);
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

    await page.goto('/?state=ready');
    await page.getByRole('radio', { name: strings.goal.minutes(40), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
    await expect(screen(page)).toHaveAttribute('data-loops-state', 'ready');
    await expect(cards(page)).toHaveCount(3);
    const notes = page.getByTestId('loop-no-pins');
    await expect(notes).toHaveCount(3);
    await expect(notes.first()).toContainText('No dog spots mapped along this loop yet.');
    await expect(page.getByText(/^\d+ dog spots?$/)).toHaveCount(0);

    await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
    await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
    // The pins layer is on and finds nothing in Paris: no pins drawn, and no error.
    await expect(map(page)).toHaveAttribute('data-pins', 'ready');
    await expect(map(page)).toHaveAttribute('data-pins-rendered', '0');
    await shot(page, testInfo, 'pins-paris-not-mapped');
    expect(seen.r2Requests).toEqual([]);
    expect(errors).toEqual([]);
  });
});
