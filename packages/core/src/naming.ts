// Auto-names for loops (SPEC §8 F3: "Common & Pond loop") and the parks a
// loop passes (`Loop.parksPassed`).
//
// A park, garden or nature reserve counts as passed when at least
// MIN_PASS_M of the loop is inside the green area its label sits in (or, if
// the label isn't in any loaded green area, when the loop comes within
// LABEL_NEAR_M of the label). A pond or lake counts when the loop comes within
// WATER_NEAR_M of its label. The name uses the park walked longest, plus a
// pond if one is passed, else the second park:
//
//   "Clapham Common loop", "Clapham Common & Mount Pond loop", or, when that
//   gets long, "Common & Pond loop" (each name cut to its generic last word).
//
// With no named place, the loop is named by the direction it heads from the
// start ("North-east loop"), or "Local loop" when it stays close by.
// The words come from a `NameFormat`, so the app passes its own strings.
import type { LatLng, Line, Position } from './geo';
import type { NamedPlace } from './areaContext';
import { greenShare, lineLengthMeters, PreparedAreas, type AreaInput } from './geometry';

/** Loop length inside a park's green area that counts as passing it (m). */
export const MIN_PASS_M = 100;
/** A park label not inside any loaded green area counts within this distance (m). */
export const LABEL_NEAR_M = 30;
/** A pond or lake counts when the loop passes within this distance of its label (m). */
export const WATER_NEAR_M = 60;
/** Names joined with "&" longer than this are cut to their generic last words. */
export const MAX_JOINED_NAME = 28;
/** A loop whose middle is closer than this to the start is "local" (m). */
export const LOCAL_LOOP_M = 150;

/** Last words that say what kind of place it is; "Clapham Common" can become "Common". */
export const GENERIC_PLACE_WORDS = [
  'Common',
  'Park',
  'Green',
  'Heath',
  'Wood',
  'Woods',
  'Gardens',
  'Garden',
  'Fields',
  'Field',
  'Rec',
  'Meadow',
  'Meadows',
  'Pond',
  'Ponds',
  'Lake',
  'Reservoir',
  'Marshes',
  'Hill',
  'Square',
] as const;

export type Compass = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export interface NameFormat {
  /** "Clapham Common" → "Clapham Common loop". */
  loop: (names: string) => string;
  /** Between two names: " & ". */
  join: string;
  /** Fallback by direction: "North-east loop". */
  direction: Record<Compass, string>;
  /** Fallback for a loop that stays near the start. */
  local: string;
  /** Tells apart two loops with the same name: "Clapham Common loop (north)". */
  qualify: (name: string, direction: Compass) => string;
}

const COMPASS_WORDS: Record<Compass, string> = {
  n: 'north',
  ne: 'north-east',
  e: 'east',
  se: 'south-east',
  s: 'south',
  sw: 'south-west',
  w: 'west',
  nw: 'north-west',
};

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const DEFAULT_NAME_FORMAT: NameFormat = {
  loop: (names) => `${names} loop`,
  join: ' & ',
  direction: Object.fromEntries(
    Object.entries(COMPASS_WORDS).map(([k, w]) => [k, `${capitalise(w)} loop`]),
  ) as Record<Compass, string>,
  local: 'Local loop',
  qualify: (name, d) => `${name} (${COMPASS_WORDS[d]})`,
};

export interface PassedPlace {
  name: string;
  kind: NamedPlace['kind'];
  parkId?: string;
  /** Loop length inside the place's green area (m); 0 for water and label-only matches. */
  meters: number;
}

const RAD = Math.PI / 180;
const METRES_PER_DEGREE = 6_371_008.8 * RAD;

function toXY(origin: Position) {
  const kx = METRES_PER_DEGREE * Math.cos(origin[1] * RAD);
  return (p: Position): [number, number] => [
    (p[0] - origin[0]) * kx,
    (p[1] - origin[1]) * METRES_PER_DEGREE,
  ];
}

/** Shortest distance (m) from a point to a line. */
function distanceToLine(point: Position, line: Line): number {
  const xy = toXY(point);
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = xy(line[i]!);
    const [bx, by] = xy(line[i + 1]!);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t));
  }
  return best;
}

