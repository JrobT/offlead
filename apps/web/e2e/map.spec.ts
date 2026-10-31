// T8: the map component, on /dev/map. Needs the T7 dev-page registry (or, until
// it lands, a route for /dev/map in main.tsx).
//
// By default the basemap tiles are stubbed from the London fixture tiles, so the
// run is offline and deterministic. MAP_LIVE=1 uses the real OpenFreeMap; the
// evidence screenshots are taken that way.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { lineLengthMeters } from '@offlead/core';
import { routeDrawDuration } from '../src/lib/map/motion';
import {
  blockOpenFreeMap,
  contrast,
  FALLBACK_PATH,
  hexToRgb,
  mapEvidence,
  near,
  observedColour,
  pauseClock,
  SNAPSHOT_STEP_MS,
  snapshot,
  snapshotOnClock,
  stubBasemap,
  type SamplePoint,
  stubPmtiles,
  waitForIdle,
  type RGB,
} from './map-support';
import { realMotion } from './storage';

const fixtureDir = path.resolve(import.meta.dirname, '../../../packages/core/test-fixtures');
const loops = JSON.parse(readFileSync(path.join(fixtureDir, 'loops.json'), 'utf8')) as {
  claphamCommon: { coordinates: [number, number][] };
};
const clapham = loops.claphamCommon.coordinates;
/** The vertex nearest a given fraction of the way along the loop, by distance (what `line-progress` measures). */
const cumulative = clapham.reduce<number[]>((acc, [lng, lat], i) => {
  if (i === 0) return [0];
  const [pl, pa] = clapham[i - 1] as [number, number];
  const dx = (lng - pl) * Math.cos((lat * Math.PI) / 180);
  return [...acc, (acc[i - 1] as number) + Math.hypot(dx, lat - pa)];
}, []);
const vertex = (fraction: number) => {
  const target = (cumulative[cumulative.length - 1] as number) * fraction;
  const i = cumulative.findIndex((d) => d >= target);
  return clapham[Math.max(i, 0)] as [number, number];
};

const ATTRIBUTION = '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles';

const isDark = (testInfo: TestInfo) => testInfo.project.name.includes('dark');
const isReduced = (testInfo: TestInfo) => testInfo.project.name === 'mobile-reduced-motion';

interface Palette {
  route: RGB;
  casing: RGB;
  primary: RGB;
  park: RGB;
  wood: RGB;
  land: RGB;
  water: RGB;
}

/** The tokens in force right now, read from the page's CSS variables. */
async function palette(page: Page): Promise<Palette> {
  const v = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    const get = (n: string) => s.getPropertyValue(n).trim();
    return {
      route: get('--ol-route'),
      casing: get('--ol-route-casing'),
      primary: get('--ol-primary'),
      park: get('--ol-map-park'),
      wood: get('--ol-map-wood'),
      land: get('--ol-map-land'),
      water: get('--ol-map-water'),
    };
  });
  return {
    route: hexToRgb(v.route),
    casing: hexToRgb(v.casing),
    primary: hexToRgb(v.primary),
    park: hexToRgb(v.park),
    wood: hexToRgb(v.wood),
    land: hexToRgb(v.land),
    water: hexToRgb(v.water),
  };
}

