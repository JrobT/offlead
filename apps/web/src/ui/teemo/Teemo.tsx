import {
  motion,
  useAnimate,
  useReducedMotionConfig,
  type AnimationOptions,
  type AnimationSequence,
  type DOMKeyframesDefinition,
} from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { cx } from '../cx';
import {
  isGroup,
  placeTransform,
  SILHOUETTE_ROLES,
  TEEMO_ART,
  TEEMO_BOX,
  type Group,
  type Part,
  type TeemoPose,
} from './art';

export type { TeemoPose } from './art';
export { TEEMO_POSES } from './art';

export interface TeemoProps {
  /**
   * idle (home: breathes, blinks, one wag), sniff (loading loops), celebrate
   * (summary: one hop and a wag), rest (empty states: lying down) and oops
   * (gentle errors: a head tilt).
   */
  pose?: TeemoPose;
  /** Pixel size of the square. DESIGN.md §6 empty states use 120. */
  size?: number;
  /**
   * The accessible name. Leave it out where Teemo sits beside text that says
   * the same thing (every current use): he is then decorative and hidden
   * from screen readers.
   */
  label?: string;
  /**
   * `auto` outlines him only in the dark theme (DESIGN.md §7, a 3px
   * `#cbd7cf` line); `always` is the sticker look; `never` turns it off.
   */
  outline?: 'auto' | 'always' | 'never';
  className?: string;
}

const role = (r: string) => `var(--ol-teemo-${r})`;

/** DESIGN.md §5 `spring-teemo`. */
export const SPRING_TEEMO = { type: 'spring', stiffness: 400, damping: 22 } as const;
/** Idle movement stops by this point (WCAG 2.2.2; DESIGN.md §5). */
export const IDLE_LIMIT_S = 5;

function renderPart(p: Part, key: string, silhouette: string | null): ReactNode {
  if (silhouette) {
    if (!p.fill || !SILHOUETTE_ROLES.has(p.fill)) return null;
    return <path key={key} d={p.d} style={{ fill: silhouette, stroke: silhouette }} />;
  }
  if (p.stroke) {
    return (
      <path
        key={key}
        d={p.d}
        fill="none"
        strokeWidth={p.width ?? 1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ stroke: role(p.stroke) }}
      />
    );
  }
  return <path key={key} d={p.d} style={{ fill: role(p.fill ?? 'fur') }} />;
}

function renderGroup(g: Group, key: string, silhouette: string | null): ReactNode {
  const children = g.children.map((c, i) =>
    isGroup(c)
      ? renderGroup(c, `${key}.${i}`, silhouette)
      : renderPart(c, `${key}.${i}`, silhouette),
  );
  // The placement is an attribute; the animation is a CSS transform on an
  // inner group, so the two never overwrite each other.
  // A motion.g keeps the view-box pivot while it animates (a plain element
  // animated by useAnimate is switched to fill-box, which moves the pivot).
  const inner = g.name ? (
    <motion.g
      data-g={g.name}
      style={{
        transformBox: 'view-box',
        originX: `${g.pivot?.[0] ?? 0}px`,
        originY: `${g.pivot?.[1] ?? 0}px`,
      }}
    >
      {children}
    </motion.g>
  ) : (
    children
  );
  const transform = placeTransform(g.place);
  return transform ? (
    <g key={key} transform={transform}>
      {inner}
    </g>
  ) : (
    <g key={key}>{inner}</g>
  );
}

const sel = (name: string) => `[data-g="${name}"]`;
const rand = (min: number, max: number) => min + Math.random() * (max - min);

/** One looping track (sniff only): which group, what it does, and how. */
type Loop = [selector: string, keyframes: DOMKeyframesDefinition, options: AnimationOptions];

export interface PoseMotion {
  /** One-shot movement, played once as a Motion sequence (segments may share a group). */
  once?: AnimationSequence;
  /** Loops that run until the pose changes (only while loading). */
  loops?: Loop[];
}

/** One blink: the eyes close for a moment and open again. */
const blink = (at: number): AnimationSequence[number] => [
  sel('eyes'),
  { scaleY: [1, 0.1, 1] },
  { duration: 0.2, at, ease: 'easeInOut' },
];