/**
 * Strips "(…)" and extra spaces: "Eagle Pond (east)" → "Eagle Pond". When only
 * the bracket says what the place is, the bracket wins: "Waterplay (Cock
 * Pond)" → "Cock Pond".
 */
export function cleanPlaceName(name: string): string {
  const outer = name
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const inner = /\(([^)]+)\)/.exec(name)?.[1]?.replace(/\s+/g, ' ').trim();
  if (inner && !genericWord(outer) && genericWord(inner)) return inner;
  return outer;
}

/**
 * The named places a loop passes, best first: parks (and gardens, nature
 * reserves, dog parks) by length walked inside them, then ponds and lakes.
 * Places sharing a name count once.
 */
export function placesPassed(
  line: Line,
  places: readonly NamedPlace[],
  green: readonly AreaInput[],
): PassedPlace[] {
  if (line.length < 2 || places.length === 0) return [];
  const length = lineLengthMeters(line);
  const xyBox = lineBox(line, Math.max(WATER_NEAR_M, LABEL_NEAR_M) + 10);
  const out = new Map<string, PassedPlace>();
  for (const place of places) {
    const [lng, lat] = place.position;
    const name = cleanPlaceName(place.name);
    if (!name) continue;
    let meters = 0;
    let passed = false;
    if (place.kind === 'water') {
      if (!inBox(xyBox, lng, lat)) continue;
      passed = distanceToLine(place.position, line) <= WATER_NEAR_M;
    } else {
      // A park's label can sit far from the stretch walked, so match on its
      // area: the polygons with the label's feature id, else those around it.
      const sameFeature =
        place.featureId === undefined
          ? []
          : green.filter((a) => featureIdOf(a) === place.featureId);
      const containing =
        sameFeature.length > 0 ? sameFeature : green.filter((a) => contains(a, place.position));
      if (containing.length > 0) {
        if (containing.some((a) => boxesOverlap(areaBox(a), xyBox))) {
          meters = greenShare(line, new PreparedAreas(containing)) * length;
        }
        passed = meters >= MIN_PASS_M;
      } else if (inBox(xyBox, lng, lat)) {
        passed = distanceToLine(place.position, line) <= LABEL_NEAR_M;
      }
    }
    if (!passed) continue;
    const prev = out.get(name);
    if (!prev || meters > prev.meters) {
      const entry: PassedPlace = { name, kind: place.kind, meters };
      const parkId = place.parkId ?? prev?.parkId;
      if (parkId) entry.parkId = parkId;
      out.set(name, entry);
    }
  }
  return [...out.values()].sort(
    (a, b) =>
      Number(a.kind === 'water') - Number(b.kind === 'water') ||
      b.meters - a.meters ||
      a.name.localeCompare(b.name),
  );
}

type Box = [number, number, number, number];

function lineBox(line: Line, marginM: number): Box {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of line) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const dLat = marginM / METRES_PER_DEGREE;
  const dLng = dLat / Math.cos(((minLat + maxLat) / 2) * RAD);
  return [minLng - dLng, minLat - dLat, maxLng + dLng, maxLat + dLat];
}

function inBox(box: Box, lng: number, lat: number) {
  return lng >= box[0] && lng <= box[2] && lat >= box[1] && lat <= box[3];
}

function featureIdOf(area: AreaInput): number | undefined {
  if (area.type !== 'Feature') return undefined;
  const id = (area.properties as { featureId?: unknown } | null)?.featureId;
  return typeof id === 'number' ? id : undefined;
}

function areaBox(area: AreaInput): Box {
  const g = area.type === 'Feature' ? area.geometry : area;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polys) {
    for (const [x, y] of poly[0] ?? []) {
      box[0] = Math.min(box[0], x!);
      box[1] = Math.min(box[1], y!);
      box[2] = Math.max(box[2], x!);
      box[3] = Math.max(box[3], y!);
    }
  }
  return box;
}