function parseColour(css: string): RGB {
  const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) throw new Error(`Not an rgb colour: ${css}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

async function openMap(page: Page, query = '') {
  await page.goto(`/dev/map?capture=1${query}`);
  const map = page.getByTestId('walk-map');
  await expect(map).toHaveAttribute('data-map-loaded', 'true', { timeout: 20_000 });
  await expect(map).toHaveAttribute('data-route-state', 'drawn', { timeout: 20_000 });
  await waitForIdle(page);
  await page.evaluate(() => document.fonts.ready);
  return map;
}

test.beforeEach(async ({ page }) => {
  await stubBasemap(page);
});

// One page load for everything that only reads the loaded map: on CI's 2 vCPUs each load of the
// software-rendered map costs seconds of CPU, and these six checks used to load it six times. Each
// check is a step, so a failure still names it.
test('the map renders in this theme with the route on it, reads well, is DESIGN.md sized, shows its credits, talks only to OpenFreeMap and has no axe violations', async ({
  page,
}, testInfo) => {
  const hosts = new Set<string>();
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http')) hosts.add(url.host);
  });
  const map = await openMap(page);
  await test.step('the map renders in this theme, with the route on it', async () => {
    await expect(map).toHaveAttribute('data-theme-resolved', isDark(testInfo) ? 'dark' : 'light');
    await expect(map).toHaveAttribute('data-basemap', 'primary');
    await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();

    const colours = await palette(page);
    const snap = await snapshot(page, [vertex(0.25), vertex(0.5), vertex(0.75)]);
    for (const [i, pixel] of snap.points.entries()) {
      expect(near(pixel, colours.route), `route pixel ${i}: ${pixel}`).toBe(true);
    }

    // The land is the DESIGN.md `map-land`, and park green shows too.
    expect(observedColour(snap.histogram, colours.land, 2), 'map-land is on screen').not.toBeNull();
    expect(observedColour(snap.histogram, colours.park, 2), 'map-park is on screen').not.toBeNull();
    // A dark theme is dark: the most common colour on the canvas is dark.
    const [common] = Object.entries(snap.histogram).sort((a, b) => b[1] - a[1]);
    const modal = (common?.[0] ?? '').split(',').map(Number) as RGB;
    if (isDark(testInfo))
      expect(
        modal.every((c) => c < 80),
        `modal ${modal}`,
      ).toBe(true);
    else
      expect(
        modal.every((c) => c > 180),
        `modal ${modal}`,
      ).toBe(true);

    await mapEvidence(page, testInfo, 'map');
  });
  await test.step('the route reads against park, wood, land and water: at least 3:1, by sampling pixels', async () => {
    const colours = await palette(page);
    const snap = await snapshot(page, [vertex(0.4)]);
    const route = snap.points[0] as RGB;
    expect(near(route, colours.route)).toBe(true);

    // The colour each surface actually has on screen (the most common pixel near its token).
    const surfaces = [
      ['park', colours.park],
      ['wood', colours.wood],
      ['land', colours.land],
      ['water', colours.water],
    ] as const;
    const hex = (c: RGB) => `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
    const rows: string[] = [];
    for (const [name, token] of surfaces) {
      const seen = observedColour(snap.histogram, token, 2);
      // Park, land and water are always in view of the fixture loop; wood may not be.
      if (!seen) {
        expect(name, `${name} is on screen`).toBe('wood');
        continue;
      }
      const ratio = contrast(route, seen);
      rows.push(
        `${testInfo.project.name},route over ${name},${hex(route)},${hex(seen)},${ratio.toFixed(2)}`,
      );
      expect(ratio, `route over ${name}`).toBeGreaterThanOrEqual(3);
    }
    expect(rows.length).toBeGreaterThanOrEqual(3);

    const task = process.env.EVIDENCE_TASK;
    if (task) {
      const dir = path.resolve(import.meta.dirname, '../../../docs/evidence', task);
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, `contrast--${testInfo.project.name}.csv`),
        `${rows.join('\n')}\n`,
      );
    }
  });
  await test.step('the route layers are the DESIGN.md sizes', async () => {
    const colours = await palette(page);
    const layers = await page.evaluate(() => {
      const map = (
        window as unknown as {
          __walkMap: {
            map: {
              getPaintProperty(l: string, p: string): unknown;
              getLayoutProperty(l: string, p: string): unknown;
            };
          };
        }
      ).__walkMap.map;
      const get = (l: string, p: string) => map.getPaintProperty(l, p);
      return {
        casing: get('offlead-route-casing', 'line-width'),
        line: get('offlead-route-line', 'line-width'),
        cap: map.getLayoutProperty('offlead-route-line', 'line-cap'),
        join: map.getLayoutProperty('offlead-route-line', 'line-join'),
        casingCap: map.getLayoutProperty('offlead-route-casing', 'line-cap'),
        dot: get('offlead-route-end-dot', 'circle-radius'),
        dotColour: get('offlead-route-end-dot', 'circle-color'),
        dotCasing: get('offlead-route-end-casing', 'circle-radius'),
        track: get('offlead-track-line', 'line-width'),
        trackColour: get('offlead-track-line', 'line-color'),
      };
    });
    expect(layers).toMatchObject({
      casing: 9,
      line: 5,
      cap: 'round',
      join: 'round',
      casingCap: 'round',
      dot: 6,
      dotCasing: 8.5,
      track: 4,
    });
    expect(near(hexToRgb(String(layers.dotColour)), colours.primary, 0)).toBe(true);
    expect(near(hexToRgb(String(layers.trackColour)), colours.primary, 0)).toBe(true);
  });
  await test.step('the credit line is always visible', async () => {
    const credits = page.getByTestId('map-credits');
    await expect(credits).toBeVisible();
    await expect(credits).toHaveText(ATTRIBUTION);
    // Real links, not a collapsed "i" button.
    await expect(credits.getByRole('link')).toHaveCount(3);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toHaveCount(0);
    const box = await credits.boundingBox();
    const viewport = page.viewportSize();
    expect(box && viewport && box.y + box.height <= viewport.height).toBe(true);
  });
  await test.step('the map only talks to OpenFreeMap and its own origin', async () => {
    await openMap(page);
    const own = new URL(testInfo.project.use.baseURL ?? 'http://localhost').host;
    expect([...hosts].filter((h) => h !== own && h !== 'tiles.openfreemap.org')).toEqual([]);
    expect(hosts.has('tiles.openfreemap.org')).toBe(true);
  });
  await test.step('the page chrome has no axe violations', async () => {
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });
});

