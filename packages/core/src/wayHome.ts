// "Find a way home from here" on the phone (SPEC decision 67): no router and no
// request, so it is instant, works offline and sends no position anywhere.
//
// With a loop (the one on screen, a closed `[lng, lat]` line whose first vertex
// is where the walker's loop starts):
//
// 1. From the walker, a short connector to the nearest point on the loop. Over
//    `offLoopM` (150 m) it is a straight line across ground we know nothing
//    about, and the result says so (`straightLeg`).
// 2. Round the loop, whichever way is shorter, to its first vertex.
// 3. From there to where the walk began, if that is somewhere else: back along
//    the walker's own track from where it first reached the loop's start
//    (the way they came), or, without one, a straight hop.
//
// Without a loop (a free walk), the walker's own track reversed and simplified
// (Douglas-Peucker, `simplifyM`), from where they are to where they began. It
// joins the track where it first came within `trackReachM` of the walker, so a
// wander out and back round is not retraced.
//
// The connector is always drawn, even when short, so the line starts at the
// walker's dot and the off-route detector, which follows this line once it is
// shown, does not call them off it straight away.
//
// Pure, DOM-free and Node-free.
import { DEFAULT_PACE } from './goal';
import type { Line, Position } from './geo';
import { distanceMeters, lineLengthMeters } from './geometry';
import { PreparedRoute, toPosition, type PointInput } from './routeLine';

export interface WayHomeOptions {
  /** A connector or final hop longer than this is flagged as a straight leg (m). Default 150. */
  offLoopM?: number;
  /** The track counts as having reached the loop's start within this distance (m). Default 50. */
  trackReachM?: number;
  /** Douglas-Peucker tolerance for a reversed track (m). Default 10. */
  simplifyM?: number;
  /** The walk's start and the loop's start closer than this are the same place (m). Default 15. */
  samePlaceM?: number;
  /** Walking pace for the duration (m/min). Default DEFAULT_PACE (72). */
  metresPerMinute?: number;
}

export const WAY_HOME_DEFAULTS: Required<WayHomeOptions> = {
  offLoopM: 150,
  trackReachM: 50,
  simplifyM: 10,
  samePlaceM: 15,
  metresPerMinute: DEFAULT_PACE.metresPerMinute,
};

export interface WayHomeInput {
  /** Where the walker is now. */
  position: PointInput;
  /** Where the walk began. */
  start: PointInput;
  /** The loop on screen (closed; first vertex is its start), or null for a free walk. */
  loop?: Line | null;
  /** The walker's own track so far, oldest first. */
  track?: Line | null;
}

export interface WayHome {
  /** From the walker to the walk's start, `[lng, lat]`; at least 2 points. */
  coordinates: Line;
  distanceMeters: number;
  durationSeconds: number;
  /** What the way follows: the loop, the walker's own track, or neither (straight). */
  source: 'loop' | 'track' | 'straight';
  /** True when part of it is a straight line longer than `offLoopM`, across unknown ground. */
  straightLeg: boolean;
  /** Total length of those straight legs (m); 0 without one. */
  straightMeters: number;
}

/** The way from `position` back to `start`, following the loop or the track. */
export function wayHome(input: WayHomeInput, options: WayHomeOptions = {}): WayHome {
  const o = { ...WAY_HOME_DEFAULTS, ...options };
  const here = toPosition(input.position);
  const start = toPosition(input.start);
  const track = (input.track ?? []).filter(isFinitePosition);
  const loop = closeLoop((input.loop ?? []).filter(isFinitePosition));

  const out = new Builder(here);
  let source: WayHome['source'];

  const route = loop.length >= 3 ? new PreparedRoute(loop) : null;
  if (route && route.vertexCount >= 3 && route.lengthM > 0) {
    source = 'loop';
    const hit = route.nearestTo(here)!;
    const snapped = route.toPosition(hit.x, hit.y);
    out.straight(snapped, o.offLoopM);
    // Round the loop the shorter way to its first vertex (which is also its last).
    const forward = route.lengthM - hit.alongM;
    const path =
      hit.alongM <= forward
        ? route.slice(0, hit.alongM).reverse()
        : route.slice(hit.alongM, route.lengthM);
    out.follow(path);
    const loopStart = route.start!;
    out.to(loopStart);
    if (distanceMeters(loopStart, start) > o.samePlaceM) {
      const approach = trackFrom(track, loopStart, o.trackReachM);
      if (approach) out.follow(simplifyLine(approach.reverse(), o.simplifyM));
      out.straight(start, o.offLoopM);
    }
  } else if (track.length >= 2) {
    source = 'track';
    // Back the way they came, from the first time the track passed where they are now: a walk
    // that wandered out and round and came back near this spot is not walked all over again.
    const back = trackFrom(track, here, o.trackReachM) ?? track;
    out.follow(simplifyLine(back.reverse(), o.simplifyM));
    out.straight(start, o.offLoopM);
  } else {
    source = 'straight';
    out.straight(start, o.offLoopM);
  }

  out.to(start);
  const coordinates = out.line.length >= 2 ? out.line : [here, start];
  const distance = lineLengthMeters(coordinates);
  const pace = o.metresPerMinute > 0 ? o.metresPerMinute : DEFAULT_PACE.metresPerMinute;
  return {
    coordinates,
    distanceMeters: distance,
    durationSeconds: Math.round((distance / pace) * 60),
    source,
    straightLeg: out.straightMeters > 0,
    straightMeters: out.straightMeters,
  };
}

/** Collects the way, dropping repeated points and measuring the long straight legs. */
class Builder {
  readonly line: Line;
  straightMeters = 0;

  constructor(first: Position) {
    this.line = [first];
  }

  private get last(): Position {
    return this.line[this.line.length - 1]!;
  }

  /** Adds a point, unless it is where the line already is. */
  to(p: Position): void {
    const last = this.last;
    if (last[0] !== p[0] || last[1] !== p[1]) this.line.push(p);
  }

  /** A straight line to `p`; counted when it is longer than `flagOverM`. */
  straight(p: Position, flagOverM: number): void {
    const d = distanceMeters(this.last, p);
    if (d > flagOverM) this.straightMeters += d;
    this.to(p);
  }

  follow(path: Line): void {
    for (const p of path) this.to(p);
  }
}

function isFinitePosition(p: Position): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

/** A loop whose ends don't meet is closed with one more vertex. */
function closeLoop(line: Line): Line {
  if (line.length < 2) return line;
  const first = line[0]!;
  const last = line[line.length - 1]!;
  return first[0] === last[0] && first[1] === last[1] ? line : [...line, first];
}

/**
 * The track from its beginning to the first point within `reachM` of `target`
 * (inclusive), or null when it never got that close.
 */
function trackFrom(track: Line, target: Position, reachM: number): Line | null {
  for (let i = 0; i < track.length; i++) {
    if (distanceMeters(track[i]!, target) <= reachM) return track.slice(0, i + 1);
  }
  return null;
}

/**
 * Ramer-Douglas-Peucker in local metres, iterative so a long track can't
 * overflow the stack. Keeps both ends.
 */
export function simplifyLine(line: Line, toleranceM: number): Line {
  if (line.length <= 2 || !(toleranceM > 0)) return [...line];
  const proj = new PreparedRoute([line[0]!]);
  const xs = line.map((p) => proj.x(p[0]));
  const ys = line.map((p) => proj.y(p[1]));
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let worstD = toleranceM;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(xs[i]!, ys[i]!, xs[a]!, ys[a]!, xs[b]!, ys[b]!);
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return line.filter((_, i) => keep[i] === 1);
}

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
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}
