// Dog data from the pipeline's PMTiles (T22, T23): dog pins, and green
// polygons that include OS Open Greenspace.
//
// Two archives, read by the app over HTTP range requests (never the bucket
// directly: see apps/web/src/lib/dogData/config.ts):
//
// - `pins` (z12–z14), layer `pins`: points with `id` ("osm:n123"), `type`
//   (water, dog_bin, dog_park, dog_pub, bin), `name`, `source`;
// - `green` (z10–z15), layer `green`: polygons with `park_id` ("osm:w123" or
//   "os:<guid>"), `kind`, `source`, `name`, `dog`, `aliases`.
//
// This file decodes one (uncompressed) tile of each and answers "which pins
// are on this loop". It has no network code: the app fetches the tiles.
//
// Green here is not the basemap's allowlist: OS Open Greenspace also covers
// cemeteries, religious grounds and play spaces, which are not places to let a
// dog run (the same reason cemeteries are out of `GREEN_ALLOWLIST`), so only
// DOG_GREEN_KINDS count. Polygons overlap (an OSM park, the wood in it, the
// OS site over both): the green share unions them (a point is green if any
// polygon holds it) and the off-lead estimate takes the largest area a sample
// is in, so nothing is added twice.
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type { Line, Position } from './geo';
import { cleanGeometry, decodeTileLayers, tileKey, type TileId } from './tiles';
import type { Pin, PinType } from './walk';

/** The pins shown and counted. Plain bins (`bin`) are noise and stay out. */
export const DOG_PIN_TYPES = [
  'water',
  'dog_bin',
  'dog_park',
  'dog_pub',
] as const satisfies readonly PinType[];
export type DogPinType = (typeof DOG_PIN_TYPES)[number];

/** A pin counts for a loop if the loop passes within this many metres (plan Task 23). */
export const PIN_RADIUS_M = 50;

/**
 * Green kinds that count, as the pipeline writes them. OSM: parks, common
 * land, dog parks, nature reserves, rec grounds, grass, woods. OS Open
 * Greenspace: public parks and gardens and playing fields only.
 */
export const DOG_GREEN_KINDS = [
  'park',
  'dog_park',
  'common',
  'nature_reserve',
  'recreation_ground',
  'grass',
  'forest',
  'wood',
  'public_park_or_garden',
  'playing_field',
] as const;

export interface DogGreenProperties {
  /** `osm:w123` or `os:<guid>`; the same park in every tile it spans. */
  parkId: string;
  kind: string;
  source: string;
  name?: string;
  /** OSM `dog=*` says dogs are welcome (or off-lead). */
  dog?: string;
  /** The tile it came from, "z/x/y". */
  tile: string;
}
export type DogGreenFeature = Feature<Polygon | MultiPolygon, DogGreenProperties>;

/** What the dog-data tiles hold for an area. */
export interface DogData {
  pins: Pin[];
  green: DogGreenFeature[];
}

export const EMPTY_DOG_DATA: DogData = { pins: [], green: [] };

function isDogPinType(value: unknown): value is DogPinType {
  return (DOG_PIN_TYPES as readonly unknown[]).includes(value);
}

function isDogGreenKind(value: unknown): boolean {
  return (DOG_GREEN_KINDS as readonly unknown[]).includes(value);
}

/** The dog pins of one pins tile (layer `pins`). Other layers and plain bins are skipped. */
export function pinsFromTile(data: ArrayBuffer | Uint8Array, tile: TileId): Pin[] {
  const { pins } = decodeTileLayers(data, tile, ['pins']);
  const out: Pin[] = [];
  for (const feature of pins ?? []) {
    const p = (feature.properties ?? {}) as Record<string, unknown>;
    if (feature.geometry.type !== 'Point' || !isDogPinType(p.type)) continue;
    const [lng, lat] = feature.geometry.coordinates as Position;
    const id = typeof p.id === 'string' && p.id ? p.id : `${tileKey(tile)}#${out.length}`;
    const pin: Pin = { id, type: p.type, lat, lng };
    if (typeof p.name === 'string' && p.name.trim()) pin.name = p.name.trim();
    out.push(pin);
  }
  return out;
}

/** The counted green polygons of one green tile (layer `green`; see DOG_GREEN_KINDS). */
export function dogGreenFromTile(data: ArrayBuffer | Uint8Array, tile: TileId): DogGreenFeature[] {
  const { green } = decodeTileLayers(data, tile, ['green']);
  const out: DogGreenFeature[] = [];
  for (const feature of green ?? []) {
    const p = (feature.properties ?? {}) as Record<string, unknown>;
    if (!isDogGreenKind(p.kind)) continue;
    const geometry = cleanGeometry(feature.geometry);
    if (!geometry) continue;
    const properties: DogGreenProperties = {
      parkId: typeof p.park_id === 'string' ? p.park_id : `${tileKey(tile)}#${out.length}`,
      kind: String(p.kind),
      source: typeof p.source === 'string' ? p.source : '',
      tile: tileKey(tile),
    };
    if (typeof p.name === 'string' && p.name.trim()) properties.name = p.name.trim();
    if (typeof p.dog === 'string' && p.dog) properties.dog = p.dog;
    out.push({ type: 'Feature', geometry, properties });
  }
  return out;
}

/** Joins the dog data of several tiles. Pins are kept once by id. */
export function mergeDogData(parts: readonly DogData[]): DogData {
  const pins = new Map<string, Pin>();
  for (const part of parts)
    for (const pin of part.pins) if (!pins.has(pin.id)) pins.set(pin.id, pin);
  return { pins: [...pins.values()], green: parts.flatMap((part) => part.green) };
}

const RAD = Math.PI / 180;
const METRES_PER_DEGREE = 6_371_008.8 * RAD;

/**
 * The pins within `radiusMeters` (default 50 m, PIN_RADIUS_M) of the line, in
 * the order given. A pin is one pin however many times the loop passes it.
 */
export function pinsNearLine(
  line: Line,
  pins: readonly Pin[],
  radiusMeters: number = PIN_RADIUS_M,
): Pin[] {
  if (line.length === 0 || pins.length === 0) return [];
  const first = line[0] as Position;
  const ky = METRES_PER_DEGREE;
  const kx = METRES_PER_DEGREE * Math.cos(first[1] * RAD);
  const xs = line.map((p) => (p[0] - first[0]) * kx);
  const ys = line.map((p) => (p[1] - first[1]) * ky);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < xs.length; i++) {
    minX = Math.min(minX, xs[i]!);
    maxX = Math.max(maxX, xs[i]!);
    minY = Math.min(minY, ys[i]!);
    maxY = Math.max(maxY, ys[i]!);
  }
  const r2 = radiusMeters * radiusMeters;
  const near: Pin[] = [];
  for (const pin of pins) {
    const px = (pin.lng - first[0]) * kx;
    const py = (pin.lat - first[1]) * ky;
    if (px < minX - radiusMeters || px > maxX + radiusMeters) continue;
    if (py < minY - radiusMeters || py > maxY + radiusMeters) continue;
    if (xs.length === 1) {
      if ((px - xs[0]!) ** 2 + (py - ys[0]!) ** 2 <= r2) near.push(pin);
      continue;
    }
    for (let i = 0; i + 1 < xs.length; i++) {
      const ax = xs[i]!;
      const ay = ys[i]!;
      const dx = xs[i + 1]! - ax;
      const dy = ys[i + 1]! - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const ex = ax + dx * t - px;
      const ey = ay + dy * t - py;
      if (ex * ex + ey * ey <= r2) {
        near.push(pin);
        break;
      }
    }
  }
  return near;
}
