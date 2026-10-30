// A loop in a link, with no server (plan §3). The line goes in the link's fragment
// (`#/loop=...`): browsers never send a fragment to a server, so the Worker, Cloudflare's
// logs and any analytics see only the address without it. The receiving app reads it, shows
// the loop and removes the fragment from the address (sharedLoopBoot.ts).
//
// The line is simplified to at most MAX_POINTS points (Douglas-Peucker, a few metres of
// tolerance, widened until it fits) and written as bytes, then base64url:
//
//   version(1) | length in 10 m (varint) | green % (1, 255 = unknown) | name length (1) | name
//   | first point as zigzag varints of lat and lng in 0.00005 degrees (about 5 m)
//   | each next point as zigzag varints of the change
//
// About 2 bytes a point, so a 100-point loop is about 300 characters. Decoding trusts nothing:
// every size is capped and every failure comes back as a reason, never a throw.
import {
  decodePolyline,
  DEFAULT_PACE,
  encodePolyline,
  lineLengthMeters,
  loopId,
  type LatLng,
  type Line,
  type Loop,
  type Position,
} from '@offlead/core';

/** The fragment's key: the link is `<site>/#/loop=<payload>`. */
import { LOOP_FRAGMENT_PREFIX } from './sharedLoopBoot';

export { LOOP_FRAGMENT_PREFIX };
const VERSION = 1;
/** Most points a link carries. About 100 keeps the link to a few hundred characters. */
export const MAX_POINTS = 100;
/** Most points a link may carry when read: more is not one of our links. */
export const MAX_READ_POINTS = 200;
/** Longest payload read (characters). Ours are under 400; this stops a huge fragment early. */
export const MAX_PAYLOAD_CHARS = 1200;
/** Longest name kept, in bytes. */
export const MAX_NAME_BYTES = 40;
/** 1 unit = 0.00005 degrees: 5.6 m of latitude, 3.5 m of longitude in London. */
const SCALE = 20_000;
/** Loops shorter or longer than this are not a walk loop; the link is refused. */
export const MIN_LOOP_M = 100;
export const MAX_LOOP_M = 60_000;
const UNKNOWN_GREEN = 255;
/** Tolerances to try, in metres, until the line fits MAX_POINTS. */
const TOLERANCES_M = [4, 6, 9, 13, 19, 28, 40, 60, 90, 130, 200];

// -- simplifying -----------------------------------------------------------------

const M_PER_DEG = 111_320;

/** Distance (m) from a point to a segment, on a flat plane (x and y in metres). */
function segmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Douglas-Peucker: the fewest points of `line` that stay within `toleranceM` of it. Both ends
 * are always kept, and the order of the points is never changed.
 */
export function simplifyLine(line: Line, toleranceM: number): Line {
  if (line.length <= 2) return [...line];
  const lat0 = (line[0] as Position)[1];
  const kx = Math.cos((lat0 * Math.PI) / 180) * M_PER_DEG;
  const xs = line.map(([lng]) => lng * kx);
  const ys = line.map(([, lat]) => lat * M_PER_DEG);
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop() as [number, number];
    let far = -1;
    let farDistance = toleranceM;
    for (let i = from + 1; i < to; i++) {
      const d = segmentDistance(
        xs[i] as number,
        ys[i] as number,
        xs[from] as number,
        ys[from] as number,
        xs[to] as number,
        ys[to] as number,
      );
      if (d > farDistance) {
        far = i;
        farDistance = d;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([from, far], [far, to]);
    }
  }
  return line.filter((_, i) => keep[i] === 1);
}