// Times the route draw on the page clock: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.describe('with real motion', () => {
  test.use({ storageState: realMotion });

  test('the route draws over time, or at once with reduced motion', async ({ page }, testInfo) => {
    // The clock is the page's own (see pauseClock): the draw lasts exactly as long as the app
    // says, however slowly this machine paints frames.
    await page.clock.install();
    await openMap(page);
    const colours = await palette(page);
    const early = vertex(0.05);
    const late = vertex(0.9);
    const map = page.getByTestId('walk-map');
    await pauseClock(page);
    const replay = () =>
      page.evaluate(() =>
        (window as unknown as { __walkMap: { replayDraw(): void } }).__walkMap.replayDraw(),
      );

    if (isReduced(testInfo)) {
      // Replay: the route is complete straight away, with no frame in between. A
      // MutationObserver sees every route-state change, so a "drawing" phase cannot be missed.
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="walk-map"]') as HTMLElement;
        const w = window as unknown as { __states: string[] };
        w.__states = [];
        new MutationObserver(() => w.__states.push(el.dataset.routeState ?? '')).observe(el, {
          attributes: true,
          attributeFilter: ['data-route-state'],
        });
      });
      await replay();
      await page.clock.fastForward(300);
      await expect(map).toHaveAttribute('data-route-state', 'drawn');
      const states = await page.evaluate(
        () => (window as unknown as { __states: string[] }).__states,
      );
      expect(states).not.toContain('drawing');
      const snap = await snapshotOnClock(page, [early, late]);
      expect(near(snap.points[0] as RGB, colours.route)).toBe(true);
      expect(near(snap.points[1] as RGB, colours.route)).toBe(true);
      return;
    }

    // Replay: the draw is under way (the clock is paused, so it cannot be over yet) ...
    await replay();
    await expect(map).toHaveAttribute('data-route-state', 'drawing');
    // ... and 0.4 s in, the start is drawn and the end is not.
    await page.clock.fastForward(400);
    const mid = await snapshotOnClock(page, [early, late]);
    expect(near(mid.points[0] as RGB, colours.route), `early ${mid.points[0]}`).toBe(true);
    expect(near(mid.points[1] as RGB, colours.route), `late ${mid.points[1]}`).toBe(false);

    // It lasts as long as DESIGN.md gives this loop's length (1.2 s at 1 km, 1.6 s at 3 km):
    // still drawing 20 ms short of that, drawn 20 ms after.
    const duration = routeDrawDuration(lineLengthMeters(clapham));
    expect(duration, 'DESIGN.md dur-route: 1.2 to 2.0 s').toBeGreaterThanOrEqual(1200);
    expect(duration, 'DESIGN.md dur-route: 1.2 to 2.0 s').toBeLessThanOrEqual(2000);
    await page.clock.fastForward(duration - 400 - SNAPSHOT_STEP_MS - 20);
    await expect(map).toHaveAttribute('data-route-state', 'drawing');
    await page.clock.fastForward(40);
    await expect(map).toHaveAttribute('data-route-state', 'drawn');
    const done = await snapshotOnClock(page, [late]);
    expect(near(done.points[0] as RGB, colours.route)).toBe(true);
  });
});

