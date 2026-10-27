// Walk summary (SPEC §8 F6, plan T15): duration, moving time, distance,
// estimated steps, green share, parks passed and new parks, from a recorded
// track. Pure, DOM-free and Node-free.
//
// - Distance and moving time come from `filterTrack`, so GPS spikes and
//   excursions don't inflate them. Pauses split the track into segments.
// - Steps are estimated from the distance and the pace's metres per step.
// - Green share and parks are measured on the cleaned track, segment by
//   segment, so the jump across a pause never counts.
// - A park is "passed" when at least `minParkLengthM` of the track is inside
//   it (or along its edge), so a GPS wobble across a corner doesn't count.
import type { AreaInput } from './geometry';
import { greenShare, lineLengthMeters, PreparedAreas } from './geometry';
import type { Line } from './geo';
import type { Pace } from './goal';
import {
  TrackFilter,
  trackSegments,
  type FilteredTrack,
  type TrackFilterCounts,
  type TrackFilterOptions,
} from './trackFilter';
import type { ParkSeen, TrackPoint } from './walk';

/** A park polygon with its stable id (several areas may share one id). */
export interface ParkArea {
  id: string;
  area: AreaInput;
}

/** A pause in recording, in epoch milliseconds. */
export interface PauseInterval {
  from: number;
  to: number;
}

export interface SummaryInput {
  /** Raw recorded fixes, in time order. */
  track: readonly TrackPoint[];
  /** Walk start and end (epoch ms); default to the first and last fix. */
  startedAt?: number;
  endedAt?: number;
  /** Pauses; their time is not part of the duration and their gap adds no distance. */
  pauses?: readonly PauseInterval[];
  pace: Pace;
  /** Green areas for the green share (prepare once with `prepareAreas` if reused). */
  greenAreas?: PreparedAreas | readonly AreaInput[];
  /** Parks with ids, for parks passed. */
  parks?: readonly ParkArea[];
  /** Park ids already seen on earlier walks. */
  seenParkIds?: Iterable<string>;
  filter?: TrackFilterOptions;
  /** Track length that must be inside a park to count it as passed (m). Default 20. */
  minParkLengthM?: number;
}

export interface WalkSummary {
  startedAt: number;
  endedAt: number;
  /** Wall-clock time minus pauses (s). */
  durationSec: number;
  movingSec: number;
  distanceM: number;
  stepsEst: number;
  /** 0–1 of the cleaned track's length. */
  greenShare: number;
  /** Park ids in the order first reached. */
  parksPassed: string[];
  /** Parks passed that weren't in `seenParkIds`. */
  newParks: string[];
  /** The cleaned track (kept points), for saving and drawing. */
  cleanTrack: TrackPoint[];
  /** Segment starts in `cleanTrack` (after pauses). */
  breaks: number[];
  filterCounts: TrackFilterCounts;
}

export const MIN_PARK_LENGTH_M = 20;

/** Summarises a recorded walk. */
export function summariseWalk(input: SummaryInput): WalkSummary {
  const track = input.track;
  const first = track[0];
  const last = track[track.length - 1];
  const startedAt = input.startedAt ?? first?.t ?? 0;
  const endedAt = input.endedAt ?? last?.t ?? startedAt;
  const pauses = mergePauses(input.pauses ?? []);
  const pausedMs = pauses.reduce(
    (sum, p) => sum + Math.max(0, Math.min(p.to, endedAt) - Math.max(p.from, startedAt)),
    0,
  );

  // Split the raw track at pauses, then filter each piece as a segment.
  const filtered = filterWithPauses(track, pauses, input.filter);
  const segments = trackSegments(filtered);

  const greenShareValue = input.greenAreas ? segmentsGreenShare(segments, input.greenAreas) : 0;
  const parksPassed = input.parks
    ? parksAlong(segments, input.parks, input.minParkLengthM ?? MIN_PARK_LENGTH_M)
    : [];
  const seen = new Set(input.seenParkIds ?? []);
  const newParks = parksPassed.filter((id) => !seen.has(id));
  const metresPerStep = input.pace.metresPerStep > 0 ? input.pace.metresPerStep : 0;

  return {
    startedAt,
    endedAt,
    durationSec: Math.max(0, (endedAt - startedAt - pausedMs) / 1000),
    movingSec: filtered.movingSec,
    distanceM: filtered.distanceM,
    stepsEst: metresPerStep > 0 ? Math.round(filtered.distanceM / metresPerStep) : 0,
    greenShare: greenShareValue,
    parksPassed,
    newParks,
    cleanTrack: filtered.points,
    breaks: filtered.breaks,
    filterCounts: filtered.counts,
  };
}

function mergePauses(pauses: readonly PauseInterval[]): PauseInterval[] {
  const sorted = pauses
    .filter((p) => Number.isFinite(p.from) && Number.isFinite(p.to) && p.to > p.from)
    .map((p) => ({ ...p }))
    .sort((a, b) => a.from - b.from);
  const out: PauseInterval[] = [];
  for (const p of sorted) {
    const prev = out[out.length - 1];
    if (prev && p.from <= prev.to) prev.to = Math.max(prev.to, p.to);
    else out.push(p);
  }
  return out;
}

