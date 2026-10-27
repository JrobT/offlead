// Router spike clients: local GraphHopper and BRouter servers (see
// router-servers.sh) and openrouteservice. Each returns the loop line, its
// length and router-agnostic way kinds.
//
// openrouteservice responses are cached on disk (keyed by request), so
// re-runs don't spend the daily quota. The key is read from the Worker's
// .dev.vars and never printed.

import { type Line, type Position } from '@offlead/core';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  brouterWayKind,
  highwayKind,
  mergeWayKinds,
  orsWayKind,
  type WayKinds,
} from './router-metrics';

export interface RoutedLoop {
  line: Line;
  distanceM: number;
  kinds: WayKinds;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ GraphHopper

interface GhResponse {
  message?: string;
  paths?: {
    distance: number;
    points: { coordinates: number[][] };
    details?: { road_class?: [number, number, string][] };
  }[];
}

async function ghPost(base: string, body: Record<string, unknown>): Promise<RoutedLoop | null> {
  const res = await fetch(`${base}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: 'foot_green',
      'ch.disable': true,
      points_encoded: false,
      instructions: false,
      calc_points: true,
      details: ['road_class'],
      ...body,
    }),
  });
  const json = (await res.json()) as GhResponse;
  const path = json.paths?.[0];
  if (!res.ok || !path) return null;
  const line = path.points.coordinates.map(([x, y]) => [x!, y!] as Position);
  const kinds = mergeWayKinds(
    (path.details?.road_class ?? []).map(([a, b, rc]) => [a, b, highwayKind(rc)]),
  );
  return { line, distanceM: path.distance, kinds };
}

/** GraphHopper's own round trip (flexible mode). */
export function ghRoundTrip(
  base: string,
  start: Position,
  distance: number,
  seed: number,
  opts: { points?: number; profile?: string; heading?: number; customModel?: object } = {},
) {
  // round_trip.points N makes N - 1 waypoints, each a leg of distance / (N + 1)
  // and 360 / N degrees on from the last: 2 (the default for short loops) is
  // out to one point and back by another way.
  return ghPost(base, {
    points: [start],
    algorithm: 'round_trip',
    'round_trip.distance': Math.round(distance),
    'round_trip.seed': seed,
    ...(opts.points ? { 'round_trip.points': opts.points } : {}),
    ...(opts.heading !== undefined ? { headings: [Math.round(opts.heading)] } : {}),
    ...(opts.profile ? { profile: opts.profile } : {}),
    // Merged into the profile's model by GraphHopper (flexible mode only).
    ...(opts.customModel ? { custom_model: opts.customModel } : {}),
  });
}

/** start → waypoints → start; `pass_through` forbids U-turns at the waypoints. */
export function ghVia(
  base: string,
  coords: Position[],
  opts: { passThrough?: boolean; profile?: string; customModel?: object } = {},
) {
  return ghPost(base, {
    points: coords,
    ...(opts.passThrough ? { pass_through: true } : {}),
    ...(opts.profile ? { profile: opts.profile } : {}),
    ...(opts.customModel ? { custom_model: opts.customModel } : {}),
  });
}

/**
 * Snaps a recorded GPS walk onto the network with GraphHopper's /match (its
 * map-matching), so it gets way kinds and can be scored like a router loop.
 * Uses the stock foot profile, so the match isn't biased toward paths.
 */
export async function ghMatch(
  base: string,
  track: Position[],
  times: number[],
  gpsAccuracyM = 15,
): Promise<RoutedLoop | null> {
  const pts = track
    .map(
      ([x, y], i) =>
        `<trkpt lat="${y.toFixed(7)}" lon="${x.toFixed(7)}"><time>${new Date(times[i]!).toISOString()}</time></trkpt>`,
    )
    .join('');
  const gpx = `<?xml version="1.0"?><gpx version="1.1" creator="offlead-spike"><trk><trkseg>${pts}</trkseg></trk></gpx>`;
  const qs = `profile=foot&points_encoded=false&instructions=false&details=road_class&gps_accuracy=${gpsAccuracyM}`;
  const res = await fetch(`${base}/match?${qs}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/gpx+xml' },
    body: gpx,
  });
  const json = (await res.json()) as GhResponse;
  const path = json.paths?.[0];
  if (!res.ok || !path) return null;
  return {
    line: path.points.coordinates.map(([x, y]) => [x!, y!] as Position),
    distanceM: path.distance,
    kinds: mergeWayKinds(
      (path.details?.road_class ?? []).map(([a, b, rc]) => [a, b, highwayKind(rc)]),
    ),
  };
}

// ----------------------------------------------------------------- BRouter

interface BrouterResponse {
  features?: {
    geometry: { coordinates: number[][] };
    properties: { 'track-length': string; messages?: string[][] };
  }[];
}

/**
 * Way kinds from BRouter's `messages` table: one row per way change, at the
 * point where that way's stretch ends (lon/lat in micro-degrees).
 */
