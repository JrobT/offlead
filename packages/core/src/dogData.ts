// Dog data from the pipeline's PMTiles (T22, T23): dog pins, and green
// polygons that include OS Open Greenspace.
//
// Two archives, read by the app over HTTP range requests (never the bucket
// directly: see apps/web/src/lib/dogData/config.ts):
//
// - `pins` (z12–z14), layer `pins`: points with `id` ("osm:n123"), `type`
//   (water, dog_bin, dog_park, dog_pub, vet, dog_cafe, bag_dispenser, bin), `name`, `source`,
//   and layer `rules` (T38): the OSM dog rules (`dog=no`, `dog=leashed`, `dog:conditional`)
//   as polygons and lines with `id`, `rule` (no, leashed, conditional) and `cond`;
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
import type {
  Feature,
  Geometry,
  LineString,
  MultiLineString,
  MultiPolygon,
  Polygon,
} from 'geojson';
import type { Line, Position } from './geo';
import { cleanGeometry, decodeTileLayers, tileKey, type TileId } from './tiles';
import type { Pin, PinType } from './walk';

/**
 * The pins shown on the map. Plain bins (`bin`) are noise and stay out. `vet`, `dog_cafe` and
 * `bag_dispenser` (T38) are map-only: they are not in `PinType` (walk.ts), so they never reach
 * `Loop.pins` or a loop's "dog spots" count (see `LOOP_PIN_TYPES`).
 */
export const DOG_PIN_TYPES = [
  'water',
  'dog_bin',
  'dog_park',
  'dog_pub',
  'vet',
  'dog_cafe',
  'bag_dispenser',
] as const;
export type DogPinType = (typeof DOG_PIN_TYPES)[number];

/** The pin types a loop's own pins and "dog spots" count hold (`PinType` without plain bins). */
export const LOOP_PIN_TYPES = [
  'water',
  'dog_bin',
  'dog_park',
  'dog_pub',
] as const satisfies readonly PinType[];
export type LoopPinType = (typeof LOOP_PIN_TYPES)[number];

/** A pin from the pins archive: any of DOG_PIN_TYPES. */
export interface DogPin extends Omit<Pin, 'type'> {
  type: DogPinType;
}

/** A pin that counts for a loop (and fits `Loop.pins`). */
export const isLoopPin = (pin: DogPin): pin is DogPin & { type: LoopPinType } =>
  (LOOP_PIN_TYPES as readonly string[]).includes(pin.type);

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
  pins: DogPin[];
  green: DogGreenFeature[];
  /** The OSM dog rules in the area (T38), from the pins archive's `rules` layer. */
  rules: DogRuleFeature[];
}

export const EMPTY_DOG_DATA: DogData = { pins: [], green: [], rules: [] };

function isDogPinType(value: unknown): value is DogPinType {
  return (DOG_PIN_TYPES as readonly unknown[]).includes(value);
}

function isDogGreenKind(value: unknown): boolean {
  return (DOG_GREEN_KINDS as readonly unknown[]).includes(value);
}

/** The dog pins of one pins tile (layer `pins`). Other layers and plain bins are skipped. */
export function pinsFromTile(data: ArrayBuffer | Uint8Array, tile: TileId): DogPin[] {
  const { pins } = decodeTileLayers(data, tile, ['pins']);
  return pinsFromFeatures(pins ?? [], tile);
}

