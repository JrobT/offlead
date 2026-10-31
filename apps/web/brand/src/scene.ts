/**
 * 3D scene for the brand site.
 *
 * Mounted via a guarded dynamic import in main.ts (only when WebGL exists,
 * the user has not requested reduced motion, and data-saver is off).
 *
 * Creates a Three.js scene with a rolling park diorama (world.ts), a
 * black Labrador Teemo (teemo.ts), and a scroll-driven camera rail
 * (cameraRails.ts).
 *
 * Performance budget (DESIGN §10): pixel ratio capped at 1.5, 30 fps
 * fallback when frames exceed 24 ms, rendering stops when hidden or
 * off-screen.
 */

import * as THREE from 'three';

import { createTeemo } from './three/teemo';
import { createWorld, HILL_TOP } from './three/world';

import { BEATS, poseAt, scrollProgress } from './cameraRails';

/* ── mount(canvas): () => void (dispose) ────────────────────────────── */

/**
 * Mount a 3D scene onto a canvas element.
 *
 * Returns a dispose function that removes all listeners and disposes
 * Three.js resources.  If creation fails for any reason, the dispose
 * is a no-op and document.documentElement gets a 'no-3d' class so CSS
 * can show the static page.
 */
export function mount(canvas: HTMLCanvasElement): () => void {
  try {
    /* Mark the document so CSS can show the canvas. */
    document.documentElement.classList.add('has-3d');

    /* ---------- Renderer ---------- */

    const dpr = Math.min(window.devicePixelRatio, 1.5);
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    });
    renderer.setPixelRatio(dpr);

    /* ---------- Dark mode detection ---------- */

    const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
    let isDark = darkMedia.matches;

    /* ---------- World (diorama) ---------- */

    const world = createWorld({ dark: isDark });
    renderer.setClearColor(world.fog.color, 1);

    /* ---------- Teemo at HILL_TOP ---------- */

    const teemo = createTeemo({ dark: isDark });
    teemo.group.position.set(HILL_TOP.x, HILL_TOP.y + 2.5, HILL_TOP.z);

    /* ---------- Camera ---------- */

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);

    /* ---------- Scene (group everything) ---------- */

    const scene = new THREE.Scene();
    scene.fog = world.fog;
    scene.add(world.group);
    scene.add(world.lights);
    scene.add(teemo.group);

    /* ---------- Pointer: lookAt for Teemo ---------- */

    function onPointerMove(e: MouseEvent): void {
      const nx = (e.clientX / window.innerWidth) * 2 - 1; // -1..1
      const ny = -(e.clientY / window.innerHeight) * 2 + 1;
      teemo.lookAt(nx, ny);
    }

    /** Pointer down on canvas: play hop when near Teemo (hero region). */
    function onPointerDown(e: MouseEvent): void {
      const rect = canvas.getBoundingClientRect();
      const cx = (e.clientX - rect.left) / rect.width;
      const cy = (e.clientY - rect.top) / rect.height;
      // Any click on the top-left hero region (cx < 0.5, cy < 0.5).
      if (cx < 0.5 && cy < 0.5) {
        const progress = scrollProgress(
          window.scrollY,
          document.documentElement.scrollHeight,
          innerHeight,
        );
        if (progress < 0.08) {
          teemo.play('hop');
        }
      }
    }

    /* ---------- Resize handling ---------- */

    function onResize(): void {
      /* The canvas is fixed behind the page, so it follows the viewport (not its parent, which is as tall as the page). */
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }

    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(document.documentElement);

    /* ---------- IntersectionObserver (stop rendering when off-screen) ---------- */

    let visible = true;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          visible = entry.isIntersecting;
        }
      },
      { threshold: 0 },
    );
    io.observe(canvas);

    /* ---------- Dark mode listener ---------- */

    function onDarkChange(e: MediaQueryList | MediaQueryListEvent): void {
      isDark = e.matches;
      teemo.setDark(isDark);
      world.setDark(isDark);
      renderer.setClearColor(world.fog.color, 1);
    }

    if ('addEventListener' in darkMedia) {
      (darkMedia as MediaQueryList).addEventListener('change', onDarkChange);
    }

    /* ---------- Animation loop ---------- */

    // Frame timing for 30 fps fallback.
    const frameTimes: number[] = [];
    const FRAME_TIME_THRESHOLD = 24; // ms
    const FRAME_COUNT_WINDOW = 20;
    let rafId: number | null = null;
    let lastTime = performance.now();

    // Track which beats have already triggered a celebrate (once per beat).
    const celebrateSeen = new Set<number>();

    function tick(now: number): void {
      rafId = requestAnimationFrame(tick);

      // Stop when tab is hidden or canvas is off-screen.
      if (document.hidden || !visible) return;

      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      // 30 fps cap: skip frames when average of last 20 frames exceeds 24 ms.
      frameTimes.push(now);
      if (frameTimes.length > FRAME_COUNT_WINDOW) frameTimes.shift();
      if (frameTimes.length >= FRAME_COUNT_WINDOW) {
        const avgDt =
          (frameTimes[frameTimes.length - 1]! - frameTimes[0]!) / (frameTimes.length - 1);
        if (avgDt > FRAME_TIME_THRESHOLD) return; // skip this frame
      }

      // --- Scroll progress & camera pose ---
      const progress = scrollProgress(
        window.scrollY,
        document.documentElement.scrollHeight,
        innerHeight,
      );

      // Smooth camera: exponential damping factor 1 - exp(-dt * 6).
      const targetPose = poseAt(progress);
      const factor = 1 - Math.exp(-dt * 6);

      const currentPos = camera.position;
      camera.position.set(
        currentPos.x + (targetPose.pos[0]! - currentPos.x) * factor,
        currentPos.y + (targetPose.pos[1]! - currentPos.y) * factor,
        currentPos.z + (targetPose.pos[2]! - currentPos.z) * factor,
      );

      // Look-at: interpolate the target look direction.
      const currentDir = camera.getWorldDirection(new THREE.Vector3());
      const currentLook = camera.position.clone().add(currentDir);
      const targetLook = new THREE.Vector3(
        targetPose.look[0]!,
        targetPose.look[1]!,
        targetPose.look[2]!,
      );
      const newLook = new THREE.Vector3(
        currentLook.x + (targetLook.x - currentLook.x) * factor,
        currentLook.y + (targetLook.y - currentLook.y) * factor,
        currentLook.z + (targetLook.z - currentLook.z) * factor,
      );
      camera.lookAt(newLook);

      // Smooth fov interpolation.
      camera.fov += (targetPose.fov - camera.fov) * factor;
      camera.updateProjectionMatrix();

      // --- Route progress: draws over beats 1 to 4 ---
      const routeProgress = Math.max(0, Math.min(1, (progress - 0.1) / 0.4));
      world.route.setProgress(routeProgress);

      // --- Teemo state by beat (DESIGN §10, the eight beats) ---
      const beatIndex = Math.min(Math.floor(progress * BEATS), BEATS - 1);

      // Celebrate once when entering beat 5 or 7.
      if (beatIndex === 5 || beatIndex === 7) {
        if (!celebrateSeen.has(beatIndex)) {
          celebrateSeen.add(beatIndex);
          teemo.play('celebrate');
        }
      } else {
        celebrateSeen.clear();
      }

      switch (beatIndex) {
        case 0: // idle — hero wide shot
          teemo.play('idle');
          break;
        case 1: // sniff — time chips float up
          teemo.play('sniff');
          break;
        case 2: // idle — low camera over park
          teemo.play('idle');
          break;
        case 3: // sniff — fence and pond close
          teemo.play('sniff');
          break;
        case 4: {
          // Walking: move Teemo along route.pointAt with tangent facing.
          const routeT = routeProgress;
          const pos = world.route.pointAt(routeT);
          const tangent = world.route.tangentAt(routeT);
          teemo.group.position.set(pos.x, pos.y + 2.5, pos.z);
          // Face along the tangent (rotate Y to face direction).
          const angle = Math.atan2(tangent.x, tangent.z);
          (teemo.group as THREE.Group).rotation.y = -angle;
          // Idle bob while walking.
          const bob = Math.sin(now / 200) * 0.03;
          teemo.group.position.y = pos.y + 2.5 + bob;
          break;
        }
        case 5:
          // Celebrate once (handled above on entry).
          break;
        case 6: // rest — calm under a tree
          teemo.play('rest');
          break;
        case 7:
          // Celebrate once (handled above on entry).
          break;
      }

      // --- Update ---
      world.update(dt);
      teemo.update(dt);

      // --- Render ---
      renderer.render(scene, camera);
    }

    rafId = requestAnimationFrame(tick);

    /* ---------- Dispose ---------- */

    return function dispose(): void {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      resizeObserver.disconnect();
      io.disconnect();
      if ('addEventListener' in darkMedia) {
        (darkMedia as MediaQueryList).removeEventListener('change', onDarkChange);
      }
      renderer.dispose();
      world.dispose();
      teemo.dispose();
    };
  } catch (err) {
    // Any failure: add 'no-3d' class so CSS can show the static page.
    document.documentElement.classList.add('no-3d');
    console.error('[scene] mount failed:', err);
    return function noOpDispose(): void {
      // No-op: nothing was created.
    };
  }
}
