// Green polygons from OpenFreeMap vector tiles (OpenMapTiles schema).
//
// The loader fetches z14 tiles covering a bounding box and keeps only the
// polygons in GREEN_ALLOWLIST: walkable, public green space. Everything else
// is out, notably:
// - `park` classes other than nature reserves. World Heritage Sites,
//   "historic" areas, conservation areas and generic protected areas cover
//   streets (Maritime Greenwich covers the town centre);
// - private or restricted green: gardens, allotments, golf courses.
// Cemeteries live in the `landuse` layer, which we don't load. Many UK
// cemeteries ban dogs or want them on a lead, so they stay out.
//
// `fetch` is injectable so tests and scripts can serve saved tiles, and the
// tile URL comes from the TileJSON because OpenFreeMap's paths are dated.
import { VectorTile } from '@mapbox/vector-tile';
import type { Feature, Geometry, MultiPolygon, Polygon } from 'geojson';
import { PbfReader } from 'pbf';
import type { LatLng, Line } from './geo';
import {
  gunzip,
  isGzip,
  LruCache,
  TimeoutError,
  withTimeout,
  type AbortSignalLike,
} from './runtime';

export const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
/** OpenFreeMap's max zoom, and the most detailed polygons. */
export const GREEN_TILE_ZOOM = 14;
/** Per-tile request timeout; a slow tile is skipped and reported. */
export const TILE_TIMEOUT_MS = 3000;
/** Decoded tiles kept in memory, so a shuffle doesn't refetch. */
export const GREEN_TILE_CACHE_SIZE = 32;

/**
 * What counts as green, by layer. `park` is matched on `class`; `landcover`
 * on `subclass` (the OSM tag value; `class` is just wood / grass / …).
 * Anything not listed is not green.
 */
export const GREEN_ALLOWLIST = {
  park: ['nature_reserve'],
  landcover: [
    'park',
    'grass',
    'grassland',
    'meadow',
    'recreation_ground',
    'village_green',
    'scrub',
    'heath',
    'wood',
    'forest',
  ],
} as const satisfies Record<'park' | 'landcover', readonly string[]>;

/** The slice of the Fetch API the loader needs (no DOM types in core). */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignalLike },
) => Promise<FetchResponseLike>;

export interface TileId {
  z: number;
  x: number;
  y: number;
}

/** [minLng, minLat, maxLng, maxLat]. */
export type BBox = [number, number, number, number];

export type GreenProperties = {
  layer: 'park' | 'landcover';
  class: string;
  subclass?: string;
  name?: string;
  /** OpenMapTiles feature id (derived from the OSM id), when present. */
  featureId?: number;
  /** The tile it came from, "z/x/y". */
  tile: string;
};
export type GreenFeature = Feature<Polygon | MultiPolygon, GreenProperties>;

export class TileLoadError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'TileLoadError';
  }
}

// ---------------------------------------------------------------------------
// Tile maths

