/**
 * Camera rail for the brand site 3D scene.
 *
 * Pure math — no Three.js import. Returns plain {x, y, z} tuples and
 * numbers so scene.ts can feed them directly to THREE.Vector3 and
 * THREE.PerspectiveCamera.
 *
 * Eight beats map to eight camera poses. poseAt() smoothly interpolates
 * between them with smoothstep easing so the camera glides without
 * visible jumps (DESIGN §10).
 */

/* ── Constants ─────────────────────────────────────────────────────── */

/** Number of beats (and poses). */
export const BEATS = 8;

/** A camera pose: position, look-at target, and field of view. */
export type Pose = {
  /** Camera position [x, y, z]. */
  pos: [number, number, number];
  /** Look-at target [x, y, z]. */
  look: [number, number, number];
  /** Field of view in degrees. */
  fov: number;
};

/* ── Eight beat poses (DESIGN §10, the eight beats) ────────────────── */

/**
 * Beat 0: Hero wide shot of the hill with Teemo at HILL_TOP.
 *   Camera is high and wide, looking down at the hilltop where Teemo sits.
 */
/**
 * Beat 1: Time chips float up; three loops rise.
 *   Camera rises upward, slightly closer to the hill.
 */
/**
 * Beat 2: Camera drops low over the park; trees grow.
 *   Low angle sweeping across the meadow.
 */
/**
 * Beat 3: Fence and pond close-up; "Off-lead likely" badge.
 *   Close to the fence/pond area.
 */
/**
 * Beat 4: Following the route; Teemo walks.
 *   Camera follows behind Teemo along the route.
 */
/**
 * Beat 5: Card-lift pull back; walk summary.
 *   Pull back from the phone area to show the card floating.
 */
/**
 * Beat 6: Calm under a tree; Teemo resting.
 *   Quiet, close to a tree, Teemo resting below.
 */
/**
 * Beat 7: Sunset wide; final Play button.
 *   Wide sunset shot, pulling back to the horizon.
 */
export const POSES: Pose[] = [
  // Beat 0: hero, Teemo big on his hill, seen from the front and a little above.
  { pos: [3.4, 2.7, 8.8], look: [0, 1.6, 0], fov: 42 },
  // Beat 1: the camera climbs and looks down at the start of the path, where the loops draw.
  { pos: [6.5, 5, 9], look: [3, 0.4, 1], fov: 48 },
  // Beat 2: low over the park, trees on both sides.
  { pos: [-1, 1.4, 3.5], look: [5, 1.4, -4], fov: 62 },
  // Beat 3: the fence and the pond.
  { pos: [-2.5, 2.1, 5.2], look: [-9, 0.8, 9.5], fov: 52 },
  // Beat 4: the walk. The scene overrides this to follow Teemo along the path.
  { pos: [5.5, 3.5, 6], look: [3, 1, 2], fov: 55 },
  // Beat 5: pulled back, Teemo at the end of the walk.
  { pos: [3.2, 2.8, 9], look: [0.6, 1.3, 4.6], fov: 46 },
  // Beat 6: calm, close to a tree, Teemo resting below.
  { pos: [8.6, 1.8, 7.6], look: [5.3, 1.1, 3.9], fov: 48 },
  // Beat 7: wide shot back on the hill at the end of the day.
  { pos: [7, 4.2, 12], look: [0, 1.6, 2], fov: 50 },
];

/* ── Smoothstep easing ─────────────────────────────────────────────── */

/**
 * Smoothstep from 0..1 to 0..1 — gives gentle acceleration/deceleration
 * between poses so the camera never jumps.
 */
function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/* ── poseAt(progress: number): Pose ─────────────────────────────────── */

/**
 * Return a camera pose for a given progress value (0..1).
 *
 * - progress < 0 → returns POSES[0] (clamped).
 * - progress ≥ 1 → returns POSES[POSES.length - 1] (clamped).
 * - Otherwise, maps progress to the segment between two poses and
 *   interpolates position and look with smoothstep easing on the
 *   segment fraction.  FOV is linearly interpolated (no easing needed
 *   for a scalar).
 */
export function poseAt(progress: number): Pose {
  const clamped = Math.max(0, Math.min(1, progress));
  const segment = clamped * (POSES.length - 1);
  const i = Math.floor(segment);
  const t = segment - i;

  // Clamp the segment index so we never read past the last pose.
  const idx = Math.min(i, POSES.length - 1);
  const nextIdx = Math.min(i + 1, POSES.length - 1);

  const from = POSES[idx];
  const to = POSES[nextIdx];
  if (!from || !to) return POSES[0] as Pose;

  const e = smoothstep(t);

  return {
    pos: [
      from.pos[0]! + (to.pos[0]! - from.pos[0]!) * e,
      from.pos[1]! + (to.pos[1]! - from.pos[1]!) * e,
      from.pos[2]! + (to.pos[2]! - from.pos[2]!) * e,
    ],
    look: [
      from.look[0]! + (to.look[0]! - from.look[0]!) * e,
      from.look[1]! + (to.look[1]! - from.look[1]!) * e,
      from.look[2]! + (to.look[2]! - from.look[2]!) * e,
    ],
    fov: from.fov + (to.fov - from.fov) * t,
  };
}

/* ── scrollProgress ─────────────────────────────────────────────────── */

/**
 * Convert a page scroll position into a 0..1 progress value.
 *
 * The 3D scene should span the "beats" div, which starts at the bottom
 * of the hero section and ends at the top of the privacy section.
 * We map the scroll range so that:
 *   scrollY ≤ scrollStart → progress = 0
 *   scrollY ≥ scrollEnd   → progress = 1
 *
 * @param scrollY       Current vertical scroll offset.
 * @param docHeight     document.documentElement.scrollHeight.
 * @param viewportHeight window.innerHeight.
 */
export function scrollProgress(scrollY: number, docHeight: number, viewportHeight: number): number {
  // Edge case: document is shorter than the viewport — show beat 0.
  if (docHeight <= viewportHeight) return 0;

  const maxScroll = docHeight - viewportHeight;
  // Clamp so out-of-range scroll values don't produce negative or >1.
  const clamped = Math.max(0, Math.min(maxScroll, scrollY));
  return clamped / maxScroll;
}
