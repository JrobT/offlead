import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../../ui/cx';
import { Presence } from '../../ui/motion/Presence';
import { STAGGER_CARDS } from '../../ui/motion/tokens';

export interface NoticeSlotProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  show: boolean;
  children: ReactNode;
  /** Position among notices that arrive together: each waits 40 ms more (DESIGN.md §5). */
  index?: number;
}

/**
 * A notice over the walking map (M3): it fades in and rises, and leaves by fading while its
 * space closes, so the notices below slide up instead of jumping. The `walk-notices` column
 * puts a gap between its children, and a gap stays until the child is unmounted: so the notice
 * carries its own space (`pb-space-2`, inside, where it closes with it) and cancels the gap
 * after it (`-mb-space-2`). The slot and its space take no pointer events: only the notice does,
 * so the map beside it stays draggable.
 */
export function NoticeSlot({ show, children, index = 0, className, ...rest }: NoticeSlotProps) {
  return (
    <Presence
      {...rest}
      show={show}
      index={index}
      stagger={STAGGER_CARDS}
      className={cx('pointer-events-none! -mb-space-2', className)}
    >
      <div className="pb-space-2">
        <div className="pointer-events-auto">{children}</div>
      </div>
    </Presence>
  );
}