test('while walking: walked 5 px full, remaining 3 px at 65%, and a position dot', async ({
  page,
}, testInfo) => {
  await openMap(page);
  const colours = await palette(page);
  await page.getByRole('button', { name: 'Walked part' }).click();
  await page.getByRole('slider', { name: /Walked/ }).fill('30');
  await waitForIdle(page);
  await mapEvidence(page, testInfo, 'map-walked');

  // Measure on a straight line, where "30% along" is unambiguous (the fixture loop
  // retraces some streets, so a pixel can lie under two parts of it).
  const from: [number, number] = [-0.155, 51.4625];
  const span = 0.01;
  await page.evaluate(
    ([lng, lat, width]) => {
      const handle = (
        window as unknown as {
          __walkMap: {
            setRoute(l: unknown, o: unknown): void;
            setPosition(p: unknown): void;
            fitLine(l: unknown): void;
          };
        }
      ).__walkMap;
      const line = [
        [lng, lat],
        [(lng as number) + (width as number) / 2, lat],
        [(lng as number) + (width as number), lat],
      ];
      handle.setRoute(line, { animate: false });
      handle.setPosition([(lng as number) + (width as number) * 0.3, lat]);
      handle.fitLine(line);
    },
    [from[0], from[1], span],
  );
  await waitForIdle(page);
  const [lng0, lat0] = from;
  const along = (f: number, dx = 0, dy = 0): SamplePoint => [lng0 + span * f, lat0, dx, dy];
  const snap = await snapshot(page, [
    along(0.15), // walked, on the line
    along(0.15, 0, 1), // walked, 1 px off the centre: inside a 5 px line
    along(0.6), // remaining, on the line
    along(0.6, 0, 2.5), // remaining, 2.5 px off the centre: outside a 3 px line, on the casing
    along(0.3), // the position dot, centre
    along(0.3, 0, -7.5), // the position dot's casing ring (6 to 8.5 px out)
    along(0.9, 0, -7.5), // the same offset away from the dot: no ring
  ]);
  const [walked, walkedOff, remaining, remainingOff, dot, ring, noRing] = snap.points as RGB[];

  expect(near(walked!, colours.route), `walked ${walked}`).toBe(true);
  expect(near(walkedOff!, colours.route), `walked, off-centre ${walkedOff}`).toBe(true);

  // The remaining loop: 65% route over the casing underneath, and thinner (raised from 45% for contrast, a11y S2).
  const expected = colours.route.map(
    (c, i) => 0.65 * c + 0.35 * (colours.casing[i] as number),
  ) as RGB;
  expect(near(remaining!, expected, 6), `remaining ${remaining}, expected ${expected}`).toBe(true);
  expect(near(remainingOff!, colours.route), 'the remaining line is thinner than 5 px').toBe(false);
  expect(near(remainingOff!, expected, 6), 'and thinner than 3 px').toBe(false);

  // The boundary reads at a glance: the walked and remaining colours differ clearly.
  const boundary = contrast(walked!, remaining!);
  expect(boundary, `walked vs remaining ${boundary.toFixed(2)}:1`).toBeGreaterThanOrEqual(1.5);
  testInfo.annotations.push({
    type: 'walked-vs-remaining',
    description: `${boundary.toFixed(2)}:1`,
  });

  // The position dot: route colour in the middle, a route-casing ring around it.
  expect(near(dot!, colours.route), `dot ${dot}`).toBe(true);
  expect(near(ring!, colours.casing, 1), `ring ${ring}`).toBe(true);
  expect(near(noRing!, colours.casing, 1), 'the ring is only around the dot').toBe(false);
});