function pinsFromFeatures(features: readonly Feature<Geometry>[], tile: TileId): DogPin[] {
  const out: DogPin[] = [];
  for (const feature of features) {
    const p = (feature.properties ?? {}) as Record<string, unknown>;
    if (feature.geometry.type !== 'Point' || !isDogPinType(p.type)) continue;
    const [lng, lat] = feature.geometry.coordinates as Position;
    const id = typeof p.id === 'string' && p.id ? p.id : `${tileKey(tile)}#${out.length}`;
    const pin: DogPin = { id, type: p.type, lat, lng };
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

// ---------------------------------------------------------------------------
// Dog rules (T38): "mapped rule", never the legal position. OSM tags `dog=no`,
// `dog=leashed` and `dog:conditional` on areas and ways, as the pipeline wrote them to the
// pins archive's `rules` layer. Coverage is patchy: no rule here means "nobody has mapped
// one", not "dogs may do as they like".

export const DOG_RULE_KINDS = ['no', 'leashed', 'conditional'] as const;
export type DogRuleKind = (typeof DOG_RULE_KINDS)[number];

export interface DogRuleProperties {
  /** `osm:w123`, as in the pins. */
  id: string;
  rule: DogRuleKind;
  /** The raw `dog:conditional` text, e.g. "no @ (Mar-Jul)" (for `conditional` only). */
  cond?: string;
  name?: string;
  tile: string;
}
export type DogRuleFeature = Feature<
  Polygon | MultiPolygon | LineString | MultiLineString,
  DogRuleProperties
>;

function isRuleKind(value: unknown): value is DogRuleKind {
  return (DOG_RULE_KINDS as readonly unknown[]).includes(value);
}

function rulesFromFeatures(features: readonly Feature<Geometry>[], tile: TileId): DogRuleFeature[] {
  const out: DogRuleFeature[] = [];
  for (const feature of features) {
    const p = (feature.properties ?? {}) as Record<string, unknown>;
    if (!isRuleKind(p.rule)) continue;
    const g = feature.geometry;
    let geometry: DogRuleFeature['geometry'] | null = null;
    if (g.type === 'Polygon' || g.type === 'MultiPolygon') geometry = cleanGeometry(g);
    else if (g.type === 'LineString') geometry = g.coordinates.length >= 2 ? g : null;
    else if (g.type === 'MultiLineString') {
      const lines = g.coordinates.filter((c) => c.length >= 2);
      geometry = lines.length > 0 ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    if (!geometry) continue;
    const properties: DogRuleProperties = {
      id: typeof p.id === 'string' && p.id ? p.id : `${tileKey(tile)}#${out.length}`,
      rule: p.rule,
      tile: tileKey(tile),
    };
    if (typeof p.cond === 'string' && p.cond.trim()) properties.cond = p.cond.trim();
    if (typeof p.name === 'string' && p.name.trim()) properties.name = p.name.trim();
    out.push({ type: 'Feature', geometry, properties });
  }
  return out;
}

/** The dog rules of one pins tile (layer `rules`). */
export function rulesFromTile(data: ArrayBuffer | Uint8Array, tile: TileId): DogRuleFeature[] {
  const { rules } = decodeTileLayers(data, tile, ['rules']);
  return rulesFromFeatures(rules ?? [], tile);
}

/** Pins and rules of one pins tile, decoded once. */
export function pinsArchiveFromTile(
  data: ArrayBuffer | Uint8Array,
  tile: TileId,
): { pins: DogPin[]; rules: DogRuleFeature[] } {
  const { pins, rules } = decodeTileLayers(data, tile, ['pins', 'rules']);
  return { pins: pinsFromFeatures(pins ?? [], tile), rules: rulesFromFeatures(rules ?? [], tile) };
}

/** Joins the dog data of several tiles. Pins are kept once by id. */
export function mergeDogData(parts: readonly DogData[]): DogData {
  const pins = new Map<string, DogPin>();
  for (const part of parts)
    for (const pin of part.pins) if (!pins.has(pin.id)) pins.set(pin.id, pin);
  return {
    pins: [...pins.values()],
    green: parts.flatMap((part) => part.green),
    rules: parts.flatMap((part) => part.rules),
  };
}

const RAD = Math.PI / 180;
const METRES_PER_DEGREE = 6_371_008.8 * RAD;

/**
 * The pins within `radiusMeters` (default 50 m, PIN_RADIUS_M) of the line, in
 * the order given. A pin is one pin however many times the loop passes it.
 */
export function pinsNearLine<P extends { lat: number; lng: number }>(
  line: Line,
  pins: readonly P[],
  radiusMeters: number = PIN_RADIUS_M,
): P[] {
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
  const near: P[] = [];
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

// ---------------------------------------------------------------------------
// How much of a line a rule covers

/** A way with a rule counts for a loop that runs within this many metres of it. */
export const RULE_LINE_RADIUS_M = 8;
/** The line is checked at points about this far apart (m). */
export const RULE_SAMPLE_M = 10;
/**
 * A loop is kept out of `dog=no` only when this much of it (m) is inside a `dog=no` area or
 * on a `dog=no` way: a corner clipped by a digitising slip, or a road beside the area, is not.
 */
export const DOG_NO_MIN_M = 30;
/** A loop is told it meets a lead or conditional rule when this much of it (m) is on one. */
export const RULE_NOTE_MIN_M = 30;

/** Metres of the line on a mapped rule, by kind. A stretch under two rules of a kind counts once. */
export type RuleExposure = Record<DogRuleKind, number>;

interface PreparedRule {
  kind: DogRuleKind;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Polygons as lists of rings of [x, y], in metres. */
  polygons: number[][][][];
  /** Lines as lists of [x, y], in metres. */
  lines: number[][][];
}

function inRing(x: number, y: number, ring: readonly number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as number[];
    const [xj, yj] = ring[j] as number[];
    if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) inside = !inside;
  }
  return inside;
}

function distToSegment2(px: number, py: number, a: number[], b: number[]): number {
  const ax = a[0]!;
  const ay = a[1]!;
  const dx = b[0]! - ax;
  const dy = b[1]! - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  const ex = ax + dx * t - px;
  const ey = ay + dy * t - py;
  return ex * ex + ey * ey;
}

/**
 * How many metres of `line` are inside mapped rule areas or within RULE_LINE_RADIUS_M of
 * mapped rule ways, by kind (`no`, `leashed`, `conditional`). Pure geometry on tile data.
 */
export function ruleExposure(line: Line, rules: readonly DogRuleFeature[]): RuleExposure {
  const exposure: RuleExposure = { no: 0, leashed: 0, conditional: 0 };
  if (line.length < 2 || rules.length === 0) return exposure;
  const first = line[0] as Position;
  const kx = METRES_PER_DEGREE * Math.cos(first[1] * RAD);
  const project = (c: readonly number[]): number[] => [
    (c[0]! - first[0]) * kx,
    (c[1]! - first[1]) * METRES_PER_DEGREE,
  ];
  const pts = line.map(project);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x!);
    maxX = Math.max(maxX, x!);
    minY = Math.min(minY, y!);
    maxY = Math.max(maxY, y!);
  }
  const r = RULE_LINE_RADIUS_M;
  const near: PreparedRule[] = [];
  for (const rule of rules) {
    const g = rule.geometry;
    const polygons: number[][][][] = [];
    const lines: number[][][] = [];
    if (g.type === 'Polygon') polygons.push(g.coordinates.map((ring) => ring.map(project)));
    else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates) polygons.push(poly.map((ring) => ring.map(project)));
    } else if (g.type === 'LineString') lines.push(g.coordinates.map(project));
    else for (const l of g.coordinates) lines.push(l.map(project));
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const ring of [...polygons.flat(), ...lines]) {
      for (const [x, y] of ring) {
        x0 = Math.min(x0, x!);
        x1 = Math.max(x1, x!);
        y0 = Math.min(y0, y!);
        y1 = Math.max(y1, y!);
      }
    }
    if (x1 < minX - r || x0 > maxX + r || y1 < minY - r || y0 > maxY + r) continue;
    near.push({
      kind: rule.properties.rule,
      minX: x0 - r,
      minY: y0 - r,
      maxX: x1 + r,
      maxY: y1 + r,
      polygons,
      lines,
    });
  }
  if (near.length === 0) return exposure;

  const r2 = r * r;
  const hits = new Set<DogRuleKind>();
  const covers = (rule: PreparedRule, x: number, y: number): boolean => {
    if (x < rule.minX || x > rule.maxX || y < rule.minY || y > rule.maxY) return false;
    for (const poly of rule.polygons) {
      const [outer, ...holes] = poly;
      if (outer && inRing(x, y, outer) && !holes.some((h) => inRing(x, y, h))) return true;
    }
    for (const l of rule.lines) {
      for (let i = 0; i + 1 < l.length; i++) {
        if (distToSegment2(x, y, l[i]!, l[i + 1]!) <= r2) return true;
      }
    }
    return false;
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    if (len === 0) continue;
    const pieces = Math.max(1, Math.ceil(len / RULE_SAMPLE_M));
    const weight = len / pieces;
    for (let k = 0; k < pieces; k++) {
      const t = (k + 0.5) / pieces;
      const x = a[0]! + (b[0]! - a[0]!) * t;
      const y = a[1]! + (b[1]! - a[1]!) * t;
      hits.clear();
      for (const rule of near) if (!hits.has(rule.kind) && covers(rule, x, y)) hits.add(rule.kind);
      for (const kind of hits) exposure[kind] += weight;
    }
  }
  return exposure;
}

/** Whether a loop runs through a `dog=no` area or along a `dog=no` way (see DOG_NO_MIN_M). */
export const crossesDogNo = (exposure: RuleExposure): boolean => exposure.no >= DOG_NO_MIN_M;

/**
 * What the loop's card should say about the mapped rules on it: `lead` where a `dog=leashed`
 * rule covers it, `conditions` where only a `dog:conditional` one does. Null: nothing mapped.
 */
export function ruleNote(exposure: RuleExposure): 'lead' | 'conditions' | null {
  if (exposure.leashed >= RULE_NOTE_MIN_M) return 'lead';
  if (exposure.conditional >= RULE_NOTE_MIN_M) return 'conditions';
  return null;
}
