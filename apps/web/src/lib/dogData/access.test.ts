import { accessLandMetres, type BBox, type Line } from '@offlead/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAccessLand } from './access';
import type { DogDataUrls } from './config';
import { buildAccessArchive, rangeResponse } from './fixture';
import { clearDogDataCache, type TileSource } from './load';

beforeEach(() => clearDogDataCache());
afterEach(() => vi.unstubAllGlobals());

// Dartmoor, Devon: public open access land in England, where the test polygon is.
const AT: [number, number] = [-3.97, 50.58];
const near = (dx: number, dy: number): [number, number] => [
  AT[0] + dx / 71_000,
  AT[1] + dy / 111_195,
];
const BBOX: BBox = [AT[0] - 0.01, AT[1] - 0.01, AT[0] + 0.01, AT[1] + 0.01];
const URLS: DogDataUrls = {
  pins: 'https://data.test/dog/pins-gb.pmtiles',
  green: 'https://data.test/dog/green-gb.pmtiles',
  access: 'https://data.test/dog/access-gb.pmtiles',
  host: 'data.test',
};
const ring = [near(-300, -300), near(300, -300), near(300, 300), near(-300, 300), near(-300, -300)];

function stubFetch(archives: Record<string, Uint8Array>, requested: string[] = []) {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requested.push(url);
    const archive = archives[url];
    if (!archive) return new Response('not found', { status: 404 });
    const range = new Headers(init?.headers).get('range');
    const { status, headers, body } = rangeResponse(archive, range);
    return new Response(body.slice().buffer as ArrayBuffer, { status, headers });
  });
}

describe('loadAccessLand', () => {
  it('reads the polygons from a real PMTiles archive over range requests, and only that archive', async () => {
    const requested: string[] = [];
    stubFetch({ [URLS.access]: buildAccessArchive([{ ring }]) }, requested);
    const land = await loadAccessLand(BBOX, URLS);
    expect(land.length).toBeGreaterThan(0);
    expect(new Set(requested)).toEqual(new Set([URLS.access]));
    // A walk 600 m across it: the loop's line against what was read.
    const line: Line = [near(-450, 0), near(450, 0)];
    const metres = accessLandMetres(line, land);
    expect(metres).toBeGreaterThan(560);
    expect(metres).toBeLessThan(640);
  });

  it('finds no land where the archive has none, and outside its bounds reads no tile', async () => {
    stubFetch({ [URLS.access]: buildAccessArchive([{ ring }]) });
    // Centre London: inside GB's tiles' country but no polygon, and the archive's bounds do not reach it.
    const london: BBox = [-0.16, 51.45, -0.14, 51.47];
    expect(await loadAccessLand(london, URLS)).toEqual([]);
  });

  it('reads nothing without a base URL: no requests at all', async () => {
    const open = vi.fn();
    expect(await loadAccessLand(BBOX, null, { open })).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it('carries on without data when the archive or a tile fails (no banner, no claim)', async () => {
    const broken: TileSource = {
      header: async () => {
        throw new Error('offline');
      },
      tile: async () => undefined,
    };
    expect(await loadAccessLand(BBOX, URLS, { open: async () => broken })).toEqual([]);
    const badTile: TileSource = {
      header: async () => ({ bounds: [-8, 49, 2, 61], maxZoom: 11 }),
      tile: async () => {
        throw new Error('range failed');
      },
    };
    expect(await loadAccessLand(BBOX, URLS, { open: async () => badTile })).toEqual([]);
    expect(
      await loadAccessLand(BBOX, URLS, { open: () => Promise.reject(new Error('x')) }),
    ).toEqual([]);
  });

  it('reads at the archive’s own top zoom, not the pins’ z14', async () => {
    const zooms: number[] = [];
    const watcher: TileSource = {
      header: async () => ({ bounds: [-8, 49, 2, 61], maxZoom: 11 }),
      tile: async (z) => {
        zooms.push(z);
        return undefined;
      },
    };
    await loadAccessLand(BBOX, URLS, { open: async () => watcher });
    expect(zooms.length).toBeGreaterThan(0);
    expect(new Set(zooms)).toEqual(new Set([11]));
  });

  it('keeps decoded tiles, so the next loop over the same area reads nothing again', async () => {
    const archive = buildAccessArchive([{ ring }]);
    const requested: string[] = [];
    stubFetch({ [URLS.access]: archive }, requested);
    await loadAccessLand(BBOX, URLS);
    const first = requested.length;
    expect(first).toBeGreaterThan(0);
    await loadAccessLand(BBOX, URLS);
    // The reader keeps the header and directory; the tiles come from the cache.
    expect(requested.length).toBe(first);
  });

  it('rejects when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const open = async (): Promise<TileSource> => ({
      header: async () => ({ bounds: [-8, 49, 2, 61], maxZoom: 11 }),
      tile: async () => undefined,
    });
    await expect(loadAccessLand(BBOX, URLS, { open, signal: controller.signal })).rejects.toThrow(
      /abort/i,
    );
  });
});