test('the theme toggle restyles the map and keeps the route', async ({ page }, testInfo) => {
  const map = await openMap(page);
  const theme = page.getByRole('radiogroup', { name: 'Theme' });

  for (const next of ['Dark', 'Light'] as const) {
    await theme.getByText(next, { exact: true }).click();
    await expect(map).toHaveAttribute('data-theme-resolved', next.toLowerCase());
    await expect(map).toHaveAttribute('data-map-loaded', 'true');
    await expect(map).toHaveAttribute('data-route-state', 'drawn');
    await waitForIdle(page);
    const colours = await palette(page);
    const snap = await snapshot(page, [vertex(0.5)]);
    expect(near(snap.points[0] as RGB, colours.route), `${next} route ${snap.points[0]}`).toBe(
      true,
    );
    expect(observedColour(snap.histogram, colours.land, 2), `${next} land`).not.toBeNull();
    // Dark and light really differ.
    const [common] = Object.entries(snap.histogram).sort((a, b) => b[1] - a[1]);
    const modal = (common?.[0] ?? '').split(',').map(Number);
    expect(modal.every((c) => c < 80)).toBe(next === 'Dark');
    await mapEvidence(page, testInfo, `map-toggled-${next.toLowerCase()}`);
  }
});

// Times the fly on the page clock: the app's real motion, not the e2e suite's fast motion (e2e/storage.ts).
test.describe('with real motion', () => {
  test.use({ storageState: realMotion });

  test('the map flies to a loop over 600 ms, or jumps with reduced motion', async ({
    page,
  }, testInfo) => {
    // On the page's own clock (see pauseClock), so a slow renderer cannot stretch the fly.
    await page.clock.install();
    await openMap(page);
    await pauseClock(page);
    await page.evaluate(() => {
      const w = window as unknown as {
        __walkMap: {
          map: { jumpTo(o: object): void; on(e: string, f: () => void): void };
          flyToLoop(): void;
        };
        __moves: string[];
      };
      const { map } = w.__walkMap;
      map.jumpTo({ center: [-0.3, 51.55], zoom: 11 });
      w.__moves = [];
      for (const event of ['movestart', 'moveend']) map.on(event, () => w.__moves.push(event));
      w.__walkMap.flyToLoop();
    });
    const moves = () => page.evaluate(() => (window as unknown as { __moves: string[] }).__moves);
    if (isReduced(testInfo)) {
      // A jump: there and done before any time has passed.
      expect(await moves()).toEqual(['movestart', 'moveend']);
    } else {
      // 600 ms: still flying 5 ms short of that, landed 20 ms after.
      await page.clock.fastForward(595);
      expect(await moves()).toEqual(['movestart']);
      await page.clock.fastForward(25);
      expect(await moves()).toEqual(['movestart', 'moveend']);
    }
    const lat = await page.evaluate(
      () =>
        (
          window as unknown as { __walkMap: { map: { getCenter(): { lat: number } } } }
        ).__walkMap.map.getCenter().lat,
    );
    // Clapham Common is at about 51.46 N.
    expect(lat).toBeGreaterThan(51.45);
    expect(lat).toBeLessThan(51.47);
  });
});

test('the canvas is one named landmark with a visible focus ring', async ({ page }) => {
  await openMap(page);
  // MapLibre's canvas is the region; the wrapper adds no second one.
  const regions = page.getByRole('region', { name: 'Fixture loop map' });
  await expect(regions).toHaveCount(1);
  await expect(page.locator('[role="region"]')).toHaveCount(1);

  // Tab from the top of the page until the canvas has focus (as a keyboard user would).
  await page.locator('canvas.maplibregl-canvas').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('canvas.maplibregl-canvas')).toBeFocused();
  const ring = await page.locator('canvas.maplibregl-canvas').evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      width: cs.outlineWidth,
      style: cs.outlineStyle,
      offset: cs.outlineOffset,
      colour: cs.outlineColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--ol-accent').trim(),
    };
  });
  expect(ring.style).toBe('solid');
  expect(ring.width).toBe('2px');
  expect(parseFloat(ring.offset)).toBeLessThan(0);
  expect(near(parseColour(ring.colour), hexToRgb(ring.accent), 1)).toBe(true);

  // Arrow keys pan the map; rotation by keyboard is off.
  const camera = () =>
    page.evaluate(() => {
      const m = (
        window as unknown as {
          __walkMap: {
            map: { getCenter(): { lng: number }; getBearing(): number; isMoving(): boolean };
          };
        }
      ).__walkMap.map;
      return { lng: m.getCenter().lng, bearing: m.getBearing(), moving: m.isMoving() };
    });
  const before = await camera();
  await page.keyboard.press('ArrowRight');
  // The pan is animated: wait for it to start and finish, however many frames that takes.
  await page.waitForFunction(
    (lng) =>
      (
        window as unknown as { __walkMap: { map: { getCenter(): { lng: number } } } }
      ).__walkMap.map.getCenter().lng > lng,
    before.lng,
  );
  await page.waitForFunction(
    () =>
      !(
        window as unknown as { __walkMap: { map: { isMoving(): boolean } } }
      ).__walkMap.map.isMoving(),
  );
  const moved = await camera();
  expect(moved.lng).toBeGreaterThan(before.lng);
  // Shift+Arrow would rotate, if rotation were on. MapLibre may still run a (no-change)
  // ease; wait until the camera has settled, however many frames that takes.
  await page.keyboard.press('Shift+ArrowRight');
  await waitForIdle(page);
  const after = await camera();
  expect(after.bearing).toBe(before.bearing);
});

