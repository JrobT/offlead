// Postcode data for the app's own lookup (no third party): OS Code-Point Open
// for Great Britain, and sector positions from OpenStreetMap for Northern
// Ireland (Code-Point Open has no BT postcodes, and the open NI alternatives
// are not open: see docs/runbook.md, "Postcode data").
//
// Pure helpers; the I/O is in pipeline/postcodes.ts and postcodes-bt.ts.
import {
  encodePostcodeShard,
  normalisePostcode,
  postcodeArea,
  toStep,
  type PostcodePoint,
  type PostcodeShard,
} from '@offlead/core';
import { toWgs84 } from './os-greenspace';

export interface CodePointRow {
  postcode: string;
  /** Positional quality: 10 best (within the building) ... 90 no position. */
  quality: number;
  easting: number;
  northing: number;
}

/** OS's "no coordinates" quality (the row's position is 0, 0). */
export const NO_POSITION_QUALITY = 90;

/**
 * One line of a Code-Point Open CSV (no header):
 * `"SW1A 1AA",10,529090,179645,"E92000001",...`. Null for a line that isn't a
 * postcode row. Postcodes are written in a fixed 7-character form ("B1  1AA"),
 * so they are normalised here.
 */
export function parseCodePointLine(line: string): CodePointRow | null {
  const cells = line.split(',');
  if (cells.length < 4) return null;
  const postcode = normalisePostcode((cells[0] ?? '').replaceAll('"', ''));
  const [quality, easting, northing] = cells.slice(1, 4).map(Number);
  if (!postcode || !Number.isFinite(quality) || !Number.isFinite(easting)) return null;
  if (!Number.isFinite(northing)) return null;
  return { postcode, quality: quality!, easting: easting!, northing: northing! };
}

/** A Code-Point row as a position in WGS84, or null when OS has no position for it. */
export function codePointToPoint(row: CodePointRow): PostcodePoint | null {
  if (row.quality >= NO_POSITION_QUALITY || (row.easting === 0 && row.northing === 0)) return null;
  const [lng, lat] = toWgs84.forward([row.easting, row.northing]) as [number, number];
  return { postcode: row.postcode, lat, lng };
}

/** Points grouped by postcode area, areas sorted. */
export function groupByArea(points: Iterable<PostcodePoint>): Map<string, PostcodePoint[]> {
  const out = new Map<string, PostcodePoint[]>();
  for (const p of points) {
    const area = postcodeArea(p.postcode);
    const list = out.get(area) ?? [];
    list.push(p);
    out.set(area, list);
  }
  return new Map([...out.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/** Distance in metres between two points (equirectangular: fine at these scales). */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const k = Math.PI / 180;
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6_371_000;
}

export interface CoarseOptions {
  /** Fewest address points a sector or district needs to get a position. */
  minPoints: number;
  /** Points further than this from their district's median are mistakes and dropped. */
  maxFromDistrictMetres: number;
}

export const COARSE_DEFAULTS: CoarseOptions = { minPoints: 3, maxFromDistrictMetres: 15_000 };

/**
 * Sector ("BT7 1") and district ("BT7") positions from many tagged addresses:
 * the median of each, after dropping points far from their district's median
 * (a mistyped tag). Positions in whole `POSTCODE_STEP_DEG` steps.
 */
export function coarseCentroids(
  points: readonly PostcodePoint[],
  options: CoarseOptions = COARSE_DEFAULTS,
): Required<Pick<PostcodeShard, 'sectors' | 'districts'>> {
  const byDistrict = new Map<string, PostcodePoint[]>();
  for (const p of points) {
    const outward = p.postcode.split(' ')[0]!;
    const list = byDistrict.get(outward) ?? [];
    list.push(p);
    byDistrict.set(outward, list);
  }
  const sectors: Record<string, [number, number]> = {};
  const districts: Record<string, [number, number]> = {};
  const centre = (list: PostcodePoint[]) => ({
    lat: median(list.map((p) => p.lat)),
    lng: median(list.map((p) => p.lng)),
  });
  const pair = (c: { lat: number; lng: number }): [number, number] => [
    toStep(c.lat),
    toStep(c.lng),
  ];
  for (const outward of [...byDistrict.keys()].sort()) {
    const all = byDistrict.get(outward)!;
    if (all.length < options.minPoints) continue;
    const first = centre(all);
    const kept = all.filter((p) => metresBetween(p, first) <= options.maxFromDistrictMetres);
    if (kept.length < options.minPoints) continue;
    districts[outward] = pair(centre(kept));
    const bySector = new Map<string, PostcodePoint[]>();
    for (const p of kept) {
      const key = p.postcode.slice(0, -2);
      const list = bySector.get(key) ?? [];
      list.push(p);
      bySector.set(key, list);
    }
    for (const key of [...bySector.keys()].sort()) {
      const list = bySector.get(key)!;
      if (list.length >= options.minPoints) sectors[key] = pair(centre(list));
    }
  }
  return { sectors, districts };
}

/**
 * A postcode and a position from one OpenStreetMap feature exported by
 * `osmium export -f geojsonseq` (an address point, or the middle of a
 * building's outline), or null when it has no Northern Ireland postcode.
 */
export function osmPostcodePoint(feature: {
  properties?: Record<string, unknown> | null;
  geometry?: { type: string; coordinates: unknown } | null;
}): PostcodePoint | null {
  const props = feature.properties ?? {};
  const raw = props['addr:postcode'] ?? props.postal_code;
  if (typeof raw !== 'string') return null;
  const postcode = normalisePostcode(raw);
  if (!postcode || postcodeArea(postcode) !== 'BT') return null;
  const coords: number[][] = [];
  const collect = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
      coords.push(c as number[]);
    } else if (Array.isArray(c)) c.forEach(collect);
  };
  collect(feature.geometry?.coordinates);
  if (coords.length === 0) return null;
  const lngs = coords.map((c) => c[0]!);
  const lats = coords.map((c) => c[1]!);
  const lng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  const lat = (Math.min(...lats) + Math.max(...lats)) / 2;
  if (!insideNorthernIreland({ lat, lng })) return null;
  return { postcode, lat, lng };
}

