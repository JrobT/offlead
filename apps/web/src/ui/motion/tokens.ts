// The motion tokens of DESIGN.md §5, for code. CSS reads the same values as `--ol-*` variables
// in styles/tokens.css (motionTokens.test.ts keeps the two in step). No Motion import here, so
// anything in the first load may use this file; pass `spring.*` to Motion only in lazy chunks
// (lesson T06/T25: Motion's engine stays out of the shell).

/** Durations in ms (`--ol-dur-*`). */
export const dur = {
  instant: 100,
  quick: 200,
  base: 250,
  screen: 300,
  /** Every reduced-motion crossfade: opacity only (`--ol-dur-reduced`). */
  reduced: 150,
} as const;

/** Cubic-bezier control points (`--ol-ease-*`), in Motion's `ease` array form. */
export const ease = {
  out: [0.2, 0, 0, 1],
  inOut: [0.45, 0, 0.2, 1],
  /** A dialog or panel dismissed: leaves at once and speeds away. Exits only. */
  away: [0.33, 0.17, 0.67, 0.5],
} as const;

export interface SpringToken {
  stiffness: number;
  damping: number;
  mass: 1;
  /** The CSS curve's length in ms (`--ol-spring-<name>` is "<ms>ms linear(...)"). */
  ms: number;
}

/**
 * The springs (`--ol-spring-*` in CSS). Each settles within half a percent inside `ms`, and no
 * `ms` is over `dur.screen`. `teemo` is Teemo's and rare delight's only (it has no CSS form).
 */
export const springs = {
  /** A press let go: back to rest with a ~6% overshoot. 90% of the way in 90 ms. */
  press: { stiffness: 800, damping: 38, mass: 1, ms: 250 },
  /** A small mark arriving: a chip's fill and tick, a pin, a badge. ~9% overshoot. */
  pop: { stiffness: 1000, damping: 38, mass: 1, ms: 300 },
  /** A selection moving between items: the segmented thumb, the tab pill, dots. ~2%. */
  glide: { stiffness: 700, damping: 42, mass: 1, ms: 280 },
  /** Something arriving: notices, rows, cards, a dialog's panel. ~3%. */
  enter: { stiffness: 600, damping: 36, mass: 1, ms: 300 },
} as const satisfies Record<string, SpringToken>;

export type SpringName = keyof typeof springs;

/** Teemo's spring (DESIGN.md §5 `spring-teemo`), Motion only. */
export const springTeemo = { type: 'spring', stiffness: 400, damping: 22, mass: 1 } as const;

/** A spring token as a Motion transition (`transition={motionSpring('enter')}`), for lazy chunks. */
export function motionSpring(name: SpringName) {
  const { stiffness, damping, mass } = springs[name];
  return { type: 'spring', stiffness, damping, mass } as const;
}

/** How far an arriving item rises, in px (`--ol-rise`). */
export const RISE_PX = 8;
/** A light blur for whole-content crossfades (Shuffle, loading to content), in px (`--ol-blur`). */
export const BLUR_PX = 4;
/** Press scales (`--ol-press-scale`, `--ol-press-scale-card`). */
export const PRESS_SCALE = 0.97;
export const PRESS_SCALE_CARD = 0.985;
/** Between items arriving together (`--ol-stagger`). */
export const STAGGER_MS = 40;
/** How many items a stagger reaches: cards (M5) and rows (M7). Later items arrive with the last. */
export const STAGGER_CARDS = 3;
export const STAGGER_ROWS = 6;

/**
 * The delay of the `index`th item (0-based) of a group arriving together: 40 ms apart, and the
 * items from the `count`th on arrive with the last staggered one, so a long list never waits.
 */
export function staggerMs(index: number, count: number = STAGGER_ROWS): number {
  if (!Number.isFinite(index) || index <= 0 || count <= 1) return 0;
  return Math.min(Math.floor(index), count - 1) * STAGGER_MS;
}
