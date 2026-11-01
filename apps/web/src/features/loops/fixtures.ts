// London loops for the fake hook, the dev page and the e2e tests. Generated
// from smooth closed curves that start and end at the query's start point, so
// the three loops of one query really do share a door, like a real result.
// Nothing here is anyone's recorded walk. Names are public London parks.
import {
  DEFAULT_PACE,
  decodePolyline,
  encodePolyline,
  loopId,
  goalToDistance,
  lineLengthMeters,
  type LatLng,
  type Line,
  type Loop,
  type Pin,
} from '@offlead/core';
import type { LoopQuery } from './contract';

/** Where the dev page and the e2e tests start from (Clapham Common, London). */
export const LONDON_START: LatLng = { lat: 51.4606, lng: -0.1428 };

interface Shape {
  /** Lengths relative to the goal: loops differ a little, as real picks do. */
  size: number;
  wobble: [number, number, number];
  /** Degrees; a shuffle turns the loops further, so they change shape and direction. */
  turn: number;
  name: string;
  parks: string[];
  green: number;
  offLead: number;
  confidence: number;
  pins: Pin[];
}

const SHAPES: Shape[] = [
  {
    size: 1,
    wobble: [0.22, 0.1, 0.04],
    turn: 20,
    name: 'Clapham Common and the ponds',
    parks: ['Clapham Common'],
    green: 0.84,
    offLead: 0.78,
    confidence: 0.6,
    pins: [],
  },
  {
    size: 0.97,
    wobble: [0.3, 0.06, 0.08],
    turn: 140,
    name: 'Wandsworth Common loop',
    parks: ['Wandsworth Common', 'Clapham Common'],
    green: 0.63,
    offLead: 0.55,
    confidence: 0.5,
    pins: [],
  },
  {
    size: 1.04,
    wobble: [0.15, 0.2, 0.05],
    turn: 250,
    name: 'Tooting Bec round trip',
    parks: ['Tooting Bec Common'],
    green: 0.48,
    offLead: 0.32,
    confidence: 0.4,
    pins: [],
  },
];

const ALT_NAMES: [name: string, park: string][] = [
  ['Battersea Park circuit', 'Battersea Park'],
  ['Brockwell Park and the lido', 'Brockwell Park'],
  ['Streatham Common stretch', 'Streatham Common'],
  ['Wimbledon Park lap', 'Wimbledon Park'],
  ['Dulwich Park loop', 'Dulwich Park'],
  ['Peckham Rye ramble', 'Peckham Rye Park'],
];

/** A closed, lopsided loop through `start`, `targetM` long, turned by `turnDeg`. */
export function smoothLoop(
  start: LatLng,
  targetM: number,
  wobble: [number, number, number],
  turnDeg: number,
): Line {
  const steps = 240;
  const local: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const r =
      1 +
      wobble[0] * Math.sin(2 * t + 0.6) +
      wobble[1] * Math.sin(3 * t + 1.9) +
      wobble[2] * Math.sin(5 * t);
    local.push([r * Math.cos(t) * 1.35, r * Math.sin(t)]);
  }
  // The curve starts at the origin and ends exactly on it.
  const first = local[0] as [number, number];
  const shifted = local.map(([x, y]) => [x - first[0], y - first[1]] as [number, number]);
  shifted[shifted.length - 1] = [0, 0];
  let length = 0;
  for (let i = 1; i < shifted.length; i++) {
    const a = shifted[i - 1] as [number, number];
    const b = shifted[i] as [number, number];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const scale = targetM / length;
  const angle = (turnDeg * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const metresPerLng = 111_320 * Math.cos((start.lat * Math.PI) / 180);
  return shifted.map(([x, y]) => {
    const sx = x * scale;
    const sy = y * scale;
    const east = sx * cos - sy * sin;
    const north = sx * sin + sy * cos;
    return [start.lng + east / metresPerLng, start.lat + north / 110_540] as [number, number];
  });
}

/** Up to three realistic loops for a query; `seed` is the shuffle count. */
export function makeLoops(query: LoopQuery, seed = 0, count = 3): Loop[] {
  const pace = DEFAULT_PACE;
  const target = goalToDistance(query.goal, pace).target;
  return SHAPES.slice(0, count).map((shape, k) => {
    const turn = shape.turn + seed * 47;
    const line = smoothLoop(query.start, target * shape.size, shape.wobble, turn);
    const geometry = encodePolyline(line);
    const distanceM = Math.round(lineLengthMeters(line));
    // After a shuffle the loops are new: new names, slightly different scores.
    const alt = seed > 0 ? ALT_NAMES[(seed * 3 + k) % ALT_NAMES.length] : undefined;
    return {
      id: loopId(geometry),
      geometry,
      distanceM,
      estDurationSec: Math.round((distanceM / pace.metresPerMinute) * 60),
      greenShare: Math.max(0.2, shape.green - seed * 0.03),
      offLead: {
        score: shape.offLead,
        confidence: shape.confidence,
        source: 'estimate' as const,
      },
      pins: shape.pins,
      parksPassed: alt ? [alt[1]] : shape.parks,
      autoName: alt ? alt[0] : shape.name,
      seed: seed * 10 + k,
      start: query.start,
      createdAt: Date.UTC(2026, 9, 27, 8, 0),
    };
  });
}

/**
 * Four dog spots along a fixture loop (water, two dog bins, a dog park), for the Play screenshots
 * (`?pins=1` on the fake hook, e2e/play-screenshots.spec.ts). Deterministic, public places only.
 */
export function fixturePins(loop: Loop): Pin[] {
  const line = decodePolyline(loop.geometry);
  const types = ['water', 'dog_bin', 'dog_park', 'dog_bin'] as const;
  return [0.12, 0.38, 0.62, 0.86].map((at, i) => {
    const [lng, lat] = line[Math.floor(at * (line.length - 1))]!;
    return { id: `osm:fx-${loop.id.slice(0, 6)}-${i}`, type: types[i]!, lat, lng };
  });
}

/** A query for tests and the dev page: 40 minutes from Clapham Common. */
export const LONDON_QUERY: LoopQuery = {
  goal: { kind: 'time', minutes: 40 },
  start: LONDON_START,
  startSource: 'gps',
};
