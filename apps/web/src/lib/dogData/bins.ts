// Bins near a place, from the pins archive's tiles, for "Bin" on the walking screen.
//
// The map draws dog bins but not plain bins, and `loadDogData` keeps only the dog pins, so this
// reads the nine z14 tiles round the walker itself (about 1.4 km each way or more at UK
// latitudes) with the same PMTiles reader. Decoded tiles are kept in memory, so a walk that has
// read its area once still answers with no signal. It never throws: a tile that can't be read is
// reported (`complete: false`), and the screen says so calmly.
import {
  binsFromTile,
  gunzip,
  isGzip,
  LruCache,
  lngLatToTile,
  tileKey,
  type BBox,
  type Pin,
  type Position,
  type TileId,
} from '@offlead/core';
import type { DogDataUrls } from './config';
import { pmtilesSource, type TileSource } from './load';

const READ_ZOOM = 14;
const CACHE_TILES = 64;

/** One tile's bins, or null when the tile could not be read (so it is tried again next time). */
const tiles = new LruCache<string, Pin[]>(CACHE_TILES);

export interface BinsNear {
  bins: Pin[];
  /** Every tile round the place was read (or is not in the archive); false when some failed. */
  complete: boolean;
}

/** The z14 tile of the place and the eight round it. */
export function tilesAround(at: Position, zoom = READ_ZOOM): TileId[] {
  const centre = lngLatToTile(at[0], at[1], zoom);
  const n = 2 ** zoom;
  const out: TileId[] = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const y = centre.y + dy;
      if (y < 0 || y >= n) continue;
      out.push({ z: zoom, x: (((centre.x + dx) % n) + n) % n, y });
    }
  return out;
}

const intersects = (a: BBox, b: BBox) =>
  a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export function clearBinCache(): void {
  tiles.clear();
}

export async function loadBinsNear(
  at: Position,
  urls: DogDataUrls | null,
  open: (url: string) => Promise<TileSource> = pmtilesSource,
): Promise<BinsNear> {
  if (!urls) return { bins: [], complete: true };
  const ids = tilesAround(at);
  // Everything in memory already: no archive, no network.
  const keys = ids.map((tile) => `${urls.pins}|${tileKey(tile)}`);
  if (keys.every((key) => tiles.get(key))) {
    return { bins: keys.flatMap((key) => tiles.get(key) ?? []), complete: true };
  }
  let source: TileSource;
  let bounds: BBox | undefined;
  try {
    source = await open(urls.pins);
    bounds = (await source.header()).bounds;
  } catch {
    // Nothing read yet, and no way to: keep what the cache holds.
    return { bins: keys.flatMap((key) => tiles.get(key) ?? []), complete: false };
  }
  const here: BBox = [at[0], at[1], at[0], at[1]];
  // Outside the archive's bounds (abroad, for a Great Britain build): nothing is mapped.
  if (!intersects(here, bounds)) return { bins: [], complete: true };
  let complete = true;
  const parts = await Promise.all(
    ids.map(async (tile, i) => {
      const key = keys[i]!;
      const cached = tiles.get(key);
      if (cached) return cached;
      try {
        let data = await source.tile(tile.z, tile.x, tile.y);
        if (!data || data.length === 0) {
          tiles.set(key, []);
          return [];
        }
        if (isGzip(data)) data = await gunzip(data);
        const bins = binsFromTile(data, tile);
        tiles.set(key, bins);
        return bins;
      } catch {
        complete = false;
        return [];
      }
    }),
  );
  const seen = new Set<string>();
  const bins = parts.flat().filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
  return { bins, complete };
}
