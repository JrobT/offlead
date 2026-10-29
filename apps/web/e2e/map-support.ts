// Shared helpers for map.spec.ts: a basemap that needs no network, a PMTiles
// fallback archive, and pixel sampling of the WebGL canvas.
import type { Page, TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildPmtiles } from '../src/lib/map/pmtiles-fixture';

export type RGB = [number, number, number];

const fixtureDir = path.resolve(import.meta.dirname, '../../../packages/core/test-fixtures');

/** MAP_LIVE=1 uses the real OpenFreeMap tiles (the evidence run); otherwise they are stubbed. */
export const useLiveTiles = process.env.MAP_LIVE === '1';

const CORS = { 'access-control-allow-origin': '*' };

/**
 * Serves OpenFreeMap's TileJSON and tiles from the z14 fixture tiles (London
 * only), so the e2e run is offline, fast and identical every time. Tiles we
 * don't have come back empty.
 */
export async function stubBasemap(page: Page): Promise<void> {
  if (useLiveTiles) return;
  await page.route('https://tiles.openfreemap.org/planet', (route) =>
    route.fulfill({
      headers: CORS,
      json: {
        tilejson: '3.0.0',
        tiles: ['https://tiles.openfreemap.org/planet/fixture/{z}/{x}/{y}.pbf'],
        minzoom: 0,
        maxzoom: 14,
      },
    }),
  );
  await page.route('https://tiles.openfreemap.org/planet/fixture/**', (route) => {
    const m = route
      .request()
      .url()
      .match(/\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
    const file = m ? path.join(fixtureDir, `${m[1]}-${m[2]}-${m[3]}.pbf.gz`) : '';
    if (file && existsSync(file)) {
      return route.fulfill({
        headers: { ...CORS, 'content-type': 'application/x-protobuf' },
        body: gunzipSync(readFileSync(file)),
      });
    }
    return route.fulfill({
      headers: CORS,
      contentType: 'application/x-protobuf',
      body: Buffer.alloc(0),
    });
  });
}

export const FALLBACK_PATH = '/__fixtures__/london.pmtiles';

/** Serves a PMTiles archive of the same fixture tiles, with HTTP range support. */
export async function stubPmtiles(page: Page): Promise<void> {
  const tiles = ['14-8185-5451', '14-8191-5450'].map((name) => {
    const [z, x, y] = name.split('-').map(Number) as [number, number, number];
    return { z, x, y, data: new Uint8Array(readFileSync(path.join(fixtureDir, `${name}.pbf.gz`))) };
  });
  const archive = Buffer.from(buildPmtiles(tiles));
  await page.route(`**${FALLBACK_PATH}`, (route) => {
    const range = route
      .request()
      .headers()
      ['range']?.match(/bytes=(\d+)-(\d*)/);
    if (!range) return route.fulfill({ status: 200, body: archive });
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : archive.length - 1, archive.length - 1);
    return route.fulfill({
      status: 206,
      headers: {
        'content-range': `bytes ${start}-${end}/${archive.length}`,
        'accept-ranges': 'bytes',
      },
      body: archive.subarray(start, end + 1),
    });
  });
}

/** Blocks the real OpenFreeMap, as an outage does. */
export async function blockOpenFreeMap(page: Page): Promise<void> {
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort('connectionrefused'));
}

// -- colour maths --------------------------------------------------------------

