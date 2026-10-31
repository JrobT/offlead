// T35: "Bin" on the walking screen (the nearest dog bin, else any bin, from the pins on the
// phone) and "Fix the map" (a link to OpenStreetMap's editor, in the map credits).
//
// Everything is local: the pins archive is built in memory (src/lib/dogData/fixture.ts) and served
// by the page's own routes at /__e2e-data__; a guard route stops any request to R2's own hosts.
// The walk is on the fake geolocation stream and clock (geo-support.ts), as in j2-walking.
//
//  1. a dog bin 180 m north-east is chosen over a plain bin 40 m away: distance, direction, a line;
//  2. with no dog bin mapped, the nearest plain bin stands in, and says so;
//  3. offline: once the area has been read, "Bin" still answers with the network cut;
//  4. no location yet: a calm message, no search;
//  5. nothing mapped: says so and offers the OpenStreetMap editor at the place;
//  6. the credits hold "Fix the map" with its one-line how, the credit and when it reaches everyone.
//
// Evidence runs (EVIDENCE_TASK) also capture light and dark at 375 px and 130% / 200% text.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { osmEditUrl } from '@offlead/core';
import { LONDON_START, makeLoops } from '../src/features/loops/fixtures';
import { WALKING_PATH } from '../src/features/walking/paths';
import { binStrings, fixMapStrings } from '../src/features/walking/binStrings';
import { DATA_BASE_STORAGE_KEY } from '../src/lib/dogData/config';
import { buildGreenArchive, buildPinsArchive, rangeResponse } from '../src/lib/dogData/fixture';
import { installFakeGeolocation, type Fix } from './geo-support';
import { held, holdFrames, releaseFrames } from './hold-support';
import { stubBasemap } from './map-support';
import { settled } from './motion-support';
import { realMotion } from './storage';

const T0 = Date.UTC(2026, 9, 30, 9, 0, 0);
const DATA_PATH = '/__e2e-data__';

const loop = makeLoops({
  goal: { kind: 'time', minutes: 10 },
  start: LONDON_START,
  startSource: 'gps',
})[0]!;

// The walker stands at the loop's start (Clapham, London).
const HERE: Fix = { lat: LONDON_START.lat, lng: LONDON_START.lng, t: T0, accuracy: 5 };
const KY = 111_195;
const KX = KY * Math.cos((HERE.lat * Math.PI) / 180);
/** [lng, lat] x m east and y m north of the walker. */
const m = (x: number, y: number): [number, number] => [HERE.lng + x / KX, HERE.lat + y / KY];

type Pins = Parameters<typeof buildPinsArchive>[0];

test.use({ viewport: { width: 375, height: 740 } });

async function stubData(page: Page, pins: Pins) {
  const archives: Record<string, Uint8Array> = {
    'pins-gb.pmtiles': buildPinsArchive(pins),
    'green-gb.pmtiles': buildGreenArchive([]),
  };
  const seen = { r2: [] as string[], data: [] as string[], other: [] as string[] };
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
    seen.data.push(request.url());
    const archive = archives[path.basename(new URL(request.url()).pathname)];
    if (!archive) return route.fulfill({ status: 404 });
    const { status, headers, body } = rangeResponse(archive, request.headers()['range']);
    return route.fulfill({ status, headers, body: Buffer.from(body) });
  });
  // Nothing is sent to the Worker by Bin or the link.
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== new URL(page.url() || 'http://localhost').origin) return;
    if (/^\/(loops|reports|park-scores)/.test(url.pathname)) seen.other.push(url.pathname);
  });
  return seen;
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop-light', 'the phone layout');
  await stubBasemap(page);
  await installFakeGeolocation(page);
  await page.clock.install({ time: T0 });
});

const screen = (page: Page) => page.getByTestId('walking-screen');
const note = (page: Page) => page.getByTestId('bin-note');
const binButton = (page: Page) => page.getByTestId('bin-button');

