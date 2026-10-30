// What a loop's card says beyond the core `Loop` (T39): the livestock notice, the hot-day water
// stops, and whether the loop options could be used. They ride on the loop record as optional
// fields (`LoopNotes`), set by `rankLoops`; loops saved before T39 have none of them.
import { PIN_RADIUS_M, type DogPin, type Line, type Loop, type Position } from '@offlead/core';

export interface LoopNotes {
  /**
   * Metres of the loop across farmland or pasture (the Worker's `livestockMeters`, from
   * GraphHopper). Missing when none, or when the router could not tell (ORS).
   */
  livestockM?: number;
  /**
   * Hot-day option only: the longest stretch of the loop between mapped drinking water (m),
   * counting round the loop; the whole loop when it passes none.
   */
  waterGapM?: number;
  /** Hot-day option only: how many mapped drinking water points the loop passes. */
  waterStops?: number;
  /** The loop came from the fallback router, which ignores the loop options. */
  modesIgnored?: true;
}

export type NotedLoop = Loop & LoopNotes;

/** The notes on a loop (none on loops saved before T39). */
export function loopNotes(loop: Loop): LoopNotes {
  return loop as NotedLoop;
}

/**
 * The livestock notice shows from this much farmland or pasture: a loop that only brushes a
 * field's edge, or crosses a corner, gets none.
 */
export const LIVESTOCK_NOTICE_M = 100;

/** The hot-day option asks for water about this often. */
export const WATER_EVERY_M = 1_500;
/** Up to this gap the card says "water about every ..."; past it, "bring some". */
export const WATER_GAP_OK_M = 2_000;

const RAD = Math.PI / 180;
const M_PER_DEG = 6_371_008.8 * RAD;

export interface WaterStops {
  /** The longest stretch without water (m); the whole loop when there is no stop. */
  gapM: number;
  stops: number;
}

/**
 * The water stops on a closed loop: water pins within `radiusM` of it, each placed at its
 * nearest point on the line, and the longest stretch between two of them, counting round the
 * loop from the last stop to the first.
 */
export function waterStops(
  line: Line,
  pins: readonly DogPin[],
  radiusM: number = PIN_RADIUS_M,
): WaterStops {
  if (line.length < 2) return { gapM: 0, stops: 0 };
  const first = line[0] as Position;
  const kx = M_PER_DEG * Math.cos(first[1] * RAD);
  const xy = line.map(([lng, lat]) => [(lng - first[0]) * kx, (lat - first[1]) * M_PER_DEG]);
  const along: number[] = [0];
  for (let i = 1; i < xy.length; i++) {
    const [ax, ay] = xy[i - 1]!;
    const [bx, by] = xy[i]!;
    along.push(along[i - 1]! + Math.hypot(bx! - ax!, by! - ay!));
  }
  const total = along[along.length - 1]!;
  const stops: number[] = [];
  for (const pin of pins) {
    if (pin.type !== 'water') continue;
    const px = (pin.lng - first[0]) * kx;
    const py = (pin.lat - first[1]) * M_PER_DEG;
    let best = Infinity;
    let at = 0;
    for (let i = 1; i < xy.length; i++) {
      const [ax, ay] = xy[i - 1] as [number, number];
      const [bx, by] = xy[i] as [number, number];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const d = Math.hypot(ax + t * dx - px, ay + t * dy - py);
      if (d < best) {
        best = d;
        at = along[i - 1]! + t * Math.sqrt(len2);
      }
    }
    if (best <= radiusM) stops.push(at);
  }
  if (stops.length === 0) return { gapM: total, stops: 0 };
  stops.sort((a, b) => a - b);
  let gap = total - stops[stops.length - 1]! + stops[0]!;
  for (let i = 1; i < stops.length; i++) gap = Math.max(gap, stops[i]! - stops[i - 1]!);
  return { gapM: gap, stops: stops.length };
}

/**
 * The hot-day option's lift to a loop's score: 0.15 (15 points of green share) with water at
 * least every `WATER_EVERY_M`, falling to 0 at twice that gap.
 */
export function waterBonus(gapM: number): number {
  const shortfall = Math.max(0, gapM - WATER_EVERY_M) / WATER_EVERY_M;
  return 0.15 * Math.max(0, 1 - shortfall);
}
