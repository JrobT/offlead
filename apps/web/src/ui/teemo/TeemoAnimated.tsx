// The animated layer of Teemo (T25), a lazy chunk: Motion (about 44 KB gzip)
// stays out of the first load. Teemo.tsx draws the static pose at once and
// swaps this in when the browser is idle. It draws exactly the same markup,
// with <motion.g> where the static one has a <g>, so nothing moves on the swap.
import { motion, useAnimate, useReducedMotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import type { TeemoPose } from './art';
import { motionFor } from './motionFor';
import { TeemoSvg, type Slots, type TeemoProps } from './TeemoSvg';

const SLOTS: Slots = {
  // A motion.g keeps the view-box pivot while it animates (a plain element
  // animated by useAnimate is switched to fill-box, which moves the pivot).
  named: (name, [px, py], children) => (
    <motion.g
      data-g={name}
      style={{ transformBox: 'view-box', originX: `${px}px`, originY: `${py}px` }}
    >
      {children}
    </motion.g>
  ),
  shadow: (children) => (
    <motion.g data-g="shadow" style={{ transformBox: 'fill-box', transformOrigin: '50% 50%' }}>
      {children}
    </motion.g>
  ),
};

export default function TeemoAnimated({
  pose = 'idle',
  size = 120,
  label,
  outline = 'auto',
  className,
}: TeemoProps) {
  // Honours <MotionConfig reducedMotion> (main.tsx: "user", the system setting).
  // Teemo.tsx has already kept this chunk away under the system setting; this
  // also covers a MotionConfig that says "always".
  const reduced = Boolean(useReducedMotionConfig());
  const [scope, animate] = useAnimate<SVGSVGElement>();
  const [done, setDone] = useState<TeemoPose | null>(null);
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

  return (
    <TeemoSvg
      pose={pose}
      size={size}
      label={label}
      outline={outline}
      className={className}
      slots={SLOTS}
      animated={running}
      svgRef={scope}
    />
  );
}
