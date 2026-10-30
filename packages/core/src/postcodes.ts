import type { LatLng } from './geo';

/**
 * Postcode lookup on the phone, from our own data (no third party).
 *
 * The pipeline (`pipeline/postcodes.ts`) writes one file per postcode area
 * (the letters: `SW`, `EH`, `BT`), and the app fetches only the file for the
 * area typed, from our own site. So the one thing that leaves the phone is the
 * area, which is far coarser than the ~500 m square a loop request names
 * (decision 67). This module is the file format, shared by the writer and the
 * reader so the two can't drift.
 */

/** Outward code (A9, A99, AA9, AA99, A9A, AA9A) then inward code (9AA). */
const POSTCODE = /^([A-Z]{1,2}[0-9][A-Z0-9]?)\s?([0-9][ABD-HJLNP-UW-Z]{2})$/;
const MAX_QUERY_LENGTH = 16;

/**
 * Normalises a UK postcode ("sw4 0aa", "SW40AA") to "SW4 0AA", or null when it
 * is not one. GIR 0AA (the old Girobank code) is accepted. Full postcodes only.
 */
export function normalisePostcode(q: string): string | null {
  const compact = q.trim().replace(/\s+/g, ' ').toUpperCase();
  if (compact.length > MAX_QUERY_LENGTH) return null;
  if (compact.replace(/\s+/g, '') === 'GIR0AA') return 'GIR 0AA';
  const m = POSTCODE.exec(compact);
  return m ? `${m[1]} ${m[2]}` : null;
}

/** The area of a normalised postcode: its leading letters ("SW4 0AA" → "SW", "M1 1AE" → "M"). */
export function postcodeArea(postcode: string): string {
  return /^[A-Z]+/.exec(postcode)?.[0] ?? '';
}

/** Coordinates are stored as whole numbers of this many degrees: 0.0001° is about 11 m. */
export const POSTCODE_STEP_DEG = 1e-4;

export const POSTCODE_SHARD_VERSION = 1;

/**
 * One area's file. Every position is `[lat, lng]` in whole steps of
 * `POSTCODE_STEP_DEG`.
 *
 * - `units`: full postcodes, by outward code. For each: the inward codes,
 *   sorted and run together (3 characters each), then their positions as one
 *   flat list, the first absolute and each next one the difference from the
 *   one before (small numbers, which compress well).
 * - `sectors` and `districts`: one position per sector ("BT7 1") or district
 *   ("BT7"), for areas where open data has no full postcodes (Northern
 *   Ireland). A full postcode is found there by its sector, then its district.
 */
export interface PostcodeShard {
  v: typeof POSTCODE_SHARD_VERSION;
  area: string;
  units?: Record<string, [inward: string, deltas: number[]]>;
  sectors?: Record<string, [number, number]>;
  districts?: Record<string, [number, number]>;
}

export interface PostcodePoint {
  postcode: string;
  lat: number;
  lng: number;
}

export const toStep = (deg: number) => Math.round(deg / POSTCODE_STEP_DEG);
const fromStep = (step: number) => Number((step * POSTCODE_STEP_DEG).toFixed(4));