export function hexToRgb(hex: string): RGB {
  // A minifier may write #ffffff as #fff.
  const digits = hex.trim().replace('#', '');
  const n = parseInt(digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance([r, g, b]: RGB): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.x contrast ratio. */
export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export function near(a: ArrayLike<number>, b: ArrayLike<number>, tolerance = 3): boolean {
  return [0, 1, 2].every((i) => Math.abs((a[i] ?? 0) - (b[i] ?? 0)) <= tolerance);
}

// -- the map, from the page ----------------------------------------------------

interface WalkMapWindow {
  __walkMap?: {
    map: {
      project(lngLat: [number, number]): { x: number; y: number };
      getCanvas(): HTMLCanvasElement;
      once(event: string, fn: () => void): void;
      triggerRepaint(): void;
      loaded(): boolean;
      areTilesLoaded(): boolean;
    };
  };
}

export interface Snapshot {
  /** The colour under each requested [lng, lat]. */
  points: RGB[];
  /** Pixel counts by colour ("r,g,b"), sampled on a 6 px grid. */
  histogram: Record<string, number>;
}

/**
 * Reads the map canvas right after it renders (a WebGL canvas can't be read
 * later). `at` are [lng, lat] positions to sample; also returns a histogram of
 * the whole canvas.
 */
/** A [lng, lat] position, optionally with a [dx, dy] offset in CSS pixels from its screen point. */
export type SamplePoint = [number, number] | [number, number, number, number];

export async function snapshot(page: Page, at: SamplePoint[]): Promise<Snapshot> {
  return page.evaluate(async (positions) => {
    const w = window as unknown as WalkMapWindow;
    const map = w.__walkMap?.map;
    if (!map) throw new Error('No map on the page (is this /dev/map?)');
    return new Promise<Snapshot>((resolve) => {
      map.once('render', () => {
        const canvas = map.getCanvas();
        const copy = document.createElement('canvas');
        copy.width = canvas.width;
        copy.height = canvas.height;
        const ctx = copy.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('No 2D context');
        ctx.drawImage(canvas, 0, 0);
        const scale = canvas.width / canvas.clientWidth;
        const points = positions.map(([lng, lat, dx = 0, dy = 0]) => {
          const p = map.project([lng, lat]);
          const x = Math.round((p.x + dx) * scale);
          const y = Math.round((p.y + dy) * scale);
          const d = ctx.getImageData(x, y, 1, 1).data;
          return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0] as [number, number, number];
        });
        const all = ctx.getImageData(0, 0, copy.width, copy.height).data;
        const histogram: Record<string, number> = {};
        const step = 6;
        for (let y = 0; y < copy.height; y += step) {
          for (let x = 0; x < copy.width; x += step) {
            const i = (y * copy.width + x) * 4;
            const key = `${all[i]},${all[i + 1]},${all[i + 2]}`;
            histogram[key] = (histogram[key] ?? 0) + 1;
          }
        }
        resolve({ points, histogram });
      });
      map.triggerRepaint();
    });
  }, at);
}

/**
 * Resolves when every tile is loaded and the map has stopped moving, judged on a
 * frame rendered after this call. It forces one repaint and then checks at the end
 * of each frame, so it needs no "let it start loading first" pause: a source that
 * was just changed (`setData`, a new style) reports `loaded() === false` straight
 * away, however slow the renderer is.
 */
export async function waitForIdle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (
          window as unknown as {
            __walkMap?: {
              map: {
                loaded(): boolean;
                areTilesLoaded(): boolean;
                isMoving(): boolean;
                once(e: string, f: () => void): void;
                triggerRepaint(): void;
              };
            };
          }
        ).__walkMap?.map;
        if (!map) throw new Error('No map on the page');
        const check = () => {
          if (map.loaded() && map.areTilesLoaded() && !map.isMoving()) resolve();
          else map.once('render', check);
        };
        map.once('render', check);
        map.triggerRepaint();
      }),
  );
}

// -- a fake clock for the animation tests -----------------------------------------
//
// The route draw and the fly are timed by the page's own clock (performance.now and
// requestAnimationFrame). On a slow renderer a wall-clock window around them misses:
// the draw is over before Playwright's round trip arrives, a fly "takes" 3 s because
// frames are slow. So those tests install Playwright's fake clock before the page
// loads, pause it once the map is up, and move it themselves: the animation then lasts
// exactly as long as the app says, however slowly the frames are painted.
//
// Moves are `fastForward` jumps, not `runFor`: a jump gives the page one animation frame
// at the new time, where `runFor` would paint every 16 ms frame in between (a software-
// rendered map takes seconds over that, and the test would be slow for no gain).

/**
 * Call after `page.clock.install()` and once the page has loaded: time stops here. The
 * clock keeps running until then, so the stop time must still be ahead when the call
 * arrives, however long a loaded machine takes to deliver it: hence five minutes of margin
 * (jumping ahead fires the page's due timers once; nothing here waits on them).
 */
export async function pauseClock(page: Page): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 5 * 60_000);
}

/** How far `snapshotOnClock` moves the clock, so a test can account for it. */
export const SNAPSHOT_STEP_MS = 20;

/**
 * `snapshot` on a paused clock: the map renders in an animation frame, and a paused clock
 * gives it none, so the clock moves on by `SNAPSHOT_STEP_MS` (one frame) for it.
 */
export async function snapshotOnClock(page: Page, at: SamplePoint[]): Promise<Snapshot> {
  const taken = snapshot(page, at);
  await page.clock.fastForward(SNAPSHOT_STEP_MS);
  return taken;
}

/** The most common colour in a histogram within `tolerance` of `target`, or null. */
export function observedColour(
  histogram: Record<string, number>,
  target: RGB,
  tolerance = 10,
): RGB | null {
  let best: { rgb: RGB; count: number } | null = null;
  for (const [key, count] of Object.entries(histogram)) {
    const rgb = key.split(',').map(Number) as RGB;
    if (near(rgb, target, tolerance) && (!best || count > best.count)) best = { rgb, count };
  }
  return best?.rgb ?? null;
}

/**
 * Saves a viewport screenshot to docs/evidence/<EVIDENCE_TASK>/ and attaches it (only in an
 * evidence run: without EVIDENCE_TASK it does nothing). Not full-page: a full-page capture resizes the viewport, which
 * clears the WebGL canvas before it can redraw.
 */
export async function mapEvidence(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  // Pictures only in an evidence run: they are kept in docs/evidence/, and taking one on every
  // run costs seconds of software rendering on CI.
  if (!process.env.EVIDENCE_TASK) return;
  await page.waitForFunction(() => {
    const map = (
      window as unknown as { __walkMap?: { map: { loaded(): boolean; areTilesLoaded(): boolean } } }
    ).__walkMap?.map;
    return !!map && map.loaded() && map.areTilesLoaded();
  });
  await page.waitForTimeout(400);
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