/** Every `step`th point plus the last: the last resort when no tolerance gets the line short enough. */
function decimate(line: Line, max: number): Line {
  if (line.length <= max) return line;
  const out: Line = [];
  const step = (line.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(line[Math.round(i * step)] as Position);
  return out;
}

/** The line a link will carry: at most MAX_POINTS points, as faithful as that allows. */
export function simplifyForLink(line: Line): Line {
  for (const tolerance of TOLERANCES_M) {
    const simple = simplifyLine(line, tolerance);
    if (simple.length <= MAX_POINTS) return simple;
  }
  return decimate(simplifyLine(line, TOLERANCES_M[TOLERANCES_M.length - 1] as number), MAX_POINTS);
}

// -- bytes -----------------------------------------------------------------------

const zigzag = (n: number): number => (n < 0 ? -2 * n - 1 : 2 * n);
const unzigzag = (n: number): number => (n % 2 === 1 ? -(n + 1) / 2 : n / 2);

function pushVarint(out: number[], value: number): void {
  let v = value;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
}

const toBase64Url = (bytes: readonly number[]): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Takes the next varint, or null when the bytes run out or it is longer than any we write. */
class Reader {
  private i = 0;
  constructor(private readonly bytes: Uint8Array) {}
  get done(): boolean {
    return this.i >= this.bytes.length;
  }
  byte(): number | null {
    return this.i < this.bytes.length ? (this.bytes[this.i++] as number) : null;
  }
  take(n: number): Uint8Array | null {
    if (this.i + n > this.bytes.length) return null;
    const out = this.bytes.subarray(this.i, this.i + n);
    this.i += n;
    return out;
  }
  varint(): number | null {
    let result = 0;
    let factor = 1;
    for (let n = 0; n < 5; n++) {
      const b = this.byte();
      if (b === null) return null;
      result += (b & 0x7f) * factor;
      if (b < 0x80) return result;
      factor *= 0x80;
    }
    return null;
  }
}

// -- the link --------------------------------------------------------------------

/** What a link carries. */
export interface SharedLoop {
  /** The simplified line, [lng, lat]. */
  line: Line;
  /** Length in metres (the sender's figure when it agrees with the line, else the line's). */
  distanceM: number;
  /** 0-100, or null when the sender did not say. */
  greenPercent: number | null;
  /** The sender's name for the loop, or ''. */
  name: string;
}

/** The part of a `Loop` a link needs. */
export type LoopForLink = Pick<Loop, 'geometry' | 'distanceM' | 'greenShare' | 'autoName'>;

const encoder = new TextEncoder();

/** A control character or a line break: never part of a name. */
const isControl = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029;
};

/** Whole characters of `name` that fit in MAX_NAME_BYTES of UTF-8. */
function clipName(name: string): Uint8Array {
  let text = Array.from(name, (ch) => (isControl(ch) ? ' ' : ch))
    .join('')
    .trim();
  while (encoder.encode(text).length > MAX_NAME_BYTES)
    text = Array.from(text).slice(0, -1).join('');
  return encoder.encode(text.trim());
}

/** The fragment payload for a loop (what follows `#/loop=`). */
export function encodeLoopPayload(loop: LoopForLink): string {
  const line = simplifyForLink(decodePolyline(loop.geometry));
  const name = clipName(loop.autoName);
  const out: number[] = [VERSION];
  pushVarint(out, Math.min(Math.round(loop.distanceM / 10), 0x3fff_ffff));
  const green = Number.isFinite(loop.greenShare)
    ? Math.min(100, Math.max(0, Math.round(loop.greenShare * 100)))
    : UNKNOWN_GREEN;
  out.push(green, name.length, ...name);
  let lastLat = 0;
  let lastLng = 0;
  for (const [lng, lat] of line) {
    const ilat = Math.round(lat * SCALE);
    const ilng = Math.round(lng * SCALE);
    pushVarint(out, zigzag(ilat - lastLat));
    pushVarint(out, zigzag(ilng - lastLng));
    lastLat = ilat;
    lastLng = ilng;
  }
  return toBase64Url(out);
}

