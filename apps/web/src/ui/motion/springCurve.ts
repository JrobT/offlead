// Turns a spring into the CSS `linear()` curve it plays (DESIGN.md §5, "Springs in CSS"). Used by
// the tests that keep `styles/tokens.css` in step with `tokens.ts`, and by anyone tuning a spring
// (`pnpm exec tsx` it, or read the test's failure message, which prints the new token). Not
// imported by the app: the curves live in tokens.css, so CSS-only motion costs no JS.

export interface SpringParams {
  stiffness: number;
  damping: number;
  /** Defaults to 1, as Motion's does. */
  mass?: number;
}

/**
 * Where a spring released from 0 at rest is after `t` seconds, heading for 1. Underdamped,
 * critically damped and overdamped springs all work.
 */
export function springAt({ stiffness, damping, mass = 1 }: SpringParams, t: number): number {
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return (
      1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t))
    );
  }
  if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const r1 = -w0 * (zeta - Math.sqrt(zeta * zeta - 1));
  const r2 = -w0 * (zeta + Math.sqrt(zeta * zeta - 1));
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
}

export interface SpringShape {
  /** How far past 1 it goes, as a share of the travel (0.058 is 5.8%). */
  overshoot: number;
  /** When it first covers 90% of the way, in ms: how quick it feels. */
  t90: number;
  /** When it stays within `tolerance` of 1 for good, in ms: the CSS duration's floor. */
  settle: number;
}

/** The numbers DESIGN.md §5 quotes for a spring. `tolerance` is a share of the travel. */
export function springShape(spring: SpringParams, tolerance = 0.005): SpringShape {
  let peak = 0;
  let t90 = -1;
  let settle = 0;
  for (let ms = 0; ms <= 3000; ms += 1) {
    const x = springAt(spring, ms / 1000);
    if (t90 < 0 && x >= 0.9) t90 = ms;
    if (x > peak) peak = x;
    if (Math.abs(x - 1) > tolerance) settle = ms;
  }
  return { overshoot: Math.max(0, peak - 1), t90, settle: settle + 1 };
}

/**
 * The spring as a CSS `linear()` easing over `durationMs`: `points` + 1 evenly spaced samples,
 * 3 decimals, ending on exactly 1 (the tail past `durationMs` is under half a percent of the
 * travel, so cutting it is invisible).
 */
export function springLinear(spring: SpringParams, durationMs: number, points = 30): string {
  const values: string[] = [];
  for (let i = 0; i <= points; i += 1) {
    const x = i === points ? 1 : springAt(spring, (durationMs / 1000) * (i / points));
    values.push(String(Math.round(x * 1000) / 1000));
  }
  return `linear(${values.join(', ')})`;
}