function boxesOverlap(a: Box, b: Box) {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

function inRing(ring: readonly (readonly number[])[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!;
    const yi = ring[i]![1]!;
    const xj = ring[j]![0]!;
    const yj = ring[j]![1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function contains(area: AreaInput, [x, y]: Position): boolean {
  const g = area.type === 'Feature' ? area.geometry : area;
  if (!g) return false;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  return polys.some(
    (poly) =>
      poly[0] !== undefined &&
      inRing(poly[0], x, y) &&
      !poly.slice(1).some((hole) => inRing(hole, x, y)),
  );
}

/** The compass direction from the start to the middle of the loop, or null when it stays close. */
export function loopDirection(line: Line, start: LatLng): Compass | null {
  if (line.length === 0) return null;
  const xy = toXY([start.lng, start.lat]);
  let sx = 0;
  let sy = 0;
  for (const p of line) {
    const [x, y] = xy(p);
    sx += x;
    sy += y;
  }
  const cx = sx / line.length;
  const cy = sy / line.length;
  if (Math.hypot(cx, cy) < LOCAL_LOOP_M) return null;
  const bearing = (Math.atan2(cx, cy) / RAD + 360) % 360;
  const order: Compass[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
  return order[Math.round(bearing / 45) % 8]!;
}

/** "Clapham Common" → "Common"; null when the last word isn't generic. */
export function genericWord(name: string): string | null {
  const last = name.split(' ').pop() ?? '';
  return (GENERIC_PLACE_WORDS as readonly string[]).includes(last) ? last : null;
}

/** The names part ("Clapham Common & Mount Pond"), or null when nothing named is passed. */
export function namesPart(
  passed: readonly PassedPlace[],
  join = DEFAULT_NAME_FORMAT.join,
): string | null {
  const first = passed.find((p) => p.kind !== 'water') ?? passed[0];
  if (!first) return null;
  const second =
    passed.find((p) => p !== first && p.kind === 'water') ??
    passed.find((p) => p !== first && p.kind !== 'water' && p.meters >= MIN_PASS_M * 2);
  if (!second) return first.name;
  const full = `${first.name}${join}${second.name}`;
  if (full.length <= MAX_JOINED_NAME) return full;
  const a = genericWord(first.name);
  const b = genericWord(second.name);
  if (a && b && a !== b) return `${a}${join}${b}`;
  return first.name;
}

/** How many extra places the "also passes" line names at most. */
export const MAX_ALSO_PASSES = 2;

/**
 * Places a loop really passes that its name doesn't already say: named water first (a
 * pond or lake within WATER_NEAR_M of the route), then parks, gardens and reserves
 * walked through. Names only, from the map data the loop was scored on: when that
 * data names nothing else, the answer is empty and no line is shown.
 */
export function alsoPasses(
  passed: readonly PassedPlace[],
  join = DEFAULT_NAME_FORMAT.join,
): string[] {
  const inName = namesPart(passed, join) ?? '';
  const rest = passed.filter((p) => !inName.includes(p.name));
  const water = rest.filter((p) => p.kind === 'water');
  const parks = rest.filter((p) => p.kind !== 'water');
  return [...water, ...parks].map((p) => p.name).slice(0, MAX_ALSO_PASSES);
}

/** One loop's auto-name. */
export function autoName(
  passed: readonly PassedPlace[],
  direction: Compass | null,
  format: NameFormat = DEFAULT_NAME_FORMAT,
): string {
  const names = namesPart(passed, format.join);
  if (names) return format.loop(names);
  return direction ? format.direction[direction] : format.local;
}

/**
 * Names for a set of loops shown together, kept distinct: a repeated name
 * gets its direction ("Clapham Common loop (north)"), then a number.
 */
export function nameLoops(
  loops: readonly { passed: readonly PassedPlace[]; direction: Compass | null }[],
  format: NameFormat = DEFAULT_NAME_FORMAT,
): string[] {
  const names = loops.map((l) => autoName(l.passed, l.direction, format));
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const qualified = names.map((n, i) => {
    const d = loops[i]!.direction;
    return counts.get(n)! > 1 && d && !Object.values(format.direction).includes(n)
      ? format.qualify(n, d)
      : n;
  });
  const used = new Map<string, number>();
  return qualified.map((n) => {
    const k = (used.get(n) ?? 0) + 1;
    used.set(n, k);
    return k === 1 ? n : `${n} ${k}`;
  });
}