test.describe('when OpenFreeMap is down', () => {
  test('switches to the PMTiles fallback, once', async ({ page }, testInfo) => {
    await blockOpenFreeMap(page);
    await stubPmtiles(page);
    const map = page.getByTestId('walk-map');
    const archive = new URL(FALLBACK_PATH, testInfo.project.use.baseURL).href;
    await page.goto(`/dev/map?capture=1&fallbackPmtiles=${encodeURIComponent(archive)}`);
    await expect(map).toHaveAttribute('data-basemap', 'fallback', { timeout: 20_000 });
    await expect(map).toHaveAttribute('data-route-state', 'drawn', { timeout: 20_000 });
    await waitForIdle(page);

    // The credit line changed with the basemap.
    await expect(page.getByTestId('map-credits')).toHaveText(
      '© OpenStreetMap contributors · Protomaps',
    );
    // The fallback really draws: park green and the route, on the fixture tiles.
    const colours = await palette(page);
    const snap = await snapshot(page, [vertex(0.5)]);
    expect(near(snap.points[0] as RGB, colours.route), `route ${snap.points[0]}`).toBe(true);
    expect(
      observedColour(snap.histogram, colours.park, 2),
      'park green from the PMTiles',
    ).not.toBeNull();
    await expect(page.getByTestId('basemap-status')).toHaveText('fallback');
    await mapEvidence(page, testInfo, 'map-fallback');
  });

  test('says "failed" when no fallback is configured, and keeps the route', async ({ page }) => {
    await blockOpenFreeMap(page);
    const map = page.getByTestId('walk-map');
    await page.goto('/dev/map?capture=1');
    await expect(map).toHaveAttribute('data-basemap', 'failed', { timeout: 20_000 });
    await expect(map).toHaveAttribute('data-route-state', 'drawn', { timeout: 20_000 });
    await expect(page.getByTestId('map-credits')).toHaveText(ATTRIBUTION);
  });
});

// A short run of the draw for the GIF in the evidence folder (run with -g "evidence:").
// The map is loaded and its tiles are in before the draw starts, and the clip's start
// time (seconds into the video) is written next to the video so ffmpeg can trim the lead-in.
test('evidence: the route draws itself', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-light', 'one clip is enough');
  test.skip(!process.env.EVIDENCE_TASK, 'evidence runs only');
  const started = Date.now();
  await openMap(page); // the first draw happens here, before the clip
  await page.waitForFunction(() => {
    const map = (
      window as unknown as { __walkMap?: { map: { loaded(): boolean; areTilesLoaded(): boolean } } }
    ).__walkMap?.map;
    return !!map && map.loaded() && map.areTilesLoaded();
  });
  await page.waitForTimeout(500);
  const leadIn = (Date.now() - started) / 1000;
  await writeFile(
    testInfo.outputPath('clip-start.txt'),
    `${Math.max(0, leadIn - 0.2).toFixed(2)}\n`,
  );
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Replay draw' }).click();
    await expect(page.getByTestId('walk-map')).toHaveAttribute('data-route-state', 'drawn', {
      timeout: 5000,
    });
    await page.waitForTimeout(900);
  }
});
