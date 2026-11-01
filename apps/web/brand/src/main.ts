/**
 * Brand page bootstrapper.
 *
 * - Loads beats.ts (IntersectionObserver for phone screen swapping).
 * - Conditionally loads scene.ts (3D) only when capability.ts allows it: WebGL exists,
 *   no reduced motion, no data-saver, and the device is not weak.
 * - Shows a loop banner when the page is opened with a `#/loop=` hash.
 */
import { init as initBeats } from './beats';
import { initPlay } from './play';
import { initLoopBanner } from './loopBanner';
import { SCENE_ENABLED } from './config';
import { sceneBlockedReason } from './capability';

/* Content is only hidden for the entrance animation once JavaScript is running. */
document.documentElement.classList.add('js-on');

/* ---------- 3D scene (lazy, conditional) ---------- */

/**
 * Decides, now, whether the page gets its 3D layout, so the layout is right from the first
 * paint and never shifts while three.js loads. Returns the canvas to draw on, or null.
 */
function sceneCanvas(): HTMLCanvasElement | null {
  if (!SCENE_ENABLED) return null;
  const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
  if (!canvas) return null;

  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  const nav = navigator as Navigator & { deviceMemory?: number };

  /* WebGL, and the name of the renderer (a software renderer cannot hold 30 fps). */
  let hasWebGL = false;
  let renderer: string | undefined;
  try {
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (gl) {
      hasWebGL = true;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (info) renderer = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    }
  } catch {
    hasWebGL = false;
  }

  /* `__offleadForce3d` lets a test run the scene on a software renderer; it skips only the weak-device checks. */
  const force = Boolean((window as Window & { __offleadForce3d?: boolean }).__offleadForce3d);
  const reason = sceneBlockedReason(
    {
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      saveData: Boolean(conn?.saveData),
      hasWebGL,
      cores: navigator.hardwareConcurrency || undefined,
      memoryGb: nav.deviceMemory,
      renderer,
    },
    force,
  );
  if (reason) {
    document.documentElement.dataset.scene = reason;
    return null;
  }
  document.documentElement.classList.add('has-3d');
  return canvas;
}

/** Run `fn` once the page has painted and the browser is idle, so three.js never delays the first paint. */
function afterFirstPaint(fn: () => void): void {
  const idle = () => {
    const ric = (window as Window & { requestIdleCallback?: typeof requestIdleCallback })
      .requestIdleCallback;
    if (ric) ric(fn, { timeout: 2000 });
    else setTimeout(fn, 300);
  };
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load', idle, { once: true });
}

function mountScene(canvas: HTMLCanvasElement): void {
  const root = document.documentElement;
  /* Dynamic import: three.js only loads when every check passes. If it fails, the static page comes back. */
  import('./scene')
    .then(({ mount }) => mount(canvas))
    .catch(() => {
      root.classList.remove('has-3d');
      root.classList.add('no-3d');
    });
}

/* ---------- Boot ---------- */

const canvas = sceneCanvas();

document.addEventListener('DOMContentLoaded', () => {
  initBeats();
  initPlay();
  initLoopBanner();
});

if (canvas) afterFirstPaint(() => mountScene(canvas));
