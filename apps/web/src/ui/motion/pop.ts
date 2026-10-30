import { useLayoutEffect, useRef, type RefObject } from 'react';
import { springs, type SpringName } from './tokens';

const REDUCED = '(prefers-reduced-motion: reduce)';

/** `prefers-reduced-motion: reduce`, read now (false where there is no matchMedia). */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia(REDUCED).matches;
}

/**
 * A spring token as a Web Animation timing, read from its CSS variable (`--ol-spring-<name>`),
 * so JS and CSS play the same curve without a copy of it here. Falls back to the token's length
 * on ease-out where the variable is missing (tests).
 */
export function springTiming(
  name: SpringName,
  from: Element = document.documentElement,
): { duration: number; easing: string } {
  const value = getComputedStyle(from).getPropertyValue(`--ol-spring-${name}`).replace(/\s+/g, ' ');
  const match = /^\s*([\d.]+)ms (.+?)\s*$/.exec(value);
  if (match?.[1] && match[2]) return { duration: Number(match[1]), easing: match[2] };
  return { duration: springs[name].ms, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
}

/**
 * Pops an element: scales it from `from` to rest on spring-pop (a ~9% overshoot), as a Web
 * Animation (no Motion). Nothing under reduced motion, or where the browser cannot animate.
 */
export function pop(el: Element, from = 0.94): Animation | null {
  if (prefersReducedMotion() || typeof el.animate !== 'function') return null;
  try {
    return el.animate({ scale: [String(from), '1'] }, springTiming('pop', el));
  } catch {
    // A browser without linear() easing: no pop, the state still shows.
    return null;
  }
}

/**
 * Pops `target` each time `on` turns true; never on the first render (a chip already selected
 * when the screen opens shows at rest).
 */
export function usePopOnChange(target: RefObject<Element | null>, on: boolean, from?: number) {
  const was = useRef(on);
  useLayoutEffect(() => {
    if (on && !was.current && target.current) pop(target.current, from);
    was.current = on;
  }, [on, target, from]);
}