/** How each pose moves. Everything but sniff ends, idle within IDLE_LIMIT_S. */
export function motionFor(pose: TeemoPose): PoseMotion {
  switch (pose) {
    case 'idle': {
      // Two slow breaths, a greeting wag, and two blinks about 3 s apart.
      const first = rand(1, 1.5);
      return {
        once: [
          [
            sel('body'),
            { scaleY: [1, 1.022, 1, 1.022, 1] },
            { duration: 4.6, ease: 'easeInOut', at: 0 },
          ],
          [
            sel('tail'),
            { rotate: [0, 10, -5, 8, 0] },
            { duration: 1.1, ease: 'easeInOut', at: 0.2 },
          ],
          blink(first),
          blink(first + rand(3, 3.2)),
        ],
      };
    }
    case 'sniff':
      // Sniff, sniff, pause, with the tail going: a loading indicator, so it
      // loops until the loops arrive.
      return {
        loops: [
          [
            sel('head'),
            { rotate: [0, -7, 0, -7, 0, 0] },
            { duration: 1.4, times: [0, 0.12, 0.24, 0.36, 0.48, 1], repeat: Infinity },
          ],
          [
            sel('tail'),
            { rotate: [0, 14, -6, 14, 0] },
            { duration: 1.1, repeat: Infinity, ease: 'easeInOut' },
          ],
        ],
      };
    case 'celebrate':
      // One hop that lands on spring-teemo, and a happy thump of the tail:
      // about 1.2 s (dur-celebrate).
      return {
        once: [
          [sel('body'), { y: -14, scaleY: 1.03 }, { duration: 0.22, ease: [0.2, 0, 0, 1], at: 0 }],
          [sel('shadow'), { scaleX: 0.82, opacity: 0.6 }, { duration: 0.22, at: 0 }],
          [sel('body'), { y: 0, scaleY: 1 }, { ...SPRING_TEEMO, at: 0.22 }],
          [sel('shadow'), { scaleX: 1, opacity: 1 }, { ...SPRING_TEEMO, at: 0.22 }],
          [
            sel('tail'),
            { rotate: [0, 16, -6, 16, -6, 0] },
            { duration: 1.1, ease: 'easeInOut', at: 0.1 },
          ],
        ],
      };
    case 'rest':
      // Two slow, sleepy breaths, then still.
      return {
        once: [
          [sel('chest'), { scaleY: [1, 1.035, 1, 1.035, 1] }, { duration: 4.8, ease: 'easeInOut' }],
        ],
      };
    case 'oops':
      // The head tilts in on spring-teemo, once.
      return {
        once: [
          [sel('head'), { rotate: [8, 0] }, { ...SPRING_TEEMO, at: 0 }],
          [sel('ear'), { rotate: [-10, 0] }, { ...SPRING_TEEMO, at: 0.05 }],
        ],
      };
  }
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
  // Honours <MotionConfig reducedMotion> (main.tsx: "user", the system setting).
  const reduced = Boolean(useReducedMotionConfig());
  const [scope, animate] = useAnimate<SVGSVGElement>();
  const [done, setDone] = useState<string | null>(null);
  const art = TEEMO_ART[pose];
  const running = !reduced && done !== pose;

  useEffect(() => {
    if (reduced) return;
    let live = true;
    const { once, loops = [] } = motionFor(pose);
    const controls = loops.map(([target, keyframes, options]) =>
      animate(target, keyframes, options),
    );
    if (once) {
      const played = animate(once);
      controls.push(played);
      // A stopped animation also settles, so only a live effect marks the pose done.
      played.then(() => live && setDone(pose)).catch(() => undefined);
    }
    return () => {
      live = false;
      controls.forEach((c) => c.stop());
    };
  }, [animate, pose, reduced]);

  // Outline: 3 px at any size, drawn as a stroke twice that width behind the art.
  const outlineColour =
    outline === 'never' ? null : outline === 'always' ? 'var(--ol-share-outline)' : role('outline');
  const outlineWidth = (2 * Math.max(1.5, Math.min(3, size / 40)) * TEEMO_BOX) / size;

  return (
    <svg
      ref={scope}
      viewBox={`0 0 ${TEEMO_BOX} ${TEEMO_BOX}`}
      width={size}
      height={size}
      overflow="visible"
      data-testid="teemo"
      data-pose={pose}
      data-animated={running ? 'true' : 'false'}
      className={cx('shrink-0', className)}
      {...(label
        ? { role: 'img', 'aria-label': label }
        : { 'aria-hidden': true, focusable: false })}
    >
      {label && <title>{label}</title>}
      <motion.g data-g="shadow" style={{ transformBox: 'fill-box', transformOrigin: '50% 50%' }}>
        {renderPart(art.shadow, 'shadow', null)}
      </motion.g>
      {outlineColour && (
        <g data-layer="outline" strokeWidth={outlineWidth} strokeLinejoin="round">
          {renderGroup(art.root, 'o', outlineColour)}
        </g>
      )}
      <g data-layer="art">{renderGroup(art.root, 'a', null)}</g>
    </svg>
  );
}
