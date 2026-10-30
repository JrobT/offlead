import { lngLatToTile, type BBox } from '@offlead/core';
import { encodeMvtTile } from '@offlead/core/mvt';
import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearBinCache, loadBinsNear, tilesAround } from './bins';
import type { DogDataUrls } from './config';
import type { TileSource } from './load';

beforeEach(() => clearBinCache());

// Clapham Common, London.
const AT: [number, number] = [-0.1475, 51.4588];
const URLS: DogDataUrls = {
  pins: 'https://data.test/pins-gb.pmtiles',
  green: 'https://data.test/green-gb.pmtiles',
  access: 'https://data.test/access-gb.pmtiles',
  host: 'data.test',
};
const GB: BBox = [-8, 49, 2, 61];

/** One tile holding pins: [id, type, at] each (all in the tile of the first). */
function tileWith(...pins: [id: string, type: string, at: [number, number]][]) {
  const tile = lngLatToTile(pins[0]![2][0], pins[0]![2][1], 14);
  return {
    key: `14/${tile.x}/${tile.y}`,
    data: gzipSync(
      encodeMvtTile(tile, {
        pins: pins.map(([id, type, at]) => ({
          geometry: { type: 'Point' as const, coordinates: at },
          properties: { id, type },
        })),
      }),
    ),
  };
}

function source(tiles: Map<string, Uint8Array>, calls: { tile: number }, failing = false) {
  return async (): Promise<TileSource> => ({
    async header() {
      return { bounds: GB, maxZoom: 14 };
    },
    async tile(z, x, y) {
      calls.tile++;
      if (failing) throw new Error('offline');
      return tiles.get(`${z}/${x}/${y}`);
    },
  });
}

describe('tilesAround', () => {
  it('is the z14 tile of the place and the eight round it', () => {
    const ids = tilesAround(AT);
    const centre = lngLatToTile(AT[0], AT[1], 14);
    expect(ids).toHaveLength(9);
    expect(ids).toContainEqual(centre);
    expect(ids.every((t) => Math.abs(t.x - centre.x) <= 1 && Math.abs(t.y - centre.y) <= 1)).toBe(
      true,
    );
  });
});

describe('loadBinsNear', () => {
  const near: [number, number] = [AT[0] + 0.001, AT[1] + 0.001];
  const east: [number, number] = [AT[0] + 0.03, AT[1]];

  it('reads dog bins and plain bins from the tiles round the place, and nothing else', async () => {
    const a = tileWith(
      ['osm:n1', 'dog_bin', near],
      ['osm:n3', 'water', [near[0] + 0.0001, near[1]]],
    );
    const b = tileWith(['osm:n2', 'bin', east]);
    const tiles = new Map([a, b].map((t) => [t.key, t.data]));
    const result = await loadBinsNear(AT, URLS, source(tiles, { tile: 0 }));
    expect(result.complete).toBe(true);
    expect(result.bins.map((p) => p.id).sort()).toEqual(['osm:n1', 'osm:n2']);
  });

  it('answers from memory once read: no archive and no network', async () => {
    const a = tileWith(['osm:n1', 'dog_bin', near]);
    const calls = { tile: 0 };
    await loadBinsNear(AT, URLS, source(new Map([[a.key, a.data]]), calls));
    const reads = calls.tile;
    const offline = async (): Promise<TileSource> => {
      throw new Error('offline');
    };
    const again = await loadBinsNear(AT, URLS, offline);
    expect(again.bins.map((p) => p.id)).toEqual(['osm:n1']);
    expect(again.complete).toBe(true);
    expect(calls.tile).toBe(reads);
  });

  it('says it is incomplete, and never throws, when nothing can be read', async () => {
    const result = await loadBinsNear(AT, URLS, source(new Map(), { tile: 0 }, true));
    expect(result).toEqual({ bins: [], complete: false });
    const none = await loadBinsNear(AT, URLS, async () => {
      throw new Error('no archive');
    });
    expect(none).toEqual({ bins: [], complete: false });
  });

  it('has nothing to read without a data base, or outside the archive', async () => {
    expect(await loadBinsNear(AT, null)).toEqual({ bins: [], complete: true });
    const paris = await loadBinsNear([2.35, 48.85], URLS, source(new Map(), { tile: 0 }));
    expect(paris).toEqual({ bins: [], complete: true });
  });
});