/** Writes one area's file from its full postcodes (normalised, all in `area`) and any coarser positions. */
export function encodePostcodeShard(
  area: string,
  points: readonly PostcodePoint[],
  coarse: Pick<PostcodeShard, 'sectors' | 'districts'> = {},
): PostcodeShard {
  const byOutward = new Map<string, PostcodePoint[]>();
  for (const p of points) {
    const [outward, inward] = p.postcode.split(' ');
    if (!outward || inward?.length !== 3 || postcodeArea(p.postcode) !== area) {
      throw new Error(`not a normalised ${area} postcode: ${p.postcode}`);
    }
    const list = byOutward.get(outward) ?? [];
    list.push(p);
    byOutward.set(outward, list);
  }
  const shard: PostcodeShard = { v: POSTCODE_SHARD_VERSION, area };
  if (byOutward.size > 0) {
    const units: NonNullable<PostcodeShard['units']> = {};
    for (const outward of [...byOutward.keys()].sort()) {
      const list = byOutward.get(outward)!.sort((a, b) => (a.postcode < b.postcode ? -1 : 1));
      let inward = '';
      const deltas: number[] = [];
      let lat = 0;
      let lng = 0;
      for (const p of list) {
        const code = p.postcode.slice(-3);
        if (inward.endsWith(code) && inward.length > 0) {
          throw new Error(`duplicate postcode: ${p.postcode}`);
        }
        inward += code;
        const nextLat = toStep(p.lat);
        const nextLng = toStep(p.lng);
        deltas.push(nextLat - lat, nextLng - lng);
        lat = nextLat;
        lng = nextLng;
      }
      units[outward] = [inward, deltas];
    }
    shard.units = units;
  }
  if (coarse.sectors && Object.keys(coarse.sectors).length > 0) shard.sectors = coarse.sectors;
  if (coarse.districts && Object.keys(coarse.districts).length > 0) {
    shard.districts = coarse.districts;
  }
  return shard;
}

export type PostcodePrecision = 'postcode' | 'sector' | 'district';

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && isInt(v[0]) && isInt(v[1]);

function point(lat: number, lng: number): LatLng | null {
  const p = { lat: fromStep(lat), lng: fromStep(lng) };
  // Anything outside the UK and its islands is a broken file, not a place.
  if (p.lat < 49 || p.lat > 61 || p.lng < -9 || p.lng > 2.5) return null;
  return p;
}

/** Whether a fetched file looks like an area's file (the reader checks each entry it uses too). */
export function isPostcodeShard(json: unknown, area: string): json is PostcodeShard {
  if (typeof json !== 'object' || json === null) return false;
  const s = json as Record<string, unknown>;
  const isRecord = (v: unknown) =>
    v === undefined || (typeof v === 'object' && v !== null && !Array.isArray(v));
  return (
    s.v === POSTCODE_SHARD_VERSION &&
    s.area === area &&
    isRecord(s.units) &&
    isRecord(s.sectors) &&
    isRecord(s.districts)
  );
}

/**
 * Finds a normalised postcode in its area's file: the postcode itself, else
 * (where the file has no full postcodes for that district) its sector, then
 * its district. Null when it isn't there.
 */
export function findPostcode(
  shard: PostcodeShard,
  postcode: string,
): { point: LatLng; precision: PostcodePrecision } | null {
  const [outward = '', inward = ''] = postcode.split(' ');
  const own = Object.hasOwn;
  const units = shard.units && own(shard.units, outward) ? shard.units[outward] : undefined;
  if (units) {
    const [codes, deltas] = units;
    if (typeof codes !== 'string' || !Array.isArray(deltas)) return null;
    // Inward codes start with a digit and end in two letters, so a match is always on a
    // 3-character boundary.
    const at = codes.indexOf(inward);
    if (at < 0 || at % 3 !== 0 || deltas.length < (at / 3 + 1) * 2) return null;
    let lat = 0;
    let lng = 0;
    for (let i = 0; i <= at / 3; i++) {
      const dLat = deltas[2 * i];
      const dLng = deltas[2 * i + 1];
      if (!isInt(dLat) || !isInt(dLng)) return null;
      lat += dLat;
      lng += dLng;
    }
    const p = point(lat, lng);
    return p && { point: p, precision: 'postcode' };
  }
  const sectorKey = `${outward} ${inward.charAt(0)}`;
  const sector = shard.sectors && own(shard.sectors, sectorKey) ? shard.sectors[sectorKey] : null;
  if (isPair(sector)) {
    const p = point(sector[0], sector[1]);
    return p && { point: p, precision: 'sector' };
  }
  const district =
    shard.districts && own(shard.districts, outward) ? shard.districts[outward] : null;
  if (isPair(district)) {
    const p = point(district[0], district[1]);
    return p && { point: p, precision: 'district' };
  }
  return null;
}
