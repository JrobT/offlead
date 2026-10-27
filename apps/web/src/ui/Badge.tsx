import type { ReactNode } from 'react';
import { cx } from './cx';

export type BadgeVariant = 'green' | 'estimate' | 'pins';

export interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
}

const tone: Record<BadgeVariant, string> = {
  green: 'text-success',
  estimate: 'text-accent',
  pins: 'text-text',
};

/**
 * Status pill, `bg` fill so it reads on a `surface` card.
 * green = green share, estimate = off-lead estimate (always carries the
 * "Estimate" label), pins = dog spots on the loop.
 */
export function Badge({ variant = 'pins', children, className }: BadgeProps) {
  return (
    <span
      data-variant={variant}
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-pill bg-bg px-space-2 py-1',
        'font-body font-semibold text-caption',
        tone[variant],
        className,
      )}
    >
      <span>{children}</span>
      {variant === 'estimate' && (
        <span className="rounded-pill bg-surface px-1.5 text-text-muted">Estimate</span>
      )}
    </span>
  );
}
