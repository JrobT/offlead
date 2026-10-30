// Reads dog pins, dog rules and green polygons from the PMTiles archives over HTTP range
// requests (the pmtiles library), for the tiles that cover an area, and decodes
// them with core. Tiles are kept in a small LRU so a shuffle or a top-up over
// the same area doesn't read them again.
//
// It never throws for a bad archive or a failed request: no dog data is a
// normal state (no config, outside Great Britain, offline), and loops still
// work without it. Only an abort rejects.
import {
  dogGreenFromTile,
  EMPTY_DOG_DATA,
  gunzip,
  isGzip,
  LruCache,
  mergeDogData,
  pinsArchiveFromTile,
  tileKey,
  tilesForBbox,
  type BBox,
  type DogData,
  type TileId,
} from '@offlead/core';
import type { PMTiles } from 'pmtiles';
import type { DogDataUrls } from './config';

/** Tiles read per call at most: a 20 km loop's area is about 16. */
const MAX_TILES = 64;
/** The pins archive stops at z14 and the green one reads well from there. */
const READ_ZOOM = 14;
const CACHE_TILES = 96;

export interface TileSource {
  /** The archive's bounds [minLng, minLat, maxLng, maxLat] and top zoom. */
  header(): Promise<{ bounds: BBox; maxZoom: number }>;
  /** One tile's bytes, uncompressed or gzipped; undefined when the archive has none. */
  tile(z: number, x: number, y: number, signal?: AbortSignal): Promise<Uint8Array | undefined>;
}

const archives = new Map<string, TileSource>();

/** A `TileSource` over a PMTiles archive at a URL (range requests, one reader per URL). */
export async function pmtilesSource(url: string): Promise<TileSource> {
  const existing = archives.get(url);
  if (existing) return existing;
  const { PMTiles } = await import('pmtiles');
  const archive: PMTiles = new PMTiles(url);
  const source: TileSource = {
    async header() {
      const h = await archive.getHeader();
      return { bounds: [h.minLon, h.minLat, h.maxLon, h.maxLat], maxZoom: h.maxZoom };
    },
    async tile(z, x, y, signal) {
      const res = await archive.getZxy(z, x, y, signal);
      return res ? new Uint8Array(res.data) : undefined;
    },
  };
  archives.set(url, source);
  return source;
}

/** Forgets the readers and the decoded tiles (tests). */
export function clearDogDataCache(): void {
  archives.clear();
  tileCache.clear();
}

const tileCache = new LruCache<string, unknown>(CACHE_TILES);

const intersects = (a: BBox, b: BBox) =>
  a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/**
 * The decoded tiles of one archive that cover `bbox`, in no particular order: none for an
 * archive that is outside the box or will not open. Shared by the dog data and the open access
 * land (`access.ts`); `empty` stands for a tile with nothing in it.
 */
export async function readTiles<T>(
  cacheKey: string,
  source: TileSource,
  bbox: BBox,
  decode: (data: Uint8Array, tile: TileId) => T,
  empty: T,
  signal: AbortSignal | undefined,
): Promise<T[]> {
  let header: { bounds: BBox; maxZoom: number };
  try {
    header = await source.header();
  } catch {
    return [];
  }
  // Outside the archive's bounds (Paris, for a Great Britain build): nothing to read.
  if (!intersects(bbox, header.bounds)) return [];
  const ids = tilesForBbox(bbox, Math.min(READ_ZOOM, header.maxZoom)).slice(0, MAX_TILES);
  return Promise.all(
    ids.map(async (tile): Promise<T> => {
      const key = `${cacheKey}|${tileKey(tile)}`;
      const cached = tileCache.get(key);
      if (cached) return cached as T;
      try {
        let data = await source.tile(tile.z, tile.x, tile.y, signal);
        if (!data || data.length === 0) {
          tileCache.set(key, empty);
          return empty;
        }
        if (isGzip(data)) data = await gunzip(data);
        const decoded = decode(data, tile);
        tileCache.set(key, decoded);
        return decoded;
      } catch {
        // A failed tile isn't cached, so the next call may try it again.
        return empty;
      }
    }),
  );
}

async function readArchive(
  cacheKey: string,
  source: TileSource,
  bbox: BBox,
  decode: (data: Uint8Array, tile: TileId) => DogData,
  signal: AbortSignal | undefined,
): Promise<DogData> {
  return mergeDogData(await readTiles(cacheKey, source, bbox, decode, EMPTY_DOG_DATA, signal));
}

export interface LoadDogDataOptions {
  signal?: AbortSignal;
  /** Test seam: where the archives come from (default: PMTiles over HTTP). */
  open?: (url: string) => Promise<TileSource>;
}

/**
 * The dog pins, dog rules and green polygons for an area, or no data. Both archives are
 * read at once; either may be missing.
 */
export async function loadDogData(
  bbox: BBox,
  urls: DogDataUrls | null,
  options: LoadDogDataOptions = {},
): Promise<DogData> {
  if (!urls) return EMPTY_DOG_DATA;
  const open = options.open ?? pmtilesSource;
  const { signal } = options;
  const [pins, green] = await Promise.all([
    open(urls.pins)
      .then((s) =>
        readArchive(
          urls.pins,
          s,
          bbox,
          (data, tile) => ({ ...pinsArchiveFromTile(data, tile), green: [] }),
          signal,
        ),
      )
      .catch(() => EMPTY_DOG_DATA),
    open(urls.green)
      .then((s) =>
        readArchive(
          urls.green,
          s,
          bbox,
          (data, tile) => ({ pins: [], green: dogGreenFromTile(data, tile), rules: [] }),
          signal,
        ),
      )
      .catch(() => EMPTY_DOG_DATA),
  ]);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return mergeDogData([pins, green]);
}
