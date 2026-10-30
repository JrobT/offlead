import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';
import { cx } from './cx';
import { staggerMs, STAGGER_ROWS } from './motion/tokens';

/**
 * Whether a screen is still in its first batch: true until the first commit has landed. Items
 * that mount later (a block that appears when the walker changes period, rows that scroll into
 * a windowed list) read false and arrive at rest: only the first batch staggers in (DESIGN.md
 * §5, M7). Read `.current` while rendering the items.
 */
export function useFirstBatch(): RefObject<boolean> {
  const first = useRef(true);
  useEffect(() => {
    first.current = false;
  }, []);
  return first;
}

export interface RiseItemProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  /** Position in the group arriving together (from 0): it waits `staggerMs(index, count)`. */
  index: number;
  /** Pass `useFirstBatch().current`. Decided once, at mount: a later item stays at rest. */
  firstBatch: boolean;
  /** How far the stagger reaches (rows and tiles 6, cards 3). */
  count?: number;
  /** The element: a `li` in a list, a `div` for a `dl` group. */
  as?: 'li' | 'div';
  children: ReactNode;
}

/**
 * An item that is never removed (a stats tile, a ranked row) arriving: it fades in and rises 8 px
 * on spring-enter after its stagger delay (`.ol-rise-in`, styles/list-motion.css; DESIGN.md §5,
 * M7). Pure CSS, no wrapper element, so it can be a `dl` group. Rows that come and go use
 * `<Presence>` instead. Reduced motion: a 150 ms fade.
 */
export function RiseItem({
  index,
  firstBatch,
  count = STAGGER_ROWS,
  as: Tag = 'li',
  className,
  style,
  children,
  ...rest
}: RiseItemProps) {
  const [on] = useState(firstBatch);
  const delay = on ? staggerMs(index, count) : 0;
  return (
    <Tag
      {...rest}
      className={cx(className, on && 'ol-rise-in')}
      style={delay ? ({ ...style, '--ol-delay': `${delay}ms` } as CSSProperties) : style}
    >
      {children}
    </Tag>
  );
}
