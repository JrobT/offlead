import type { ReactNode } from 'react';
import { cx } from './cx';
import { TeemoSlot } from './TeemoSlot';

export interface EmptyStateProps {
  /** The `subtitle` line: says what will appear here. */
  title: string;
  /** The `body` line: says how to get it. */
  body: string;
  /** Optional single action (a Button). */
  action?: ReactNode;
  /** Heading level of the title: h2 under a screen's h1, h1 when it is the screen. */
  as?: 'h1' | 'h2';
  className?: string;
}

/** DESIGN.md §6: Teemo (120px), a subtitle line, a body line, optionally one button. */
export function EmptyState({
  title,
  body,
  action,
  as: Heading = 'h2',
  className,
}: EmptyStateProps) {
  return (
    <section className={cx('flex flex-col items-center gap-space-3 text-center', className)}>
      <TeemoSlot size={120} />
      <Heading className="font-display text-subtitle font-extrabold">{title}</Heading>
      <p className="max-w-[65ch] text-body text-text-muted">{body}</p>
      {action && <div className="mt-space-2">{action}</div>}
    </section>
  );
}
