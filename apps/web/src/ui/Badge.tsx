import type { ComponentProps } from 'react';
import { cx } from './cx';

export type BadgeVariant = 'green' | 'estimate' | 'pins';

export interface BadgeProps extends ComponentProps<'span'> {
  variant?: BadgeVariant;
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
export function Badge({ variant = 'pins', children, className, ...rest }: BadgeProps) {
  return (
    <span
      {...rest}
      data-variant={variant}
      className={cx(
        'inline-flex items-center gap-space-1 whitespace-nowrap rounded-pill bg-bg px-space-2 py-space-1',
        'font-body font-semibold text-caption',
        tone[variant],
        className,
      )}
    >
      <span>{children}</span>
      {variant === 'estimate' && (
        <span className="rounded-pill bg-surface px-space-1 text-text-muted">Estimate</span>
      )}
    </span>
  );
}