async function openWalking(page: Page, withFix = true) {
  await page.goto('/');
  await page.evaluate(
    ({ loop: l, first, path }) => {
      // The phone knows where it was (so the walk starts); no fix has arrived yet when `withFix` is off.
      window.__geo.set(first);
      const state = { usr: { loopId: l.id, loop: l }, key: 'e2e-bin', idx: 1 };
      history.pushState(state, '', path);
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    },
    { loop, first: HERE, path: WALKING_PATH },
  );
  await expect(screen(page)).toHaveAttribute('data-status', 'recording');
  if (withFix) {
    await page.evaluate((f) => window.__geo.emit({ ...f, t: Date.now() }), HERE);
    await expect(screen(page)).toHaveAttribute('data-fix-count', /^[1-9]/);
  }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  const task = process.env.EVIDENCE_TASK;
  if (!task) return;
  const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
  await mkdir(dir, { recursive: true });
  const body = await page.screenshot();
  const file = `${name}--${testInfo.project.name}.png`;
  await writeFile(path.join(dir, file), body);
  await testInfo.attach(file, { body, contentType: 'image/png' });
}

async function noAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).disableRules(['region']).analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`),
  ).toEqual([]);
}

const DOG_AND_PLAIN: Pins = [
  { id: 'osm:n1', type: 'bin', at: m(40, 0) },
  { id: 'osm:n2', type: 'dog_bin', at: m(127, 127) },
  { id: 'osm:n3', type: 'dog_bin', at: m(-900, 0) },
  { id: 'osm:n4', type: 'water', at: m(10, 10) },
];

// Holds frames of the note's entrance and exit (M3): the app's real motion, not the e2e suite's
// fast motion (e2e/storage.ts).
test.describe('with real motion', () => {
  test.use({ storageState: realMotion });

  test('Bin shows the nearest dog bin, not a nearer plain bin: distance, direction and a line', async ({
    page,
  }, testInfo) => {
    const seen = await stubData(page, DOG_AND_PLAIN);
    await openWalking(page);
    await expect(binButton(page)).toHaveText(binStrings.button);
    // M3: the words fade in and rise; a frame 100 ms in, held by the page.
    await holdFrames(page, '[data-testid=bin-note] .ol-presence', 100);
    await binButton(page).click();
    await held(page);
    await expect(note(page)).toHaveAttribute('data-bin-status', 'found');
    expect(
      await note(page)
        .locator('.ol-presence-inner')
        .evaluate((n) => Number(getComputedStyle(n).opacity)),
    ).toBeLessThan(1);
    await shot(page, testInfo, 'bin-mid-enter');
    await releaseFrames(page);
    await settled(note(page));
    await expect(note(page)).toHaveAttribute('data-bin-id', 'osm:n2');
    await expect(note(page)).toContainText('Dog bin');
    await expect(note(page)).toContainText('north-east');
    const metres = Number(await note(page).getAttribute('data-bin-distance'));
    expect(metres).toBeGreaterThan(170);
    expect(metres).toBeLessThan(190);
    await expect(binButton(page)).toHaveText(binStrings.hide);
    await settled(note(page));
    await shot(page, testInfo, 'bin-found');
    await noAxeViolations(page);

    // Hiding: the words fade while their space closes (a frame 80 ms in), then the note is empty.
    await holdFrames(page, '[data-testid=bin-note] .ol-presence', 80);
    await binButton(page).click();
    await held(page);
    await expect(note(page)).toHaveAttribute('data-bin-status', 'idle');
    await expect(note(page)).toContainText('Dog bin');
    await expect(note(page).locator('.ol-presence')).toHaveAttribute('inert', '');
    await shot(page, testInfo, 'bin-mid-exit');
    await releaseFrames(page);
    await expect(note(page)).toBeEmpty();
    expect(seen.r2).toEqual([]);
    expect(seen.other).toEqual([]);
  });
});

/** Holds the page's clock (4 s ahead: a slow runner's round trips must not overtake it). */
const holdClock = async (page: Page) =>
  page.clock.pauseAt((await page.evaluate(() => Date.now())) + 4_000);

// Times the bin line's draw and fade: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.describe('with real motion', () => {
  test.use({ storageState: realMotion });

  test('the line to the bin draws towards it, and fades out on "Hide bin"', async ({
    page,
  }, testInfo) => {
    await stubData(page, DOG_AND_PLAIN);
    await openWalking(page);
    const map = page.getByTestId('walk-map');
    await expect(map).toHaveAttribute('data-connector-motion', 'settled');
    // Hold the page's clock: the line's frames are the clock's (M8), so they can be stepped.
    await holdClock(page);
    await binButton(page).click();
    await expect(note(page)).toHaveAttribute('data-bin-status', 'found');
    await expect(map).toHaveAttribute('data-connector-motion', 'entering');
    await page.clock.runFor(300);
    await expect(map).toHaveAttribute('data-connector-motion', 'entering');
    await shot(page, testInfo, 'bin-line-drawing');
    await page.clock.runFor(400);
    await expect(map).toHaveAttribute('data-connector-motion', 'settled');
    await shot(page, testInfo, 'bin-line-drawn');

    await binButton(page).click();
    await expect(map).toHaveAttribute('data-connector-motion', 'exiting');
    await page.clock.runFor(100);
    await expect(map).toHaveAttribute('data-connector-motion', 'exiting');
    await shot(page, testInfo, 'bin-line-fading');
    await page.clock.runFor(200);
    await expect(map).toHaveAttribute('data-connector-motion', 'settled');
    await expect(note(page)).toHaveAttribute('data-bin-status', 'idle');
  });
});

test('reduced motion: the line to the bin fades in whole, and out', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubData(page, DOG_AND_PLAIN);
  await openWalking(page);
  const map = page.getByTestId('walk-map');
  await holdClock(page);
  await binButton(page).click();
  await expect(map).toHaveAttribute('data-connector-motion', 'entering');
  await page.clock.runFor(200);
  await expect(map).toHaveAttribute('data-connector-motion', 'settled');
  await binButton(page).click();
  await expect(map).toHaveAttribute('data-connector-motion', 'exiting');
  await page.clock.runFor(200);
  await expect(map).toHaveAttribute('data-connector-motion', 'settled');
});

test('with no dog bin mapped, the nearest plain bin stands in and says so', async ({ page }) => {
  await stubData(page, [{ id: 'osm:n1', type: 'bin', at: m(0, -300) }]);
  await openWalking(page);
  await binButton(page).click();
  await expect(note(page)).toHaveAttribute('data-bin-status', 'found');
  await expect(note(page)).toContainText('Nearest bin');
  await expect(note(page)).toContainText('south');
  await expect(note(page)).toContainText('No dog bin is mapped close by');
});

test('works offline once the area has been read', async ({ page, context }) => {
  await stubData(page, DOG_AND_PLAIN);
  await openWalking(page);
  // The area is read in the background as the walk goes; wait for it, then cut the network.
  await page.waitForTimeout(1500);
  await context.setOffline(true);
  await binButton(page).click();
  await expect(note(page)).toHaveAttribute('data-bin-status', 'found');
  await expect(note(page)).toContainText('Dog bin');
});

test('with no location, says so calmly', async ({ page }, testInfo) => {
  await stubData(page, DOG_AND_PLAIN);
  await openWalking(page, false);
  await binButton(page).click();
  await expect(note(page)).toHaveAttribute('data-bin-status', 'noLocation');
  await expect(note(page)).toHaveText(binStrings.noLocation);
  await settled(note(page));
  await shot(page, testInfo, 'bin-no-location');
  await noAxeViolations(page);
});

test('with nothing mapped nearby, says so and offers the OpenStreetMap editor at the place', async ({
  page,
}, testInfo) => {
  await stubData(page, [{ id: 'osm:n9', type: 'dog_bin', at: m(8000, 8000) }]);
  await openWalking(page);
  await binButton(page).click();
  await expect(note(page)).toHaveAttribute('data-bin-status', 'none');
  await expect(note(page)).toContainText(binStrings.none);
  const link = note(page).getByRole('link', { name: fixMapStrings.addBin });
  await expect(link).toHaveAttribute('href', osmEditUrl(HERE.lat, HERE.lng));
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await settled(note(page));
  await shot(page, testInfo, 'bin-none');
  await noAxeViolations(page);
});

test('the credits hold "Fix the map": how, the credit, and when it reaches everyone', async ({
  page,
}, testInfo) => {
  await stubData(page, DOG_AND_PLAIN);
  await openWalking(page);
  await page.getByTestId('credits-button').click();
  const help = page.getByTestId('fix-map');
  await expect(help).toContainText(fixMapStrings.title);
  await expect(help).toContainText(fixMapStrings.how);
  await expect(help).toContainText('next weekly build');
  await expect(page.getByTestId('credits-panel')).toContainText('OpenStreetMap');
  const link = help.getByTestId('fix-map-link');
  const href = await link.getAttribute('href');
  expect(href).toMatch(
    /^https:\/\/www\.openstreetmap\.org\/edit\?editor=id#map=19\/51\.4\d{3}\/-0\.1\d{3}$/,
  );
  await settled(page.getByTestId('credits-panel'));
  await shot(page, testInfo, 'fix-map-credits');
  await noAxeViolations(page);
});

for (const scale of [130, 200] as const) {
  test(`${scale}% text: Bin, its note and the credits stay whole and clear of Pause and End`, async ({
    page,
  }, testInfo) => {
    await stubData(page, DOG_AND_PLAIN);
    await openWalking(page);
    await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
    await binButton(page).click();
    await expect(note(page)).toHaveAttribute('data-bin-status', 'found');
    const end = page.getByRole('button', { name: 'End walk' });
    await expect(end).toBeInViewport();
    await expect(binButton(page)).toBeInViewport();
    // The note is whole inside the numbers' scroller (it scrolls into view), never over the buttons.
    await expect(async () => {
      const noteBox = (await note(page).boundingBox())!;
      const scrollerBox = (await note(page).locator('..').boundingBox())!;
      const endBox = (await end.boundingBox())!;
      expect(noteBox.y).toBeGreaterThanOrEqual(scrollerBox.y - 1);
      expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(
        scrollerBox.y + scrollerBox.height + 1,
      );
      expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(endBox.y + 1);
    }).toPass();
    // At 200% it wraps to two lines, and both are there, not one clipped line.
    if (scale === 200) {
      const lineHeight = await note(page).evaluate((el) =>
        parseFloat(getComputedStyle(el).lineHeight),
      );
      expect((await note(page).boundingBox())!.height).toBeGreaterThanOrEqual(lineHeight * 1.9);
    }
    await settled(note(page));
    await shot(page, testInfo, `bin-${scale}`);
    await page.getByTestId('credits-button').click();
    // At large text the panel scrolls inside the map; the link is one scroll away.
    await page.getByTestId('fix-map-link').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('fix-map-link')).toBeInViewport();
    await settled(page.getByTestId('credits-panel'));
    await shot(page, testInfo, `fix-map-${scale}`);
  });
}

// Evidence only: the same screens in the dark theme (the dark project doesn't run this spec).
for (const scale of [100, 130, 200] as const) {
  test(`evidence: dark theme at ${scale}% text`, async ({ page }, testInfo) => {
    test.skip(!process.env.EVIDENCE_TASK || testInfo.project.name !== 'mobile-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await stubData(page, DOG_AND_PLAIN);
    await openWalking(page);
    if (scale !== 100)
      await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
    await binButton(page).click();
    await expect(note(page)).toHaveAttribute('data-bin-status', 'found');
    await settled(note(page));
    await shot(page, testInfo, `dark-bin-${scale}`);
    await page.getByTestId('credits-button').click();
    await settled(page.getByTestId('credits-panel'));
    await shot(page, testInfo, `dark-fix-map-${scale}`);
  });
}
