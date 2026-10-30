import { useState, type ReactNode } from 'react';
import { cx } from './cx';
import { Presence } from './motion/Presence';

export interface HandoverProps {
  /** True while the data is on its way: `fallback` shows. */
  loading: boolean;
  /** The loading state (a `role="status"` line, say). It fades out over `dur-quick`. */
  fallback: ReactNode;
  /** What takes over. Only rendered once `loading` is false. */
  children: ReactNode;
  className?: string;
}

/**
 * Loading to content without a cut (DESIGN.md §5, M9): the loading state fades out over
 * `dur-quick` while the content fades in out of a light blur over `dur-base`; the loading state
 * floats over the top of the content's place, so neither waits for the other and nothing is
 * pushed down or up. Reduced motion: a 150 ms crossfade, no blur.
 *
 * Content that is there at the first render (no loading state was ever shown) is not animated.
 * Both pieces are CSS (`ol-handover-in`, `<Presence>`), so no animation engine is loaded.
 */
export function Handover({ loading, fallback, children, className }: HandoverProps) {
  // Whether this mounted while loading: only a real handover animates.
  const [fromLoading] = useState(loading);
  return (
    <div className={cx('relative', className)}>
      <Presence show={loading} appear={false} className="absolute inset-x-0 top-0">
        {fallback}
      </Presence>
      {!loading && <div className={fromLoading ? 'ol-handover-in' : undefined}>{children}</div>}
    </div>
  );
}