function filterWithPauses(
  track: readonly TrackPoint[],
  pauses: readonly PauseInterval[],
  options: TrackFilterOptions | undefined,
): FilteredTrack {
  // A fix recorded during a pause is dropped; crossing a pause breaks the segment.
  const kept: TrackPoint[] = [];
  const segmentStarts = new Set<number>();
  let pi = 0;
  let crossed = false;
  for (const fix of track) {
    while (pi < pauses.length && fix.t >= pauses[pi]!.to) {
      pi++;
      crossed = true;
    }
    const inPause = pi < pauses.length && fix.t >= pauses[pi]!.from;
    if (inPause) {
      crossed = true;
      continue;
    }
    if (crossed && kept.length > 0) segmentStarts.add(kept.length);
    crossed = false;
    kept.push(fix);
  }
  // Re-run through a streaming filter, breaking where pauses were.
  return filterSegments(kept, segmentStarts, options);
}

function filterSegments(
  fixes: readonly TrackPoint[],
  breaksAt: ReadonlySet<number>,
  options: TrackFilterOptions | undefined,
): FilteredTrack {
  const filter = new TrackFilter(options);
  fixes.forEach((fix, i) => {
    if (breaksAt.has(i)) filter.breakSegment();
    filter.push(fix);
  });
  filter.flush();
  return filter.snapshot();
}

/** Length-weighted green share over several segments. */
function segmentsGreenShare(
  segments: readonly Line[],
  areas: PreparedAreas | readonly AreaInput[],
): number {
  const prepared = areas instanceof PreparedAreas ? areas : new PreparedAreas(areas);
  let total = 0;
  let green = 0;
  for (const seg of segments) {
    if (seg.length < 2) continue;
    const len = lineLengthMeters(seg);
    total += len;
    green += greenShare(seg, prepared) * len;
  }
  return total > 0 ? green / total : 0;
}

/** Park ids with at least `minLengthM` of the track inside, in order first reached. */
function parksAlong(
  segments: readonly Line[],
  parks: readonly ParkArea[],
  minLengthM: number,
): string[] {
  const byId = new Map<string, AreaInput[]>();
  for (const p of parks) {
    const list = byId.get(p.id);
    if (list) list.push(p.area);
    else byId.set(p.id, [p.area]);
  }
  const bounds = segments.map(lineBounds);
  const passed: { id: string; firstAt: number }[] = [];
  for (const [id, areas] of byId) {
    const prepared = new PreparedAreas(areas);
    const box = areasBounds(areas);
    let inside = 0;
    let firstAt = Infinity;
    let offset = 0;
    segments.forEach((seg, si) => {
      const b = bounds[si]!;
      if (seg.length >= 2 && overlaps(b, box)) {
        const len = lineLengthMeters(seg);
        const share = greenShare(seg, prepared);
        if (share > 0) {
          inside += share * len;
          firstAt = Math.min(firstAt, offset + firstInside(seg, prepared));
        }
      }
      offset += seg.length;
    });
    if (inside > 0 && inside >= minLengthM) passed.push({ id, firstAt });
  }
  return passed.sort((a, b) => a.firstAt - b.firstAt).map((p) => p.id);
}

/** Index of the first vertex whose following segment enters the areas. */
function firstInside(seg: Line, prepared: PreparedAreas): number {
  for (let i = 0; i + 1 < seg.length; i++) {
    if (greenShare([seg[i]!, seg[i + 1]!], prepared) > 0) return i;
  }
  return seg.length;
}

type Box = [number, number, number, number];

function lineBounds(line: Line): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of line) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function areasBounds(areas: readonly AreaInput[]): Box {
  let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const a of areas) {
    const g = a.type === 'Feature' ? a.geometry : a;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    for (const poly of polys) {
      for (const ring of poly) {
        const b = lineBounds(ring as Line);
        box = [
          Math.min(box[0], b[0]),
          Math.min(box[1], b[1]),
          Math.max(box[2], b[2]),
          Math.max(box[3], b[3]),
        ];
      }
    }
  }
  // Pad by ~10 m so edge-tolerant matches near the boundary aren't skipped.
  const pad = 0.0002;
  return [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad];
}

function overlaps(a: Box, b: Box): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/**
 * Updates `parksSeen` records after a walk: new parks get `firstSeenAt`,
 * every passed park gets one more visit. Returns the changed records and the
 * parks that were new (each park is new exactly once across walks).
 */
export function applyParksSeen(
  existing: readonly ParkSeen[],
  parksPassed: readonly string[],
  at: number,
): { updated: ParkSeen[]; newParks: string[] } {
  const byId = new Map(existing.map((p) => [p.parkId, p]));
  const updated: ParkSeen[] = [];
  const newParks: string[] = [];
  for (const id of new Set(parksPassed)) {
    const prev = byId.get(id);
    if (prev) updated.push({ ...prev, visits: prev.visits + 1 });
    else {
      updated.push({ parkId: id, firstSeenAt: at, visits: 1 });
      newParks.push(id);
    }
  }
  return { updated, newParks };
}
