// Pace calibration (SPEC §8 F1 and F10, plan T21): metres per minute from the
// median pace of the last 10 walks, and metres per step from walks whose
// steps were actually counted. Callers pass the result to `goalToDistance`,
// so a fast walker's 40-minute goal asks for a longer loop.
//
// Pace is distance over elapsed time (`durationSec`, which already excludes
// pauses), not moving time: a "40-minute walk" includes sniff stops, like the
// 72 m/min default. At least 3 usable walks are needed before it changes.
//
// Pure, DOM-free and Node-free.
import { DEFAULT_PACE, type Pace } from './goal';

/** The walk fields calibration needs (a `Walk` has them all). */
export interface PaceWalk {
  startedAt: number;
  distanceM: number;
  /** Elapsed time, pauses excluded (s). */
  durationSec: number;
  /** Steps counted by a pedometer, if any (not `stepsEst`, which comes from the pace). */
  stepsCounted?: number;
}

export interface CalibrateOptions {
  /** Walks to use, most recent first. Default 10. */
  lastWalks?: number;
  /** Fewer usable walks than this keeps the fallback. Default 3. */
  minWalks?: number;
  /** Walks shorter than this don't count (s / m). Defaults 5 min, 400 m. */
  minDurationSec?: number;
  minDistanceM?: number;
  /** Clamp for metres per minute. Default 40–140 (2.4–8.4 km/h). */
  minMetresPerMinute?: number;
  maxMetresPerMinute?: number;
  /** Clamp for metres per step. Default 0.4–1.1. */
  minMetresPerStep?: number;
  maxMetresPerStep?: number;
  /** Used for whatever can't be calibrated. Default DEFAULT_PACE. */
  fallback?: Pace;
}

export const CALIBRATE_DEFAULTS = {
  lastWalks: 10,
  minWalks: 3,
  minDurationSec: 300,
  minDistanceM: 400,
  minMetresPerMinute: 40,
  maxMetresPerMinute: 140,
  minMetresPerStep: 0.4,
  maxMetresPerStep: 1.1,
} as const;

export interface CalibratedPace extends Pace {
  /** Walks behind `metresPerMinute` (0 = fallback). */
  paceSamples: number;
  /** Walks behind `metresPerStep` (0 = fallback). */
  strideSamples: number;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Calibrates pace from recent walks (any order). */
export function calibratePace(
  walks: readonly PaceWalk[],
  options: CalibrateOptions = {},
): CalibratedPace {
  const o = { ...CALIBRATE_DEFAULTS, ...options };
  const fallback = options.fallback ?? DEFAULT_PACE;
  const recent = walks
    .filter(
      (w) =>
        Number.isFinite(w.distanceM) &&
        Number.isFinite(w.durationSec) &&
        w.durationSec >= o.minDurationSec &&
        w.distanceM >= o.minDistanceM,
    )
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, o.lastWalks);

  const paces = recent.map((w) => w.distanceM / (w.durationSec / 60));
  const strides = recent
    .filter((w) => w.stepsCounted !== undefined && w.stepsCounted > 0)
    .map((w) => w.distanceM / w.stepsCounted!);

  const metresPerMinute =
    paces.length >= o.minWalks
      ? clamp(median(paces), o.minMetresPerMinute, o.maxMetresPerMinute)
      : fallback.metresPerMinute;
  const metresPerStep =
    strides.length >= o.minWalks
      ? clamp(median(strides), o.minMetresPerStep, o.maxMetresPerStep)
      : fallback.metresPerStep;
  return {
    metresPerMinute,
    metresPerStep,
    paceSamples: paces.length >= o.minWalks ? paces.length : 0,
    strideSamples: strides.length >= o.minWalks ? strides.length : 0,
  };
}

/** km/h ⇄ metres per minute. */
export function kmhToMetresPerMinute(kmh: number): number {
  return (kmh * 1000) / 60;
}

export function metresPerMinuteToKmh(mpm: number): number {
  return (mpm * 60) / 1000;
}
