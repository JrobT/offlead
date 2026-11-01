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
import { createWorld, HILL_SURFACE_Y, HILL_TOP } from './three/world';
import { isTooSlow } from './capability';

import { BEATS, poseAt, scrollProgress } from './cameraRails';

/** Teemo is built about 1 unit tall: on the page he is about 1.9 (DESIGN section 10, "bigger Teemo"). */
const TEEMO_SCALE = 1.9;

/** His head points along +x; this turns him a little away from the camera, so he shows in profile (a quarter turn, DESIGN section 7). */
const TEEMO_FACING = 0.25;

/** Where Teemo waits on the hill, and at the end of the walk (the route starts at the hill's foot). */
const ON_HILL = new THREE.Vector3(HILL_TOP.x, HILL_TOP.y + HILL_SURFACE_Y, HILL_TOP.z);
const WALK_END = new THREE.Vector3(0.6, 0.28, 4.6);
const UNDER_TREE = new THREE.Vector3(5.3, 0, 3.9);

/** The walking beat (index 4) spans this part of the scroll. */
const WALK_START = 4 / BEATS;
const WALK_END_PROGRESS = 5 / BEATS;

/** Frames to ignore, then frames to judge, before deciding that the device is too weak for 3D. */
const WARMUP_FRAMES = 8;
const JUDGE_FRAMES = 30;