export function lngLatToTile(lng: number, lat: number, z: number): TileId {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { z, x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

/** All tiles at zoom `z` that intersect the box. */
export function tilesForBbox(bbox: BBox, z: number = GREEN_TILE_ZOOM): TileId[] {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const topLeft = lngLatToTile(minLng, maxLat, z);
  const bottomRight = lngLatToTile(maxLng, minLat, z);
  const tiles: TileId[] = [];
  for (let x = topLeft.x; x <= bottomRight.x; x++) {
    for (let y = topLeft.y; y <= bottomRight.y; y++) tiles.push({ z, x, y });
  }
  return tiles;
}

const METRES_PER_DEGREE_LAT = 111_195;

/** A box of `radiusMeters` around a point. */
export function bboxAround(point: LatLng, radiusMeters: number): BBox {
  const dLat = radiusMeters / METRES_PER_DEGREE_LAT;
  const dLng = dLat / Math.cos((point.lat * Math.PI) / 180);
  return [point.lng - dLng, point.lat - dLat, point.lng + dLng, point.lat + dLat];
}

/** The box around some lines, grown by `marginMeters`. */
export function bboxOfLines(lines: readonly Line[], marginMeters = 0): BBox {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const line of lines) {
    for (const [lng, lat] of line) {
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
  }
  if (!Number.isFinite(minLng)) throw new RangeError('bboxOfLines needs at least one position');
  const dLat = marginMeters / METRES_PER_DEGREE_LAT;
  const dLng = dLat / Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  return [minLng - dLng, minLat - dLat, maxLng + dLng, maxLat + dLat];
}

export function tileKey(tile: TileId): string {
  return `${tile.z}/${tile.x}/${tile.y}`;
}

export function tileUrl(template: string, tile: TileId): string {
  return template
    .replace('{z}', String(tile.z))
    .replace('{x}', String(tile.x))
    .replace('{y}', String(tile.y));
}

// ---------------------------------------------------------------------------
// Decoding

function toBytes(data: ArrayBuffer | Uint8Array): Uint8Array {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (isGzip(bytes)) {
    throw new TileLoadError(
      'Tile data is gzip-compressed; decompress it first (loadTiles does this)',
    );
  }
  return bytes;
}

/** Decodes the named layers of a tile into GeoJSON features (lng/lat). */
export function decodeTileLayers(
  data: ArrayBuffer | Uint8Array,
  tile: TileId,
  layers: readonly string[],
): Record<string, Feature<Geometry>[]> {
  const vt = new VectorTile(new PbfReader(toBytes(data)));
  const out: Record<string, Feature<Geometry>[]> = {};
  for (const name of layers) {
    const layer = vt.layers[name];
    const features: Feature<Geometry>[] = [];
    if (layer) {
      for (let i = 0; i < layer.length; i++) {
        features.push(layer.feature(i).toGeoJSON(tile.x, tile.y, tile.z) as Feature<Geometry>);
      }
    }
    out[name] = features;
  }
  return out;
}

function cleanPolygon(rings: number[][][]): number[][][] | null {
  const kept = rings.filter((ring) => ring.length >= 4);
  // The first ring must be the outer ring; drop polygons whose outer ring is degenerate.
  return kept.length > 0 && kept[0] === rings[0] ? kept : null;
}

export function cleanGeometry(geometry: Geometry): Polygon | MultiPolygon | null {
  if (geometry.type === 'Polygon') {
    const coordinates = cleanPolygon(geometry.coordinates);
    return coordinates ? { type: 'Polygon', coordinates } : null;
  }
  if (geometry.type === 'MultiPolygon') {
    const coordinates = geometry.coordinates
      .map(cleanPolygon)
      .filter((p): p is number[][][] => p !== null);
    if (coordinates.length === 0) return null;
    return coordinates.length === 1
      ? { type: 'Polygon', coordinates: coordinates[0]! }
      : { type: 'MultiPolygon', coordinates };
  }
  return null;
}

/** Whether a decoded feature counts as green (see GREEN_ALLOWLIST). */
export function isGreen(layer: 'park' | 'landcover', properties: Record<string, unknown>): boolean {
  const allowed: readonly string[] = GREEN_ALLOWLIST[layer];
  const key = layer === 'park' ? properties.class : properties.subclass;
  return typeof key === 'string' && allowed.includes(key);
}

/** The green polygons in one tile (uncompressed tile data). */
export function greenPolygonsFromTile(
  data: ArrayBuffer | Uint8Array,
  tile: TileId,
): GreenFeature[] {
  const decoded = decodeTileLayers(data, tile, ['park', 'landcover']);
  const out: GreenFeature[] = [];
  for (const layer of ['park', 'landcover'] as const) {
    for (const feature of decoded[layer] ?? []) {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      if (!isGreen(layer, props)) continue;
      const geometry = cleanGeometry(feature.geometry);
      if (!geometry) continue;
      const properties: GreenProperties = {
        layer,
        class: String(props.class ?? ''),
        tile: tileKey(tile),
      };
      if (typeof props.subclass === 'string') properties.subclass = props.subclass;
      if (typeof props.name === 'string') properties.name = props.name;
      if (typeof feature.id === 'number') properties.featureId = feature.id;
      out.push({ type: 'Feature', geometry, properties });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Loading

export interface LoadTilesOptions {
  /** Defaults to the global fetch. */
  fetch?: FetchLike;
  tileJsonUrl?: string;
  /** Skip the TileJSON request when the template is already known. */
  urlTemplate?: string;
  zoom?: number;
  /** Parallel tile requests (default 6). */
  concurrency?: number;
  /** Per-tile timeout (default TILE_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Use the in-memory caches (TileJSON and decoded tiles; default true). */
  cache?: boolean;
}

export interface LoadedTile {
  tile: TileId;
  /** Uncompressed tile data (empty for an empty tile). */
  data: Uint8Array;
}

export interface TileFailure {
  tile: TileId;
  status?: number;
  message: string;
}

export interface LoadTilesResult {
  tiles: LoadedTile[];
  failed: TileFailure[];
}

function resolveFetch(fetchFn: FetchLike | undefined): FetchLike {
  if (fetchFn) return fetchFn;
  const global = (globalThis as { fetch?: FetchLike }).fetch;
  if (!global) throw new TileLoadError('No fetch available; pass one in');
  return (url, init) => global(url, init);
}

/** TileJSON templates for this session, by TileJSON URL. */
const templateCache = new Map<string, Promise<string>>();
/** Decoded green polygons by tile URL (the URL carries the data version). */
const greenTileCache = new LruCache<string, GreenFeature[]>(GREEN_TILE_CACHE_SIZE);

/** Empties the session caches (tests, or after a long time in the background). */
export function clearTileCaches(): void {
  templateCache.clear();
  greenTileCache.clear();
}

async function requestTemplate(fetchFn: FetchLike, tileJsonUrl: string): Promise<string> {
  const response = await fetchFn(tileJsonUrl);
  if (!response.ok) throw new TileLoadError('TileJSON request failed', response.status);
  const body = (await response.json()) as { tiles?: unknown };
  const template = Array.isArray(body.tiles) ? body.tiles[0] : undefined;
  if (typeof template !== 'string' || !template.includes('{z}')) {
    throw new TileLoadError('TileJSON has no tile URL template');
  }
  return template;
}

/** Reads the tile URL template from a TileJSON document, once per session. */
export function fetchTileUrlTemplate(
  fetchFn?: FetchLike,
  tileJsonUrl: string = OPENFREEMAP_TILEJSON_URL,
  cache = true,
): Promise<string> {
  const run = () => requestTemplate(resolveFetch(fetchFn), tileJsonUrl);
  if (!cache) return run();
  let pending = templateCache.get(tileJsonUrl);
  if (!pending) {
    pending = run();
    templateCache.set(tileJsonUrl, pending);
    // Don't keep a failure: the next call retries.
    pending.catch(() => templateCache.delete(tileJsonUrl));
  }
  return pending;
}

type TileResult = { ok: true; data: Uint8Array } | { ok: false; status?: number; message: string };

async function fetchTile(fetchFn: FetchLike, url: string, timeoutMs: number): Promise<TileResult> {
  try {
    return await withTimeout(timeoutMs, async (signal) => {
      const response = await fetchFn(url, signal ? { signal } : undefined);
      if (response.status === 204) return { ok: true, data: new Uint8Array(0) };
      if (!response.ok) {
        return { ok: false, status: response.status, message: 'tile request failed' };
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { ok: true, data: isGzip(bytes) ? await gunzip(bytes) : bytes };
    });
  } catch (error) {
    const message =
      error instanceof TimeoutError
        ? 'timeout'
        : error instanceof Error
          ? error.message
          : String(error);
    return { ok: false, message };
  }
}

/** Fetches tiles with bounded concurrency; results come back in input order. */
async function fetchTiles(
  fetchFn: FetchLike,
  template: string,
  ids: readonly TileId[],
  options: LoadTilesOptions,
): Promise<TileResult[]> {
  const results: TileResult[] = new Array<TileResult>(ids.length);
  const timeoutMs = options.timeoutMs ?? TILE_TIMEOUT_MS;
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const i = next++;
      results[i] = await fetchTile(fetchFn, tileUrl(template, ids[i]!), timeoutMs);
    }
  };
  const workers = Math.max(1, Math.min(options.concurrency ?? 6, ids.length));
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

async function resolveTemplate(fetchFn: FetchLike, options: LoadTilesOptions): Promise<string> {
  return (
    options.urlTemplate ??
    (await fetchTileUrlTemplate(fetchFn, options.tileJsonUrl, options.cache ?? true))
  );
}

/**
 * Fetches the raw (uncompressed) tiles covering a box. Per-tile failures and
 * timeouts are returned, not thrown, so callers can work with partial data;
 * a TileJSON failure throws `TileLoadError` because nothing can load without it.
 */
export async function loadTiles(
  bbox: BBox,
  options: LoadTilesOptions = {},
): Promise<LoadTilesResult> {
  const fetchFn = resolveFetch(options.fetch);
  const template = await resolveTemplate(fetchFn, options);
  const ids = tilesForBbox(bbox, options.zoom ?? GREEN_TILE_ZOOM);
  const results = await fetchTiles(fetchFn, template, ids, options);
  const tiles: LoadedTile[] = [];
  const failed: TileFailure[] = [];
  results.forEach((r, i) => {
    const tile = ids[i]!;
    if (r.ok) tiles.push({ tile, data: r.data });
    else failed.push({ tile, status: r.status, message: r.message });
  });
  return { tiles, failed };
}

export interface GreenLoadResult {
  polygons: GreenFeature[];
  failed: TileFailure[];
  /** Tiles covering the box. */
  tileCount: number;
  /** Share of those tiles that loaded (1 = full coverage). */
  coverage: number;
}

/**
 * Loads and decodes the green polygons covering a box. Decoded tiles are
 * kept in a small LRU, so a shuffle over the same area doesn't refetch.
 */
export async function loadGreenPolygons(
  bbox: BBox,
  options: LoadTilesOptions = {},
): Promise<GreenLoadResult> {
  const fetchFn = resolveFetch(options.fetch);
  const useCache = options.cache ?? true;
  const template = await resolveTemplate(fetchFn, options);
  const ids = tilesForBbox(bbox, options.zoom ?? GREEN_TILE_ZOOM);

  const byTile: (GreenFeature[] | undefined)[] = ids.map((tile) =>
    useCache ? greenTileCache.get(tileUrl(template, tile)) : undefined,
  );
  const missing = ids.flatMap((tile, i) => (byTile[i] ? [] : [i]));
  const results = await fetchTiles(
    fetchFn,
    template,
    missing.map((i) => ids[i]!),
    options,
  );

  const failed: TileFailure[] = [];
  results.forEach((r, k) => {
    const i = missing[k]!;
    const tile = ids[i]!;
    if (!r.ok) {
      failed.push({ tile, status: r.status, message: r.message });
      return;
    }
    try {
      const polygons = r.data.length ? greenPolygonsFromTile(r.data, tile) : [];
      byTile[i] = polygons;
      if (useCache) greenTileCache.set(tileUrl(template, tile), polygons);
    } catch (error) {
      failed.push({ tile, message: error instanceof Error ? error.message : String(error) });
    }
  });

  return {
    polygons: byTile.flatMap((p) => p ?? []),
    failed,
    tileCount: ids.length,
    coverage: ids.length ? (ids.length - failed.length) / ids.length : 1,
  };
}
