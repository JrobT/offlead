import type { LatLng } from './geo';

/**
 * Loop requests name a grid square of about 500 m, never the walker's position
 * (decision 67): the Worker plans around the square's centre and the app starts
 * each loop at its point nearest the walker.
 *
 * Fixed steps in degrees keep the squares the same for every client, so loops
 * can be cached per square. 0.0045° of latitude is 500 m; 0.0075° of longitude
 * is 460–530 m across Great Britain (50° to 58° N).
 */
export const GRID_LAT_DEG = 0.0045;
export const GRID_LNG_DEG = 0.0075;

/** A grid square by column (x, from longitude) and row (y, from latitude). */
export interface GridCell {
  x: number;
  y: number;
}

/** The square a point is in. */
export function cellOf(point: LatLng): GridCell {
  return { x: Math.floor(point.lng / GRID_LNG_DEG), y: Math.floor(point.lat / GRID_LAT_DEG) };
}

/** The centre of a square. */
export function cellCentre(cell: GridCell): LatLng {
  return { lat: (cell.y + 0.5) * GRID_LAT_DEG, lng: (cell.x + 0.5) * GRID_LNG_DEG };
}

/** A stable text key for a square, for caches: `x,y`. */
export function cellKey(cell: GridCell): string {
  return `${cell.x},${cell.y}`;
}

const MIN_BUCKET_STEP_METERS = 50;
/** From here up the step doubles each time the target doubles. */
const STEP_REFERENCE_METERS = 1000;

/**
 * The target length snapped to a grid whose step is 5% of the target (at
 * least 50 m). The step is fixed per octave (50 m up to 2 km, 100 m for
 * 2-4 km, 200 m for 4-8 km, ...) so that nearby targets share a bucket: a step
 * that is exactly 5% of each individual target would never merge any two.
 * The bucket is at most 2.5% from the target (5% at 500 m, the 50 m floor),
 * well inside the client's +/-10% window. E.g. 720 -> 700, 3040 -> 3000.
 *
 * The Worker plans and caches loops per square and bucket; the app sends the
 * bucket, not its own target (goal x calibrated pace, a stable fingerprint of
 * the walker), and snapping a bucket again gives the same bucket.
 */
export function targetBucket(targetMeters: number): number {
  const octaves = Math.max(0, Math.floor(Math.log2(targetMeters / STEP_REFERENCE_METERS)));
  const step = MIN_BUCKET_STEP_METERS * 2 ** octaves;
  return Math.round(targetMeters / step) * step;
}

/**
 * Length scales a top-up may ask for (`LoopsRequest.lengthPercent` / 100): GraphHopper is asked
 * for `0.75 x bucket x scale` instead of `0.75 x bucket`.
 */
export const LENGTH_SCALE = { min: 0.6, max: 1.4, step: 0.05 } as const;
/**
 * Loops received whose median length / target is inside this band need no correction: in
 * docs/evidence/FEWER-EMPTY the share of loops in the +-10% window was highest where the
 * median sat at 0.95 to 1.05, and fell to a third of that at 1.3 and over.
 */
export const LENGTH_SCALE_DEAD_BAND = { min: 0.92, max: 1.08 } as const;
/** Fewer loops than this say too little about a place's lengths. */
const LENGTH_SCALE_MIN_SAMPLES = 8;

/**
 * The length scale for the next top-up, from the loops received so far: each as its length
 * after trimming over the walker's target (`ratio`) and the scale its call asked for
 * (`scale`, 1 for an unscaled call). GraphHopper's round trips run long or short by place (a
 * seafront, a river, a valley: Brighton Pier's 20-minute loops came back at 0.86 of the
 * target, Ambleside's 40-minute ones at 1.6), so a top-up asks for the length that centres
 * the loops already seen on the target. Returns 1 (no change) when they are centred already or
 * there are too few, otherwise 1 / median, in steps of 0.05 between 0.6 and 1.4.
 */
export function loopsLengthScale(samples: readonly { ratio: number; scale: number }[]): number {
  const unit = samples
    .filter((s) => s.scale > 0 && Number.isFinite(s.ratio) && s.ratio > 0)
    .map((s) => s.ratio / s.scale)
    .sort((a, b) => a - b);
  if (unit.length < LENGTH_SCALE_MIN_SAMPLES) return 1;
  const mid = unit.length >> 1;
  const median = unit.length % 2 ? unit[mid]! : (unit[mid - 1]! + unit[mid]!) / 2;
  if (median >= LENGTH_SCALE_DEAD_BAND.min && median <= LENGTH_SCALE_DEAD_BAND.max) return 1;
  const steps = Math.round(1 / median / LENGTH_SCALE.step);
  const scale = Math.round(steps * LENGTH_SCALE.step * 100) / 100;
  return Math.min(LENGTH_SCALE.max, Math.max(LENGTH_SCALE.min, scale));
}
