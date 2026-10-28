// How each Teemo pose moves (T25), as plain data. No runtime import of Motion
// here: the static first render reads FIRST_FRAME from this file, and the
// animated layer (TeemoAnimated.tsx, a lazy chunk) plays the rest.
import type { AnimationOptions, AnimationSequence, DOMKeyframesDefinition } from 'motion/react';
import type { GroupName, TeemoPose } from './art';

/** DESIGN.md §5 `spring-teemo`. */
export const SPRING_TEEMO = { type: 'spring', stiffness: 400, damping: 22 } as const;
/** Idle movement stops by this point (WCAG 2.2.2; DESIGN.md §5). */
export const IDLE_LIMIT_S = 5;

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
 * Where a group starts when a pose's animation begins somewhere other than its
 * resting drawing: the head tilt of `oops` starts tilted and settles. The static
 * first render draws this frame, so swapping in the animated layer does not jump.
 * (The first keyframe of the matching track in `motionFor`; pinned in the tests.)
 */
export const FIRST_FRAME: Partial<Record<TeemoPose, Partial<Record<GroupName, string>>>> = {
  oops: { head: 'rotate(8deg)', ear: 'rotate(-10deg)' },
};
