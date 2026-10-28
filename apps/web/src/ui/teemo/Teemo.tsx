import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
} from 'react';
import { FIRST_FRAME } from './motionFor';
import { TeemoSvg, type Slots, type TeemoProps } from './TeemoSvg';

export type { TeemoPose } from './art';
export { TEEMO_POSES } from './art';
export { IDLE_LIMIT_S, motionFor, SPRING_TEEMO } from './motionFor';
export type { TeemoProps } from './TeemoSvg';

// Teemo is two layers (the Walk screen's first-load budget, docs/perf.md):
//
//  1. The static pose, a plain SVG with no Motion. It renders at once, in the
//     first load, with the pose's first animation frame already drawn.
//  2. The animated layer (TeemoAnimated.tsx, with Motion), a separate chunk that
//     is fetched when the browser is idle after the first paint. It draws the
//     same markup, so the swap changes nothing on screen until he starts moving.
//
// Under the system's reduced-motion setting the second chunk is never fetched.

const REDUCED = '(prefers-reduced-motion: reduce)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.(REDUCED);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

/** The system setting that `<MotionConfig reducedMotion="user">` (main.tsx) follows. */
function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(REDUCED).matches ?? false,
    () => false,
  );
}

type AnimatedLayer = ComponentType<TeemoProps>;
let loaded: AnimatedLayer | null = null;
let loading: Promise<AnimatedLayer> | null = null;

/** Fetches the animated layer once; a failed fetch can be tried again later. */
function loadAnimated(): Promise<AnimatedLayer> {
  loading ??= import('./TeemoAnimated').then(
    (m) => (loaded = m.default),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Runs `run` once the browser is idle (after the first paint); returns a cancel. */
function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: 1500 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 100);
  return () => clearTimeout(id);
}

/** Plain groups, with the first animation frame for poses that start tilted. */
function staticSlots(pose: TeemoProps['pose'], startFrame: boolean): Slots {
  return {
    named: (name, [px, py], children) => {
      const transform = startFrame && pose ? FIRST_FRAME[pose]?.[name] : undefined;
      // The same view-box pivot the animated layer's motion.g uses.
      const style: CSSProperties | undefined = transform
        ? { transformBox: 'view-box', transformOrigin: `${px}px ${py}px`, transform }
        : undefined;
      return (
        <g data-g={name} style={style}>
          {children}
        </g>
      );
    },
    shadow: (children) => (
      <g data-g="shadow" style={{ transformBox: 'fill-box', transformOrigin: '50% 50%' }}>
        {children}
      </g>
    ),
  };
}

/**
 * Teemo, the founder's black Labrador (T25). Hand-drawn SVG, animated with
 * Motion; under reduced motion each pose is a still. See ui/teemo/art.ts for
 * the drawing and DESIGN.md §5 and §7 for the rules.
 */
export function Teemo({
  pose = 'idle',
  size = 120,
  label,
  outline = 'auto',
  className,
}: TeemoProps) {
  const reduced = usePrefersReducedMotion();
  const [Animated, setAnimated] = useState<AnimatedLayer | null>(() => loaded);

  useEffect(() => {
    if (reduced || Animated) return;
    let live = true;
    const cancel = whenIdle(() => {
      loadAnimated()
        .then((layer) => live && setAnimated(() => layer))
        // Offline or a stale chunk: he stays a still, which is a complete Teemo.
        .catch(() => undefined);
    });
    return () => {
      live = false;
      cancel();
    };
  }, [reduced, Animated]);

  const props = { pose, size, label, outline, className };
  if (!reduced && Animated) return <Animated {...props} />;
  return <TeemoSvg {...props} slots={staticSlots(pose, !reduced)} animated={false} />;
}
