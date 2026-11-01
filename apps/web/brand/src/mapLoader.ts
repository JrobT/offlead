/**
 * Starts the living maps (the hero and the final call) after the page has painted, or leaves the
 * poster in place. The decisions are plain functions so they can be tested without a browser.
 */
import { isTooSlow, mapBlockedReason, type Capabilities } from './capability';
import type { LivingMap, LivingMapOptions } from './hero';

export type MapMode = 'live' | 'still' | 'poster';

export interface MapDecision {
  mode: MapMode;
  /** Why the poster stays (`null` when the map runs). */
  reason: string | null;
}

/** Live (moving), still (reduced motion: one frame), or the poster. */
export function decideMap(
  c: Capabilities & { reducedMotion: boolean },
  force = false,
): MapDecision {
  const reason = mapBlockedReason(c, force);
  if (reason) return { mode: 'poster', reason };
  return { mode: c.reducedMotion ? 'still' : 'live', reason: null };
}

/** What this browser can do, read from the DOM. */
export function probeCapabilities(
  canvas: HTMLCanvasElement,
): Capabilities & { reducedMotion: boolean } {
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean };
    deviceMemory?: number;
  };
  let hasWebGL = false;
  let renderer: string | undefined;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (gl) {
      hasWebGL = true;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (info) renderer = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    }
  } catch {
    hasWebGL = false;
  }
  void canvas;
  return {
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    saveData: Boolean(nav.connection?.saveData),
    hasWebGL,
    cores: navigator.hardwareConcurrency || undefined,
    memoryGb: nav.deviceMemory,
    renderer,
  };
}

export interface MapSection {
  el: HTMLElement;
  options: LivingMapOptions;
}

export interface StartDeps {
  /** Loads the map code (a dynamic import of ./hero). */
  load: () => Promise<{
    livingMap: (el: HTMLElement, o: LivingMapOptions) => Promise<LivingMap | null>;
  }>;
  /** Called when a map could not start: the poster stays. */
  onFail: (reason: string) => void;
}

/** Start every map. A failure of any kind (no module, no WebGL2, a shader error) keeps the poster. */
export async function startMaps(
  sections: MapSection[],
  deps: StartDeps,
): Promise<(LivingMap | null)[]> {
  let mod;
  try {
    mod = await deps.load();
  } catch {
    deps.onFail('load-failed');
    return sections.map(() => null);
  }
  const maps: (LivingMap | null)[] = [];
  for (const s of sections) {
    try {
      const map = await mod.livingMap(s.el, s.options);
      if (!map) deps.onFail('no-webgl2');
      maps.push(map);
    } catch {
      deps.onFail('map-error');
      maps.push(null);
    }
  }
  return maps;
}

/** Run `fn` once the page has loaded and the browser is idle, so the map never delays the first paint. */
export function afterFirstPaint(fn: () => void): void {
  const idle = () => {
    const ric = (window as Window & { requestIdleCallback?: typeof requestIdleCallback })
      .requestIdleCallback;
    if (ric) ric(fn, { timeout: 2000 });
    else setTimeout(fn, 300);
  };
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load', idle, { once: true });
}

export { isTooSlow };