export function brouterKinds(coords: number[][], messages: string[][]): WayKinds {
  const header = messages[0] ?? [];
  const iLon = header.indexOf('Longitude');
  const iLat = header.indexOf('Latitude');
  const iTags = header.indexOf('WayTags');
  const key = (lon: number, lat: number) => `${Math.round(lon * 1e6)},${Math.round(lat * 1e6)}`;
  const kinds: WayKinds = [];
  let from = 0;
  let cursor = 0;
  for (const row of messages.slice(1)) {
    const target = `${row[iLon]},${row[iLat]}`;
    let to = -1;
    for (let i = Math.max(cursor, from + 1); i < coords.length; i++) {
      if (key(coords[i]![0]!, coords[i]![1]!) === target) {
        to = i;
        break;
      }
    }
    if (to < 0) continue;
    kinds.push([from, to, brouterWayKind(row[iTags] ?? '')]);
    from = to;
    cursor = to;
  }
  if (from < coords.length - 1) kinds.push([from, coords.length - 1, 'other']);
  return mergeWayKinds(kinds);
}

async function brouterGet(base: string, params: Record<string, string>) {
  const qs = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const res = await fetch(`${base}/brouter?${qs}&format=geojson&alternativeidx=0`);
  if (!res.ok) return null;
  const json = (await res.json()) as BrouterResponse;
  const f = json.features?.[0];
  if (!f) return null;
  const coords = f.geometry.coordinates;
  return {
    line: coords.map(([x, y]) => [x!, y!] as Position),
    distanceM: Number(f.properties['track-length']),
    kinds: brouterKinds(coords, f.properties.messages ?? []),
  } satisfies RoutedLoop;
}

const lonlats = (coords: Position[]) =>
  coords.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`).join('|');

export function brouterVia(base: string, coords: Position[], profile = 'offlead-walk') {
  return brouterGet(base, { lonlats: lonlats(coords), profile });
}

/**
 * BRouter's round-trip engine (engineMode=4, BRouter ≥ 1.7): waypoints on a
 * circle of `radius` around the start, spanning half a circle centred on
 * `direction`.
 */
export function brouterRoundTrip(
  base: string,
  start: Position,
  radius: number,
  direction: number,
  points = 5,
  profile = 'offlead-walk',
) {
  return brouterGet(base, {
    lonlats: lonlats([start]),
    profile,
    engineMode: '4',
    roundTripDistance: String(Math.round(radius)),
    roundTripPoints: String(points),
    direction: String(Math.round(direction) % 360),
  });
}

// --------------------------------------------------------- openrouteservice

const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';
/** 40 requests a minute. */
const ORS_SPACING_MS = 1700;

export interface OrsClient {
  route(body: Record<string, unknown>): Promise<RoutedLoop | null>;
  stats: { network: number; cached: number; failed: number };
}

export function orsClient(devVarsPath: string, cacheDir: string): OrsClient {
  mkdirSync(cacheDir, { recursive: true });
  let key: string | undefined;
  const stats = { network: 0, cached: 0, failed: 0 };
  return {
    stats,
    async route(body) {
      const full = { instructions: false, elevation: false, extra_info: ['waytype'], ...body };
      const hash = createHash('sha256').update(JSON.stringify(full)).digest('hex').slice(0, 24);
      const file = join(cacheDir, `${hash}.json`);
      let json: unknown;
      if (existsSync(file)) {
        stats.cached++;
        json = JSON.parse(readFileSync(file, 'utf8'));
      } else {
        key ??= /^ORS_API_KEY=(.+)$/m.exec(readFileSync(devVarsPath, 'utf8'))?.[1]?.trim();
        if (!key) throw new Error(`ORS_API_KEY missing from ${devVarsPath}`);
        const res = await fetch(ORS_URL, {
          method: 'POST',
          headers: { Authorization: key, 'Content-Type': 'application/json' },
          body: JSON.stringify(full),
        });
        stats.network++;
        await sleep(ORS_SPACING_MS);
        if (!res.ok) {
          stats.failed++;
          // Cache refusals too (e.g. unroutable waypoints), but not quota or server errors.
          const text = await res.text();
          if (res.status === 400 || res.status === 404) {
            writeFileSync(file, JSON.stringify({ error: res.status, text: text.slice(0, 300) }));
          }
          return null;
        }
        json = await res.json();
        writeFileSync(file, JSON.stringify(json));
      }
      const f = (
        json as {
          features?: {
            geometry: { coordinates: number[][] };
            properties: {
              summary: { distance: number };
              extras?: { waytype?: { values: [number, number, number][] } };
            };
          }[];
        }
      ).features?.[0];
      if (!f) return null;
      return {
        line: f.geometry.coordinates.map(([x, y]) => [x!, y!] as Position),
        distanceM: f.properties.summary.distance,
        kinds: mergeWayKinds(
          (f.properties.extras?.waytype?.values ?? []).map(([a, b, t]) => [a, b, orsWayKind(t)]),
        ),
      };
    },
  };
}
