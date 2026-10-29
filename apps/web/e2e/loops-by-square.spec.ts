// Decision 67: the app asks for loops by its ~500 m grid square, never its position, and starts
// each loop at its point nearest the walker. A loop whose nearest point is more than 150 m away
// says so on its card ("Starts 220 m away").
//
// The real loops hook runs; the Worker's POST /loops is stubbed with three 360 m squares on
// Clapham Common (a public place, never a personal location), routed "from the square's centre"
// as the Worker would: none of them starts where the walker stands. The basemap is the fixture
// tiles (map-support.ts).
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cellOf, targetBucket } from '@offlead/core';
import { LOOPS_PATH } from '../src/features/loops/contract';
import { loopStrings } from '../src/features/loops/loopStrings';
import { strings } from '../src/strings';
import { stubBasemap } from './map-support';

// The middle of Clapham Common, London.
const COMMON = { latitude: 51.4588, longitude: -0.1475 };
const KY = 6_371_008.8 * (Math.PI / 180);
const KX = KY * Math.cos((COMMON.latitude * Math.PI) / 180);
/** [lng, lat] for a point x m east and y m north of the walker. */
const m = (x: number, y: number): [number, number] => [
  COMMON.longitude + x / KX,
  COMMON.latitude + y / KY,
];

/**
 * South-west corners of 360 m squares (1,440 m: the 20-minute target). Each is routed from its
 * own corner, as a loop planned round the square's centre would be. The walker at (0, 0) is
 * 40 m from the first, on the side of the second, and 220 m east of the third.
 */
const SQUARES = [
  [-400, -300],
  [0, -300],
  [-580, -180],
] as const;

function candidates() {
  return SQUARES.map(([x, y], seed) => ({
    seed,
    distanceMeters: 1440,
    durationSeconds: 1200,
    coordinates: [m(x, y), m(x + 360, y), m(x + 360, y + 360), m(x, y + 360), m(x, y)],
  }));
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

/** The Worker's POST /loops; returns the bodies the app sent. */
async function stubWorker(page: Page): Promise<Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  await page.route(
    (url) => url.pathname === '/loops',
    (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ headers: CORS, json: { candidates: candidates(), cached: false } });
    },
  );
  return bodies;
}

const screen = (page: Page) => page.getByTestId('loop-options');
const map = (page: Page) => page.getByTestId('walk-map');
const cards = (page: Page) => page.getByTestId('loop-card');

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

test.use({ geolocation: COMMON, permissions: ['geolocation'] });

test.beforeEach(async ({ page }) => {
  await stubBasemap(page);
  // No Worker runs under e2e: walkers' park scores answer "none yet".
  await page.route('**/park-scores**', (route) => route.fulfill({ json: { scores: [] } }));
  await page.setViewportSize({ width: 375, height: 812 });
});

test('asks by grid square only, and says how far away a loop starts, in light and dark', async ({
  page,
}, testInfo) => {
  const bodies = await stubWorker(page);
  const errors: string[] = [];
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));

  await page.goto('/');
  await page.getByRole('radio', { name: strings.goal.minutes(20), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${LOOPS_PATH}$`));
  await expect(screen(page)).toHaveAttribute('data-loops-state', /ready|partial/);
  await expect(cards(page)).toHaveCount(3);

  // The request names the square and nothing else about the walker.
  expect(bodies.length).toBeGreaterThan(0);
  for (const body of bodies) {
    expect(Object.keys(body).sort()).toEqual(['cell', 'requestId', 'targetMeters']);
    expect(body.cell).toEqual(cellOf({ lat: COMMON.latitude, lng: COMMON.longitude }));
    // The Worker's distance bucket, never the walker's own target (20 min x 72 m/min = 1,440 m).
    expect(body.targetMeters).toBe(targetBucket(20 * 72));
    expect(body.targetMeters).not.toBe(20 * 72);
    const text = JSON.stringify(body);
    for (const needle of ['51.45', '-0.14', 'lat', 'lng', 'install']) {
      expect(text, needle).not.toContain(needle);
    }
  }

  // Only the loop that starts 220 m away says so; the others start within 150 m.
  const away = page.getByTestId('loop-starts-away');
  await expect(away).toHaveCount(1);
  await expect(away).toHaveText(loopStrings.startsAway('220 m'));

  // Show that loop's card.
  const card = cards(page).filter({ has: away });
  const position = Number(await card.getAttribute('data-position'));
  if (position !== 1) {
    await page.getByRole('button', { name: loopStrings.showLoop(position, 3) }).click();
  }
  await expect(away).toBeInViewport();
  await expect(map(page)).toHaveAttribute('data-map-loaded', 'true');
  await expect(map(page)).toHaveAttribute('data-route-state', 'drawn');
  await shot(page, testInfo, 'loops-starts-away-light');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(map(page)).toHaveAttribute('data-theme-resolved', 'dark');
  await expect(away).toBeInViewport();
  await shot(page, testInfo, 'loops-starts-away-dark');
  expect(errors).toEqual([]);
});
