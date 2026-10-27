import { strings } from '../strings';
import { cx } from './cx';

export interface TeemoSlotProps {
  /** Pixel size of the square. DESIGN.md §6 empty states use 120. */
  size?: number;
  className?: string;
}

/**
 * Placeholder for Teemo until the founder's Rive art arrives (T25): a rounded
 * box labelled "Teemo". Never draw the mascot in code. Whoever wires in the
 * real art replaces the body of this component and keeps the size and place.
 * It has a 1px `border-subtle` outline because `surface` on `bg` barely reads
 * in the light theme. Decorative, so it is hidden from screen readers.
 */
export function TeemoSlot({ size = 120, className }: TeemoSlotProps) {
  return (
    <div
      aria-hidden="true"
      data-testid="teemo-slot"
      className={cx(
        'flex shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface',
        'font-body text-caption font-semibold text-text-muted',
        className,
      )}
      style={{ width: size, height: size }}
    >
      {strings.teemo.label}
    </div>
  );
}
