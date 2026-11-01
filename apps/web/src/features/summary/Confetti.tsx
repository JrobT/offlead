import { useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';

const COLOUR_TOKENS = ['--ol-primary', '--ol-accent', '--ol-route', '--ol-success'];

/** canvas-confetti only reads hex colours; the tokens are hex, anything else is skipped. */
function tokenColours(): string[] | undefined {
  const style = getComputedStyle(document.documentElement);
  const colours = COLOUR_TOKENS.map((t) => style.getPropertyValue(t).trim()).filter((c) =>
    /^#[0-9a-f]{6}$/i.test(c),
  );
  return colours.length > 0 ? colours : undefined;
}

/**
 * Fires canvas-confetti once when `fire` becomes true (DESIGN.md §5). Under
 * reduced motion it renders nothing and never loads the library. The canvas is
 * decorative and never takes touches.
 */
export function Confetti({ fire }: { fire: boolean }) {
  const reduced = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  // A ref survives React's dev double-run of effects, so it fires once.
  const fired = useRef(false);

  useEffect(() => {
    if (!fire || reduced || fired.current) return;
    // At very large text (200%) the pieces would fall over words that already wrap; skip them.
    if (parseFloat(getComputedStyle(document.documentElement).fontSize) >= 28) return;
    fired.current = true;
    void import('canvas-confetti').then(({ default: confetti }) => {
      const el = canvas.current;
      if (!el) return; // unmounted before the library arrived
      const shoot = confetti.create(el, { resize: true, useWorker: false });
      const colors = tokenColours();
      void shoot({
        particleCount: 60,
        ticks: 90,
        spread: 75,
        startVelocity: 38,
        origin: { x: 0.5, y: 0.3 },
        disableForReducedMotion: true,
        ...(colors ? { colors } : {}),
      })?.then(() => el.setAttribute('data-fired', 'done'));
      el.setAttribute('data-fired', 'yes');
    });
  }, [fire, reduced]);

  if (reduced) return null;
  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      data-testid="confetti"
      className="pointer-events-none fixed inset-0 z-50 h-full w-full"
    />
  );
}
