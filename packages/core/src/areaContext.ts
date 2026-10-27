// What the loop scorer needs to know about an area, from the same OpenFreeMap
// vector tiles the map draws (OpenMapTiles schema, z14):
//
// - green polygons (GREEN_ALLOWLIST, via `greenPolygonsFromTile`), for the
//   green share, park sizes and the off-lead estimate;
// - roads with traffic (the `transportation` layer, tunnels left out), for the
//   off-lead estimate's distance from roads;
// - named places (park and garden labels from `poi`, nature reserves from
//   `park`, ponds and lakes from `water_name`), for auto-naming and
//   `parksPassed`.
//
// Each tile is fetched once and decoded once; the result is kept in a small
// LRU so a shuffle or a top-up over the same area doesn't refetch.
import type { Geometry } from 'geojson';
import type { Line, Position } from './geo';
import {
  LruCache,
  gunzip,
  isGzip,
  withTimeout,
  TimeoutError,
  type AbortSignalLike,
} from './runtime';
import {
  GREEN_TILE_CACHE_SIZE,
  GREEN_TILE_ZOOM,
  TILE_TIMEOUT_MS,
  TileLoadError,
  decodeTileLayers,
  fetchTileUrlTemplate,
  greenPolygonsFromTile,
  tileKey,
  tileUrl,
  tilesForBbox,
  type BBox,
  type FetchLike,
  type GreenFeature,
  type TileFailure,
  type TileId,
} from './tiles';

/**
 * `transportation` classes that carry traffic. Service roads (park access,
 * car parks, alleys), paths, tracks and railways are not roads here.
 */
export const TRAFFIC_ROAD_CLASSES = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'minor',
  'busway',
] as const;

/** What a named place is, as far as naming and off-lead care. */
export type PlaceKind = 'park' | 'garden' | 'nature_reserve' | 'dog_park' | 'water';

export interface NamedPlace {
  name: string;
  kind: PlaceKind;
  /** The label point. For parks and water, inside (or at the centre of) the area. */
  position: Position;
  /**
   * The pipeline's park id (`osm:<n|w|r><id>`), when the tile carries the OSM
   * id. OpenMapTiles `poi` ids are `osmId × 10 + (1 node, 2 way, 3 relation)`.
   */
  parkId?: string;
  /**
   * The OpenMapTiles feature id; a park's green polygons in `landcover` carry
   * the same id as its `poi` label, which ties the name to the area.
   */
  featureId?: number;
}

export interface TileContext {
  green: GreenFeature[];
  roads: Line[];
  places: NamedPlace[];
}

export interface AreaContext extends TileContext {
  failed: TileFailure[];
  tileCount: number;
  /** Share of tiles that loaded (1 = everything). */
  coverage: number;
}

/** `osm:w123` from an OpenMapTiles `poi` feature id, or undefined if it isn't one. */
export function parkIdFromFeatureId(id: unknown): string | undefined {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 11) return undefined;
  const type = { 1: 'n', 2: 'w', 3: 'r' }[id % 10];
  return type ? `osm:${type}${Math.floor(id / 10)}` : undefined;
}

function lines(geometry: Geometry): Line[] {
  if (geometry.type === 'LineString') return [geometry.coordinates as Line];
  if (geometry.type === 'MultiLineString') return geometry.coordinates as Line[];
  return [];
}

function pointOf(geometry: Geometry): Position | undefined {
  if (geometry.type === 'Point') return geometry.coordinates as Position;
  if (geometry.type === 'MultiPoint') return geometry.coordinates[0] as Position | undefined;
  return undefined;
}

const POI_KINDS: Record<string, PlaceKind> = {
  park: 'park',
  garden: 'garden',
  dog_park: 'dog_park',
  nature_reserve: 'nature_reserve',
};

/** Decodes everything the scorer needs from one (uncompressed) tile. */
export function contextFromTile(data: Uint8Array, tile: TileId): TileContext {
  if (data.length === 0) return { green: [], roads: [], places: [] };
  const green = greenPolygonsFromTile(data, tile);
  const decoded = decodeTileLayers(data, tile, ['transportation', 'poi', 'park', 'water_name']);
  const roads: Line[] = [];
  for (const f of decoded.transportation ?? []) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    if (!(TRAFFIC_ROAD_CLASSES as readonly unknown[]).includes(p.class)) continue;
    if (p.brunnel === 'tunnel') continue;
    for (const line of lines(f.geometry)) if (line.length >= 2) roads.push(line);
  }
  const places: NamedPlace[] = [];
  const add = (kind: PlaceKind, name: unknown, geometry: Geometry, id?: unknown) => {
    const position = pointOf(geometry);
    if (typeof name !== 'string' || !name.trim() || !position) return;
    const place: NamedPlace = { name: name.trim(), kind, position };
    const parkId = parkIdFromFeatureId(id);
    if (parkId && typeof id === 'number') {
      place.parkId = parkId;
      place.featureId = id;
    }
    places.push(place);
  };
  for (const f of decoded.poi ?? []) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const kind = POI_KINDS[String(p.class)];
    if (kind) add(kind, p.name, f.geometry, f.id);
  }
  for (const f of decoded.park ?? []) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    if (p.class === 'nature_reserve') add('nature_reserve', p.name, f.geometry);
  }
  for (const f of decoded.water_name ?? []) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    if (p.class === 'lake' || p.class === 'pond') add('water', p.name, f.geometry);
  }
  return { green, roads, places };
}

