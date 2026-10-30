import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { cx } from '../../ui/cx';

export interface GrowPanelProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  open: boolean;
  /** CSS `transform-origin`: the middle of the button it opens from, in the panel's own box. */
  origin: string;
  children: ReactNode;
}

/** The panel's own transitions (not its children's). */
function ownAnimations(el: HTMLElement): Animation[] {
  if (typeof el.getAnimations !== 'function') return [];
  return el.getAnimations().filter((a) => a.playState === 'running');
}

/**
 * A small panel that opens from its button (DESIGN.md §5, M2): the loop options and the map
 * credits. It grows from `origin` (the button) from 0.9 and faded on spring-enter, and shrinks
 * back to 0.95 over dur-quick on ease-away (`ol-grow` in styles/overlays.css). It stays mounted
 * until the exit has played, and is `inert` while it leaves, so input goes to what is under it
 * at once. `data-motion` is `entering`, `exiting` or `settled`, for e2e (`settled()`).
 * Reduced motion: a 150 ms fade.
 */
export function GrowPanel({ open, origin, className, style, children, ...rest }: GrowPanelProps) {
  const [mounted, setMounted] = useState(open);
  const [motion, setMotion] = useState<'entering' | 'exiting' | 'settled'>(
    open ? 'entering' : 'settled',
  );
  // Derived from the prop during render (React's pattern for state that follows a prop).
  if (open && (!mounted || motion === 'exiting')) {
    setMounted(true);
    setMotion('entering');
  } else if (!open && mounted && motion !== 'exiting') {
    setMotion('exiting');
  }

  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (motion === 'settled') return;
    const el = ref.current;
    if (!el) return;
    let live = true;
    // Reading the style starts the transitions now, so they can be awaited. Their `finished`
    // follows the document timeline, not timers (Playwright's fake clock does not hold it).
    void getComputedStyle(el).opacity;
    const wait = (): void => {
      const running = ownAnimations(el);
      if (running.length === 0) {
        if (motion === 'exiting') setMounted(false);
        setMotion('settled');
        return;
      }
      // A transition that is retargeted (closed while it opens) rejects: look again.
      void Promise.all(running.map((a) => a.finished)).then(
        () => live && wait(),
        () => live && wait(),
      );
    };
    wait();
    return () => {
      live = false;
    };
  }, [motion]);

  if (!mounted) return null;
  return (
    <div
      {...rest}
      ref={ref}
      data-state={open ? 'open' : 'closed'}
      data-motion={motion}
      inert={!open || undefined}
      className={cx('ol-grow', className)}
      style={{ ...style, transformOrigin: origin } as CSSProperties}
    >
      {children}
    </div>
  );
}
