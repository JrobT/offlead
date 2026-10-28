import { animate, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';

/** DESIGN.md §5: summary stats count up over 600 ms. */
export const COUNT_UP_MS = 600;

/**
 * Progress from 0 to 1 over 600 ms once `active`. Under reduced motion it is
 * 1 straight away (static values, no count-up).
 */
export function useCountUp(active: boolean): number {
  const reduced = useReducedMotion();
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (!active) return;
    if (reduced) return;
    const controls = animate(0, 1, {
      duration: COUNT_UP_MS / 1000,
      ease: 'easeOut',
      onUpdate: setProgress,
      onComplete: () => setProgress(1),
    });
    return () => controls.stop();
  }, [active, reduced]);
  return reduced && active ? 1 : progress;
}
