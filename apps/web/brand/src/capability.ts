/**
 * When the 3D hero may run (DESIGN section 10, "Reduced motion, no WebGL, low power").
 * Anything that returns a reason shows the static illustrated page instead.
 */

export interface Capabilities {
  reducedMotion: boolean;
  saveData: boolean;
  hasWebGL: boolean;
  /** `navigator.hardwareConcurrency`, when the browser reports it. */
  cores?: number | undefined;
  /** `navigator.deviceMemory` in GB, when the browser reports it. */
  memoryGb?: number | undefined;
  /** The unmasked WebGL renderer name, when the browser reports it. */
  renderer?: string | undefined;
}

/** A software renderer (no GPU) cannot hold 30 fps. */
export function isSoftwareRenderer(name: string | undefined): boolean {
  return name !== undefined && /swiftshader|llvmpipe|software|basic render/i.test(name);
}

/** Why the 3D hero must not run, or `null` when it may. `force` skips only the weak-device checks. */
export function sceneBlockedReason(c: Capabilities, force = false): string | null {
  if (c.reducedMotion) return 'reduced-motion';
  if (c.saveData) return 'save-data';
  if (!c.hasWebGL) return 'no-webgl';
  if (force) return null;
  if (c.cores !== undefined && c.cores <= 2) return 'weak-cpu';
  if (c.memoryGb !== undefined && c.memoryGb <= 2) return 'low-memory';
  if (isSoftwareRenderer(c.renderer)) return 'software-renderer';
  return null;
}

/** The weak-device frame test: the median frame gap in ms is over the budget (24 ms, DESIGN section 10). */
export const FRAME_BUDGET_MS = 24;

export function isTooSlow(frameGapsMs: number[]): boolean {
  if (frameGapsMs.length === 0) return false;
  const sorted = [...frameGapsMs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]! > FRAME_BUDGET_MS;
}
