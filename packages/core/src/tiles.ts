// Green polygons from OpenFreeMap vector tiles (OpenMapTiles schema).
//
// The loader fetches z14 tiles covering a bounding box and decodes:
// - `park` polygons (nature reserves and similar; leisure=park itself lives
//   in landcover since OpenMapTiles 3.14);
// - `landcover` polygons of class `wood` or `grass` (parks, commons, woods,
//   meadows, recreation grounds).
//
// `fetch` is injectable so tests and scripts can serve saved tiles, and the
// tile URL comes from the TileJSON because OpenFreeMap's paths are dated.
import { VectorTile } from '@mapbox/vector-tile';
import type { Feature, Geometry, MultiPolygon, Polygon } from 'geojson';
import { PbfReader } from 'pbf';
import type { LatLng, Line } from './geo';

export const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
/** OpenFreeMap's max zoom, and the most detailed polygons. */
export const GREEN_TILE_ZOOM = 14;
export const GREEN_LANDCOVER_CLASSES: readonly string[] = ['wood', 'grass'];
/** Park-layer classes that cover whole towns, not green space. */
export const PARK_CLASS_DENYLIST: readonly string[] = ['national_park', 'aboriginal_lands'];

/** The slice of the Fetch API the loader needs (no DOM types in core). */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type FetchLike = (url: string) => Promise<FetchResponseLike>;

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
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    throw new TileLoadError('Tile data is gzip-compressed; decompress it before decoding');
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

function cleanGeometry(geometry: Geometry): Polygon | MultiPolygon | null {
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

/** Whether a decoded feature counts as green. */
export function isGreen(layer: 'park' | 'landcover', properties: Record<string, unknown>): boolean {
  const cls = typeof properties.class === 'string' ? properties.class : '';
  if (layer === 'park') return !PARK_CLASS_DENYLIST.includes(cls);
  return GREEN_LANDCOVER_CLASSES.includes(cls);
}

/** The green polygons in one tile. */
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
}

export interface LoadedTile {
  tile: TileId;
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
  return (url) => global(url);
}

/** Reads the tile URL template from a TileJSON document. */
export async function fetchTileUrlTemplate(
  fetchFn?: FetchLike,
  tileJsonUrl: string = OPENFREEMAP_TILEJSON_URL,
): Promise<string> {
  const response = await resolveFetch(fetchFn)(tileJsonUrl);
  if (!response.ok) throw new TileLoadError('TileJSON request failed', response.status);
  const body = (await response.json()) as { tiles?: unknown };
  const template = Array.isArray(body.tiles) ? body.tiles[0] : undefined;
  if (typeof template !== 'string' || !template.includes('{z}')) {
    throw new TileLoadError('TileJSON has no tile URL template');
  }
  return template;
}

/**
 * Fetches the raw tiles covering a box. Per-tile failures are returned, not
 * thrown, so callers can score with partial data; a TileJSON failure throws
 * `TileLoadError` because nothing can load without it.
 */
export async function loadTiles(
  bbox: BBox,
  options: LoadTilesOptions = {},
): Promise<LoadTilesResult> {
  const fetchFn = resolveFetch(options.fetch);
  const template =
    options.urlTemplate ?? (await fetchTileUrlTemplate(fetchFn, options.tileJsonUrl));
  const ids = tilesForBbox(bbox, options.zoom ?? GREEN_TILE_ZOOM);
  const tiles: LoadedTile[] = [];
  const failed: TileFailure[] = [];

  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const tile = ids[next++]!;
      try {
        const response = await fetchFn(tileUrl(template, tile));
        if (response.status === 204) {
          tiles.push({ tile, data: new Uint8Array(0) });
        } else if (!response.ok) {
          failed.push({ tile, status: response.status, message: 'tile request failed' });
        } else {
          tiles.push({ tile, data: new Uint8Array(await response.arrayBuffer()) });
        }
      } catch (error) {
        failed.push({ tile, message: error instanceof Error ? error.message : String(error) });
      }
    }
  };
  const workers = Math.max(1, Math.min(options.concurrency ?? 6, ids.length));
  await Promise.all(Array.from({ length: workers }, worker));
  // Requests finish in any order; keep the output deterministic.
  const order = (a: TileId, b: TileId) => a.x - b.x || a.y - b.y;
  tiles.sort((a, b) => order(a.tile, b.tile));
  failed.sort((a, b) => order(a.tile, b.tile));
  return { tiles, failed };
}

export interface GreenLoadResult {
  polygons: GreenFeature[];
  failed: TileFailure[];
}

/** Loads and decodes the green polygons covering a box. */
export async function loadGreenPolygons(
  bbox: BBox,
  options: LoadTilesOptions = {},
): Promise<GreenLoadResult> {
  const { tiles, failed } = await loadTiles(bbox, options);
  const polygons: GreenFeature[] = [];
  for (const { tile, data } of tiles) {
    if (data.length === 0) continue;
    try {
      polygons.push(...greenPolygonsFromTile(data, tile));
    } catch (error) {
      failed.push({ tile, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return { polygons, failed };
}