/** Smooth step of x between a and b. */
function ease(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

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
    /* teemo.update() writes his group's own y (the bounce), so the stage carries where he is. */
    const stage = new THREE.Group();
    stage.add(teemo.group);
    stage.scale.setScalar(TEEMO_SCALE);
    stage.position.copy(ON_HILL);
    stage.rotation.y = TEEMO_FACING;

    /* ---------- Camera ---------- */

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 140);
    const startPose = poseAt(0);
    camera.position.set(...startPose.pos);
    camera.lookAt(...startPose.look);

    /* ---------- Scene (group everything) ---------- */

    const scene = new THREE.Scene();
    scene.fog = world.fog;
    scene.add(world.group);
    scene.add(world.lights);
    scene.add(stage);

    /* ---------- Pointer: Teemo's head follows it; a tap on him makes him hop ---------- */

    function onPointerMove(e: PointerEvent): void {
      const nx = (e.clientX / window.innerWidth) * 2 - 1; // -1..1
      const ny = -(e.clientY / window.innerHeight) * 2 + 1;
      teemo.lookAt(nx, ny);
    }

    const teemoScreen = new THREE.Vector3();

    /** A press near Teemo hops him (the canvas itself ignores the pointer, so this listens on the window). */
    function onPointerDown(e: PointerEvent): void {
      teemoScreen.copy(stage.position).setY(stage.position.y + (0.9 * TEEMO_SCALE) / 2);
      teemoScreen.project(camera);
      const sx = ((teemoScreen.x + 1) / 2) * window.innerWidth;
      const sy = ((1 - teemoScreen.y) / 2) * window.innerHeight;
      if (Math.hypot(e.clientX - sx, e.clientY - sy) < window.innerHeight * 0.14) teemo.play('hop');
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    /* ---------- Resize handling ---------- */

    /**
     * The page puts its words on the left and a phone on the right, so the scene is shifted
     * (a view offset, no extra rendering) to keep Teemo and the park in the gaps: centred on wide
     * screens, where the page leaves a gap between the words and the phone, and lower and to the
     * left on narrower ones.
     */
    let framing = 1;

    function onResize(): void {
      /* The canvas is fixed behind the page, so it follows the viewport (not its parent, which is as tall as the page). */
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const wide = w >= 860;
      if (w >= 1100) camera.setViewOffset(w, h, -w * 0.03, -h * 0.06, w, h);
      else if (wide) camera.setViewOffset(w, h, w * 0.27, -h * 0.29, w, h);
      /* A phone: the hero leaves its top third clear (styles.css), and Teemo stands there. */ else
        camera.setViewOffset(w, h, 0, h * 0.2, w, h);
      /* Tall, narrow screens see less sideways: stand further back so the scene still fits. */
      framing = camera.aspect < 1 ? Math.min(1.8, 1 / Math.sqrt(camera.aspect)) : 1;
      camera.updateProjectionMatrix();
    }

    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(document.documentElement);
    onResize();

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

    /* A weak device (median frame gap over 24 ms once warmed up) gets the static page instead (DESIGN section 10). */
    const frameGaps: number[] = [];
    let frames = 0;
    let rafId: number | null = null;
    let lastTime = performance.now();
    let lastTick = lastTime;
    const forced = Boolean((window as Window & { __offleadForce3d?: boolean }).__offleadForce3d);

    // Track which beats have already triggered a celebrate (once per beat).
    const celebrateSeen = new Set<number>();
    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const nextLook = new THREE.Vector3();
    const dir = new THREE.Vector3();
    let walking = false;
    let celebrateUntil = 0;
    let teemoState: 'idle' | 'sniff' | 'rest' | 'celebrate' = 'idle';

    function tick(now: number): void {
      rafId = requestAnimationFrame(tick);

      // Stop when tab is hidden or canvas is off-screen.
      if (document.hidden || !visible) {
        lastTick = now;
        return;
      }

      const gap = now - lastTick;
      lastTick = now;
      frames++;
      if (!forced && frames > WARMUP_FRAMES && frames <= WARMUP_FRAMES + JUDGE_FRAMES) {
        frameGaps.push(gap);
        if (frames === WARMUP_FRAMES + JUDGE_FRAMES && isTooSlow(frameGaps)) {
          fallBack();
          return;
        }
      }

      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      // --- Scroll progress & camera pose ---
      const progress = scrollProgress(
        window.scrollY,
        document.documentElement.scrollHeight,
        innerHeight,
      );

      // --- Route progress: draws over beats 1 to 3, then Teemo walks it in beat 4 ---
      const routeProgress = Math.max(0, Math.min(1, (progress - 0.1) / 0.4));
      world.route.setProgress(routeProgress);

      // --- Teemo state by beat (DESIGN §10, the eight beats) ---
      const beatIndex = Math.min(Math.floor(progress * BEATS), BEATS - 1);
      const walkT = ease(WALK_START, WALK_END_PROGRESS, progress);

      if (beatIndex === 4) {
        const p = world.route.pointAt(walkT);
        const tangent = world.route.tangentAt(walkT);
        stage.position.set(p.x, p.y, p.z);
        // His head points along +x, so turn him to face along the path.
        stage.rotation.y = Math.atan2(-tangent.z, tangent.x);
        walking = true;
      } else {
        if (walking || beatIndex === 0) {
          // Back from the walk: face the camera side again.
          stage.rotation.y = TEEMO_FACING;
        }
        walking = false;
        const spot = beatIndex === 5 ? WALK_END : beatIndex === 6 ? UNDER_TREE : ON_HILL;
        stage.position.copy(spot);
      }

      // Celebrate when entering beat 5 or 7 (for 1.8 s), then settle; every other beat has its own mood.
      // play() restarts the blend, so it is only called when the state changes.
      if (beatIndex === 5 || beatIndex === 7) {
        if (!celebrateSeen.has(beatIndex)) {
          celebrateSeen.add(beatIndex);
          celebrateUntil = now + 1800;
        }
      } else {
        celebrateSeen.delete(5);
        celebrateSeen.delete(7);
      }
      const wanted =
        now < celebrateUntil
          ? 'celebrate'
          : beatIndex === 1 || beatIndex === 3
            ? 'sniff'
            : beatIndex === 6
              ? 'rest'
              : 'idle';
      if (wanted !== teemoState) {
        teemoState = wanted;
        teemo.play(wanted);
      }

      // --- Camera: the rail, with the walking beat following Teemo ---
      const targetPose = poseAt(progress);
      pos.set(...targetPose.pos);
      look.set(...targetPose.look);
      const follow =
        ease(WALK_START - 0.03, WALK_START + 0.01, progress) *
        (1 - ease(WALK_END_PROGRESS - 0.01, WALK_END_PROGRESS + 0.03, progress));
      if (follow > 0) {
        const p = stage.position;
        pos.lerp(nextLook.set(p.x + 3.4, p.y + 2.6, p.z + 5.2), follow);
        look.lerp(nextLook.set(p.x, p.y + 1.0, p.z), follow);
      }

      pos.sub(look).multiplyScalar(framing).add(look);

      // Damped: the camera eases toward the pose, never lagging more than about a third of a second.
      const factor = 1 - Math.exp(-dt * 7);
      camera.getWorldDirection(dir);
      nextLook.copy(camera.position).add(dir.multiplyScalar(10));
      camera.position.lerp(pos, factor);
      nextLook.lerp(look, factor);
      camera.lookAt(nextLook);
      camera.fov += (targetPose.fov - camera.fov) * factor;
      camera.updateProjectionMatrix();

      // --- Update ---
      world.update(dt);
      teemo.update(dt);

      // --- Render ---
      renderer.render(scene, camera);
    }

    /** Too slow for 3D: drop it and show the static page. */
    function fallBack(): void {
      dispose();
      document.documentElement.classList.remove('has-3d');
      document.documentElement.classList.add('no-3d');
    }

    rafId = requestAnimationFrame(tick);

    /* ---------- Dispose ---------- */

    function dispose(): void {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      resizeObserver.disconnect();
      io.disconnect();
      if ('addEventListener' in darkMedia) {
        (darkMedia as MediaQueryList).removeEventListener('change', onDarkChange);
      }
      renderer.dispose();
      world.dispose();
      teemo.dispose();
    }

    return dispose;
  } catch (err) {
    // Any failure: add 'no-3d' class so CSS can show the static page.
    document.documentElement.classList.remove('has-3d');
    document.documentElement.classList.add('no-3d');
    console.error('[scene] mount failed:', err);
    return function noOpDispose(): void {
      // No-op: nothing was created.
    };
  }
}
