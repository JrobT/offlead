import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { cx } from '../cx';
import { staggerMs, STAGGER_ROWS } from './tokens';

/** Where a piece of motion is (`data-motion`); e2e waits for `settled` (DESIGN.md §5). */
export type MotionState = 'entering' | 'exiting' | 'settled';

export interface PresenceProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  /** In or out. Turning false plays the exit, then unmounts the children. */
  show: boolean;
  children: ReactNode;
  /** Position in a group arriving together: waits `staggerMs(index, stagger)` before entering. */
  index?: number;
  /** How many items the stagger reaches (rows 6, cards 3); later ones arrive with the last. */
  stagger?: number;
  /** Open the item's space as it enters too (an item added to a list that was already there). */
  grow?: boolean;
  /** Close the space as it leaves (default). False for an item over the map that takes none. */
  collapse?: boolean;
  /** Play the entrance on the first mount (default). False: a restored screen shows at rest. */
  appear?: boolean;
  /** The outer element: a `li` in a list. */
  as?: 'div' | 'li' | 'section';
  /** After the exit, once the children are gone. */
  onExited?: () => void;
}

/** The transitions of the Presence's own two boxes, not its children's. */
function ownAnimations(outer: HTMLElement): Animation[] {
  if (typeof outer.getAnimations !== 'function') return [];
  const inner = outer.firstElementChild;
  return outer.getAnimations({ subtree: true }).filter((a) => {
    const target = (a.effect as KeyframeEffect | null)?.target;
    return target === outer || target === inner;
  });
}

/**
 * Shows and hides a piece of content with DESIGN.md §5's presence motion (M3 notices, M7 rows),
 * in CSS only (`.ol-presence` in styles/motion.css): it enters by fading in and rising 8 px on
 * spring-enter, and leaves by fading while its space closes on dur-quick, so what is below
 * slides up instead of jumping. Reduced motion: a 150 ms fade, the space closing after it.
 *
 * The children stay mounted until the exit has played, and are `inert` while they leave. Keep a
 * live region (role="status") outside, around the Presence, so it is there before the text.
 * A parent's `gap` stays until the item unmounts: in a gap layout, put the spacing inside.
 */
export function Presence({
  show,
  children,
  index = 0,
  stagger = STAGGER_ROWS,
  grow = false,
  collapse = true,
  appear = true,
  as: Tag = 'div',
  onExited,
  className,
  style,
  ...rest
}: PresenceProps) {
  const [mounted, setMounted] = useState(show);
  const [state, setState] = useState<MotionState>(show && appear ? 'entering' : 'settled');
  // Derived from the props during render (React's pattern for state that follows a prop).
  if (show && !mounted) {
    setMounted(true);
    setState('entering');
  } else if (show && state === 'exiting') {
    setState('entering');
  } else if (!show && mounted && state !== 'exiting') {
    setState('exiting');
  }

  const ref = useRef<HTMLElement>(null);
  const exited = useRef(onExited);
  useLayoutEffect(() => {
    exited.current = onExited;
  });

  useLayoutEffect(() => {
    if (state === 'settled') return;
    const outer = ref.current;
    if (!outer) return;
    let live = true;
    const done = () => {
      if (!live) return;
      if (state === 'exiting') {
        setMounted(false);
        setState('settled');
        exited.current?.();
      } else {
        setState('settled');
      }
    };
    // Reading the style starts the CSS transitions now, so they can be awaited. Their `finished`
    // follows the document timeline, not timers: Playwright's fake clock does not hold it.
    if (outer.firstElementChild) void getComputedStyle(outer.firstElementChild).opacity;
    const wait = (): void => {
      const running = ownAnimations(outer);
      if (running.length === 0) {
        done();
        return;
      }
      // A transition retargeted or cancelled rejects; look again at what is still running.
      void Promise.all(running.map((a) => a.finished)).then(
        () => {
          if (live) wait();
        },
        () => {
          if (live) wait();
        },
      );
    };
    wait();
    return () => {
      live = false;
    };
  }, [state]);

  if (!mounted) return null;
  const delay = state === 'entering' ? staggerMs(index, stagger) : 0;
  return (
    <Tag
      {...rest}
      ref={ref as never}
      data-motion={state}
      data-grow={grow ? '' : undefined}
      data-collapse={collapse ? undefined : 'false'}
      inert={state === 'exiting' || undefined}
      className={cx('ol-presence', className)}
      style={delay ? ({ ...style, '--ol-delay': `${delay}ms` } as CSSProperties) : style}
    >
      <div className="ol-presence-inner">{children}</div>
    </Tag>
  );
}
