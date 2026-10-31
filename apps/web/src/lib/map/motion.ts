import { fastMotionOn } from '../../app/e2eMotionFlag';

// Route-draw timing from DESIGN.md §5: `dur-route` is 1.2–2.0 s, scaled by loop
// length (1.6 s for 3 km), eased with `ease-in-out` cubic-bezier(0.45, 0, 0.2, 1).

export const ROUTE_DRAW_MIN_MS = 1200;
export const ROUTE_DRAW_MAX_MS = 2000;
/** Lengths at which the duration hits its bounds: 1 km → 1.2 s, 3 km → 1.6 s, 5 km → 2.0 s. */
export const ROUTE_DRAW_SHORT_M = 1000;
export const ROUTE_DRAW_LONG_M = 5000;
/** The map flies to a loop over 600 ms (DESIGN.md §5, "Loop cards"). */
export const FLY_DURATION_MS = 600;

export function routeDrawDuration(lengthMeters: number): number {
  const t = (lengthMeters - ROUTE_DRAW_SHORT_M) / (ROUTE_DRAW_LONG_M - ROUTE_DRAW_SHORT_M);
  const clamped = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  return Math.round(ROUTE_DRAW_MIN_MS + clamped * (ROUTE_DRAW_MAX_MS - ROUTE_DRAW_MIN_MS));
}

/** DESIGN.md `ease-in-out`. */
export const EASE_IN_OUT = [0.45, 0, 0.2, 1] as const;

/** A CSS-style cubic-bezier easing function (Newton, then bisection). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;

  return (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-6) return sampleY(t);
      const slope = slopeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= err / slope;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) {
      const err = sampleX(t);
      if (Math.abs(err - x) < 1e-6) break;
      if (x > err) lo = t;
      else hi = t;
      t = (hi - lo) / 2 + lo;
    }
    return sampleY(t);
  };
}

export const easeInOut = cubicBezier(...EASE_IN_OUT);

/**
 * A map animation's length in ms: as given, or 1 ms under the e2e suite's fast motion
 * (app/e2eMotion.ts), so the route, flights and fades land on their end state in one frame
 * instead of software-rendering the map at full rate for their length. Dev builds only: a
 * production build always gets `ms`.
 */
export function mapMs(ms: number): number {
  return import.meta.env.DEV && fastMotionOn() ? Math.min(ms, 1) : ms;
}

/** `prefers-reduced-motion: reduce`, read live. */
export function prefersReducedMotion(win: Pick<Window, 'matchMedia'> = window): boolean {
  return win.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Whether to skip motion: an explicit override wins, then the app's MotionConfig
 * (`useReducedMotionConfig()`: `reducedMotion="user"` follows the system, "always" and
 * "never" force it), then the system setting.
 */
export function resolveReducedMotion(
  override: boolean | undefined,
  motionConfig: boolean | null,
  system: boolean,
): boolean {
  return override ?? motionConfig ?? system;
}

/**
 * An easing as a function of progress (0 to 1), from its CSS text: a `linear(...)` curve (the
 * spring tokens, `--ol-spring-*`: values evenly spaced, or with `%` stops) or a
 * `cubic-bezier(...)`. Anything else eases out (DESIGN.md `ease-out`). For motion MapLibre plays
 * frame by frame (a dropped place), so it follows the same curve as the CSS.
 */
export function easingFrom(css: string): (t: number) => number {
  const text = css.trim();
  const bezier = /^cubic-bezier\(([^)]*)\)$/.exec(text);
  if (bezier?.[1]) {
    const [x1, y1, x2, y2] = bezier[1].split(',').map(Number);
    if (x1 !== undefined && y1 !== undefined && x2 !== undefined && y2 !== undefined) {
      if ([x1, y1, x2, y2].every(Number.isFinite)) return cubicBezier(x1, y1, x2, y2);
    }
  }
  const linear = /^linear\((.*)\)$/s.exec(text);
  const stops = (linear?.[1] ?? '')
    .split(',')
    .map((part) => part.trim().split(/\s+/))
    .map(([value, at]) => ({ value: Number(value), at: at ? parseFloat(at) / 100 : NaN }));
  if (!linear || stops.length < 2 || stops.some((s) => !Number.isFinite(s.value))) {
    return cubicBezier(0.2, 0, 0, 1);
  }
  // Stops without a position are spread evenly between their neighbours (CSS's rule).
  const at = stops.map((s) => s.at);
  const last = stops.length - 1;
  if (!Number.isFinite(at[0])) at[0] = 0;
  if (!Number.isFinite(at[last])) at[last] = 1;
  for (let i = 1; i < last; i++) {
    if (Number.isFinite(at[i])) continue;
    let j = i + 1;
    while (!Number.isFinite(at[j])) j++;
    const from = at[i - 1] as number;
    const to = at[j] as number;
    for (let k = i; k < j; k++) at[k] = from + ((to - from) * (k - i + 1)) / (j - i + 1);
  }
  const values = stops.map((s) => s.value);
  return (t: number) => {
    if (t <= 0) return values[0] as number;
    if (t >= 1) return values[last] as number;
    let i = 1;
    while (i < last && (at[i] as number) < t) i++;
    const a = at[i - 1] as number;
    const b = at[i] as number;
    const va = values[i - 1] as number;
    const vb = values[i] as number;
    return b - a <= 0 ? vb : va + ((vb - va) * (t - a)) / (b - a);
  };
}