export interface LoadAreaOptions {
  /** Defaults to the global fetch. */
  fetch?: FetchLike;
  tileJsonUrl?: string;
  /** Skip the TileJSON request when the template is already known. */
  urlTemplate?: string;
  /** Parallel tile requests (default 6). */
  concurrency?: number;
  /** Per-tile timeout (default TILE_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Use the in-memory cache (default true). */
  cache?: boolean;
  /** Stops starting new tile requests; the call then rejects with `AreaLoadAborted`. */
  signal?: AbortSignalLike;
}

export class AreaLoadAborted extends Error {
  constructor() {
    super('Area load aborted');
    this.name = 'AbortError';
  }
}

const contextCache = new LruCache<string, TileContext>(GREEN_TILE_CACHE_SIZE * 2);

/** Empties the decoded-tile cache (tests). */
export function clearAreaContextCache(): void {
  contextCache.clear();
}

function resolveFetch(fetchFn: FetchLike | undefined): FetchLike {
  if (fetchFn) return fetchFn;
  const global = (globalThis as { fetch?: FetchLike }).fetch;
  if (!global) throw new TileLoadError('No fetch available; pass one in');
  return (url, init) => global(url, init);
}

async function fetchTileData(fetchFn: FetchLike, url: string, timeoutMs: number) {
  return withTimeout(timeoutMs, async (signal) => {
    const response = await fetchFn(url, signal ? { signal } : undefined);
    if (response.status === 204) return new Uint8Array(0);
    if (!response.ok) throw new TileLoadError('tile request failed', response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return isGzip(bytes) ? gunzip(bytes) : bytes;
  });
}

/**
 * Loads the green polygons, roads and named places covering a box. Per-tile
 * failures are returned (see `coverage`), not thrown, so scoring can carry on
 * with partial data; a TileJSON failure throws `TileLoadError`.
 */
export async function loadAreaContext(
  bbox: BBox,
  options: LoadAreaOptions = {},
): Promise<AreaContext> {
  const fetchFn = resolveFetch(options.fetch);
  const useCache = options.cache ?? true;
  const template =
    options.urlTemplate ?? (await fetchTileUrlTemplate(fetchFn, options.tileJsonUrl, useCache));
  const ids = tilesForBbox(bbox, GREEN_TILE_ZOOM);
  const timeoutMs = options.timeoutMs ?? TILE_TIMEOUT_MS;
  const byTile: (TileContext | undefined)[] = ids.map((tile) =>
    useCache ? contextCache.get(tileUrl(template, tile)) : undefined,
  );
  const failed: TileFailure[] = [];
  const missing = ids.flatMap((_, i) => (byTile[i] ? [] : [i]));

  let next = 0;
  const worker = async () => {
    while (next < missing.length) {
      if (options.signal?.aborted) return;
      const i = missing[next++]!;
      const tile = ids[i]!;
      const url = tileUrl(template, tile);
      try {
        const context = contextFromTile(await fetchTileData(fetchFn, url, timeoutMs), tile);
        byTile[i] = context;
        if (useCache) contextCache.set(url, context);
      } catch (error) {
        failed.push({
          tile,
          status: error instanceof TileLoadError ? error.status : undefined,
          message:
            error instanceof TimeoutError
              ? 'timeout'
              : error instanceof Error
                ? error.message
                : String(error),
        });
      }
    }
  };
  const workers = Math.max(1, Math.min(options.concurrency ?? 6, missing.length));
  await Promise.all(Array.from({ length: workers }, worker));
  if (options.signal?.aborted) throw new AreaLoadAborted();

  const loaded = byTile.filter((c): c is TileContext => c !== undefined);
  return {
    green: loaded.flatMap((c) => c.green),
    roads: loaded.flatMap((c) => c.roads),
    places: dedupePlaces(loaded.flatMap((c) => c.places)),
    failed: failed.sort((a, b) => tileKey(a.tile).localeCompare(tileKey(b.tile))),
    tileCount: ids.length,
    coverage: ids.length ? (ids.length - failed.length) / ids.length : 1,
  };
}

/** Tiles repeat labels near their edges: keep one per name, kind and spot (~50 m). */
function dedupePlaces(places: readonly NamedPlace[]): NamedPlace[] {
  const seen = new Set<string>();
  return places.filter((p) => {
    const key = `${p.kind}|${p.name}|${p.position[0].toFixed(3)}|${p.position[1].toFixed(3)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