/** A generous box around Northern Ireland. */
export function insideNorthernIreland(p: { lat: number; lng: number }): boolean {
  return p.lat >= 53.9 && p.lat <= 55.45 && p.lng >= -8.3 && p.lng <= -5.3;
}

/** The committed Northern Ireland input (`pipeline/data/bt-sectors.json`). */
export interface BtSectorsFile {
  source: string;
  licence: string;
  attribution: string;
  /** The OpenStreetMap extract's date. */
  dataDate: string;
  addressPoints: number;
  sectors: Record<string, [number, number]>;
  districts: Record<string, [number, number]>;
}

/** The sector file as Prettier would write it: one entry per line, so diffs stay readable. */
export function formatBtFile(file: BtSectorsFile): string {
  const table = (rows: Record<string, [number, number]>) =>
    Object.entries(rows)
      .map(([k, [lat, lng]]) => `    ${JSON.stringify(k)}: [${lat}, ${lng}]`)
      .join(',\n');
  const { sectors, districts, ...meta } = file;
  const head = Object.entries(meta).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return `{\n${head.join(',\n')},\n  "sectors": {\n${table(sectors)}\n  },\n  "districts": {\n${table(districts)}\n  }\n}\n`;
}

export interface AreaFile {
  area: string;
  shard: PostcodeShard;
  postcodes: number;
}

/** The area files: one per GB area from Code-Point Open, plus BT from the sector file. */
export function buildAreaFiles(
  gb: Iterable<PostcodePoint>,
  bt: Pick<BtSectorsFile, 'sectors' | 'districts'> | null,
): AreaFile[] {
  const files: AreaFile[] = [];
  for (const [area, list] of groupByArea(gb)) {
    if (area === 'BT') throw new Error('Code-Point Open should have no BT postcodes');
    files.push({ area, shard: encodePostcodeShard(area, list), postcodes: list.length });
  }
  if (bt) {
    files.push({ area: 'BT', shard: encodePostcodeShard('BT', [], bt), postcodes: 0 });
  }
  return files.sort((a, b) => (a.area < b.area ? -1 : 1));
}

/** Cloudflare Pages: at most 20,000 files and 25 MiB per file. */
export const PAGES_MAX_FILE_BYTES = 25 * 1024 * 1024;

export interface BuildCheck {
  ok: boolean;
  problems: string[];
}

/**
 * Public places whose position we know, to prove the conversion end to end
 * (never a personal postcode): each must come out within `withinMetres`.
 */
export const LANDMARKS: readonly {
  postcode: string;
  lat: number;
  lng: number;
  withinMetres: number;
}[] = [
  // Buckingham Palace.
  { postcode: 'SW1A 1AA', lat: 51.501, lng: -0.1416, withinMetres: 300 },
  // Central Edinburgh (Princes Street): the postcode is in the city centre.
  { postcode: 'EH1 2NG', lat: 55.9533, lng: -3.1883, withinMetres: 2_000 },
  // 10 Downing Street.
  { postcode: 'SW1A 2AA', lat: 51.5034, lng: -0.1276, withinMetres: 300 },
];

/**
 * Checks a build before it is written: enough postcodes, every area present,
 * each file within Pages' limit.
 */
export function checkBuild(input: {
  files: { area: string; bytes: number; postcodes: number }[];
  minPostcodes: number;
  expectedAreas: number;
}): BuildCheck {
  const problems: string[] = [];
  const total = input.files.reduce((n, f) => n + f.postcodes, 0);
  if (total < input.minPostcodes) {
    problems.push(`only ${total} postcodes (expected at least ${input.minPostcodes})`);
  }
  if (input.files.length < input.expectedAreas) {
    problems.push(`only ${input.files.length} areas (expected ${input.expectedAreas})`);
  }
  for (const f of input.files) {
    if (f.bytes > PAGES_MAX_FILE_BYTES) problems.push(`${f.area}: ${f.bytes} bytes is over 25 MiB`);
  }
  return { ok: problems.length === 0, problems };
}
