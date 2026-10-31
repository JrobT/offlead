// The e2e suite's fast motion (DESIGN.md §5, "Fast motion, for e2e"; E1).
//
// CI's e2e job runs on 2 vCPUs with a software-rendered Chromium, where every frame of motion is
// drawn on the CPU (mostly in the GPU process: SwiftShader). Specs that never look at motion paid
// for it on every screen: a route drawing itself, a flight, a View Transition, a fade. So the e2e
// config starts each test with the flag set (e2e/storage.ts) and the app, at boot:
//
// - cuts between screens instead of running a View Transition (app/TransitionRouter.tsx);
// - ends every CSS animation and transition at once (duration and delay 0), and every Web
//   Animation it starts (SwapIn, pops, chips), so each lands on its end state;
// - shortens the spring tokens that JS reads from CSS (the dropped place pin) to 1 ms;
// - skips Motion's animations (`MotionGlobalConfig.skipAnimations`: the sheet's snaps, the share
//   card's draw-in, Teemo), which jump to their end values;
// - and the map's own motion (the route draw, flights, the follow camera, the bin line, pin
//   fades) takes 1 ms (`mapMs` in lib/map/motion.ts).
//
// End states are the same as with full motion; only the time between is gone. Specs about motion
// itself opt back in (`realMotion` in e2e/storage.ts).
//
// main.tsx calls `installE2eMotion` only under `import.meta.env.DEV` (the e2e suite runs on the
// Vite dev server), so a production build has none of this, and no user has the flag.
import { MotionGlobalConfig } from 'motion/react';
import { E2E_MOTION_ATTRIBUTE, E2E_MOTION_FAST, E2E_MOTION_KEY } from './e2eMotionFlag';

const FAST = `html[${E2E_MOTION_ATTRIBUTE}]`;

/** The CSS of fast motion: tokens first (for JS that reads them), then every element. */
export const FAST_MOTION_CSS = `
${FAST} {
  --ol-spring-press: 1ms linear;
  --ol-spring-pop: 1ms linear;
  --ol-spring-glide: 1ms linear;
  --ol-spring-enter: 1ms linear;
}
${FAST} *, ${FAST} *::before, ${FAST} *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
}`;

function flagSet(): boolean {
  try {
    return localStorage.getItem(E2E_MOTION_KEY) === E2E_MOTION_FAST;
  } catch {
    return false;
  }
}

/** Every Web Animation the app starts ends at once, on its end state. */
function instantWebAnimations(): void {
  const animate = Element.prototype.animate as Element['animate'] | undefined;
  if (typeof animate !== 'function') return;
  Element.prototype.animate = function (
    this: Element,
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ): Animation {
    const timing: KeyframeAnimationOptions =
      typeof options === 'number' ? {} : { ...(options ?? {}) };
    return animate.call(this, keyframes, { ...timing, duration: 0, delay: 0, endDelay: 0 });
  };
}

/**
 * Turns fast motion on when the e2e flag is set; otherwise does nothing. Call once, before the
 * first render.
 */
export function installE2eMotion(): void {
  if (!flagSet() || document.documentElement.hasAttribute(E2E_MOTION_ATTRIBUTE)) return;
  document.documentElement.setAttribute(E2E_MOTION_ATTRIBUTE, E2E_MOTION_FAST);
  const style = document.createElement('style');
  style.textContent = FAST_MOTION_CSS;
  document.head.append(style);
  instantWebAnimations();
  MotionGlobalConfig.skipAnimations = true;
}
