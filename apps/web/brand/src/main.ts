/**
 * Brand page bootstrapper.
 *
 * - Loads beats.ts (IntersectionObserver for phone screen swapping).
 * - Conditionally loads scene.ts (3D) only when WebGL exists, the user
 *   has not requested reduced motion, and data-saver is off.
 * - Shows a loop banner when the page is opened with a `#/loop=` hash.
 */
import { init as initBeats } from './beats';
import { initPlay } from './play';
import { initLoopBanner } from './loopBanner';
import { SCENE_ENABLED } from './config';

/* Content is only hidden for the entrance animation once JavaScript is running. */
document.documentElement.classList.add('js-on');

/* ---------- 3D scene (lazy, conditional) ---------- */

function tryMountScene(): void {
  if (!SCENE_ENABLED) return;
  const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
  if (!canvas) return;

  /* Skip when the user prefers reduced motion. */
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced) return;

  /* Skip when the user has data-saver enabled. */
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;

  /* Check for WebGL support. */
  try {
    if (!canvas.getContext('webgl2') && !canvas.getContext('webgl')) return;
  } catch {
    return;
  }

  /* Dynamic import — only loads when all conditions pass. */
  import('./scene').then(({ mount }) => mount(canvas));
}

/* ---------- Boot ---------- */

document.addEventListener('DOMContentLoaded', () => {
  initBeats();
  initPlay();
  initLoopBanner();
  tryMountScene();
});