/** The whole link for a loop: `<origin>/#/loop=<payload>`. */
export function buildLoopLink(loop: LoopForLink, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/${LOOP_FRAGMENT_PREFIX}${encodeLoopPayload(loop)}`;
}

export type LoopLinkProblem =
  /** Not one of our links, or cut short. */
  | 'unreadable'
  /** Longer than any link we make. */
  | 'too-big'
  /** A version this app does not know. */
  | 'version'
  /** Readable, but not a walkable loop. */
  | 'not-a-loop';

export type DecodedLoopLink =
  { ok: true; loop: SharedLoop } | { ok: false; problem: LoopLinkProblem };

const bad = (problem: LoopLinkProblem): DecodedLoopLink => ({ ok: false, problem });

/** Reads a payload (what follows `#/loop=`). Never throws. */
export function decodeLoopPayload(payload: string): DecodedLoopLink {
  if (payload.length > MAX_PAYLOAD_CHARS) return bad('too-big');
  const bytes = fromBase64Url(payload);
  if (!bytes || bytes.length < 6) return bad('unreadable');
  const r = new Reader(bytes);
  if (r.byte() !== VERSION) return bad('version');
  const declared = r.varint();
  const green = r.byte();
  const nameLength = r.byte();
  if (declared === null || green === null || nameLength === null) return bad('unreadable');
  if (nameLength > MAX_NAME_BYTES) return bad('unreadable');
  const nameBytes = r.take(nameLength);
  if (!nameBytes) return bad('unreadable');
  let name = '';
  try {
    name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
  } catch {
    return bad('unreadable');
  }
  // A name is text to show, nothing else: no control characters, no line breaks.
  if (Array.from(name).some(isControl)) return bad('unreadable');

  const line: Line = [];
  let lat = 0;
  let lng = 0;
  while (!r.done) {
    const dLat = r.varint();
    const dLng = r.varint();
    if (dLat === null || dLng === null) return bad('unreadable');
    lat += unzigzag(dLat);
    lng += unzigzag(dLng);
    if (Math.abs(lat) > 90 * SCALE || Math.abs(lng) > 180 * SCALE) return bad('not-a-loop');
    line.push([lng / SCALE, lat / SCALE]);
    if (line.length > MAX_READ_POINTS) return bad('too-big');
  }
  if (line.length < 2) return bad('not-a-loop');
  const measured = lineLengthMeters(line);
  if (!(measured >= MIN_LOOP_M && measured <= MAX_LOOP_M)) return bad('not-a-loop');
  // The sender's figure counts the walked line; ours is the simplified one (slightly shorter).
  // Believe theirs only when it is close.
  const claimed = declared * 10;
  const distanceM = claimed >= measured * 0.95 && claimed <= measured * 1.3 ? claimed : measured;
  return {
    ok: true,
    loop: {
      line,
      distanceM,
      greenPercent: green <= 100 ? green : null,
      name,
    },
  };
}

/**
 * Reads an address fragment (`location.hash`). Null when it is not a loop link at all (some
 * other fragment: left alone); otherwise the decoded loop or the problem.
 */
export function decodeLoopFragment(hash: string): DecodedLoopLink | null {
  if (!hash.startsWith(LOOP_FRAGMENT_PREFIX)) return null;
  return decodeLoopPayload(hash.slice(LOOP_FRAGMENT_PREFIX.length));
}

/**
 * A `Loop` for a shared line, to show and to walk. What the sender's phone knew and ours does
 * not (dog spots, the off-lead estimate) is left empty: the map's own dog spots still show,
 * and the estimate reads "unknown" with no confidence. The id is the usual hash of the line,
 * so the same shared loop is saved once.
 */
export function loopFromShared(
  shared: SharedLoop,
  metresPerMinute: number = DEFAULT_PACE.metresPerMinute,
  now: number = Date.now(),
): Loop {
  const geometry = encodePolyline(shared.line);
  const first = shared.line[0] as Position;
  const start: LatLng = { lat: first[1], lng: first[0] };
  return {
    id: loopId(geometry),
    geometry,
    distanceM: shared.distanceM,
    estDurationSec: Math.round((shared.distanceM / metresPerMinute) * 60),
    greenShare: (shared.greenPercent ?? 0) / 100,
    offLead: { score: 0, confidence: 0, source: 'estimate' },
    pins: [],
    parksPassed: [],
    autoName: shared.name,
    seed: 0,
    start,
    createdAt: now,
  };
}
