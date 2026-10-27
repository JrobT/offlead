import {
  ToggleButton,
  ToggleButtonGroup,
  type ToggleButtonGroupProps,
  type ToggleButtonProps,
} from 'react-aria-components';
import { cx, focusRing, type DemoState } from './cx';

export interface ChipProps extends Omit<ToggleButtonProps, 'className' | 'style'> {
  className?: string;
  /** Gallery only: force a visual state. */
  demo?: DemoState;
}

/**
 * Time-option chip: a 40px pill. The hit area is padded out to 48px with a
 * pseudo-element so the visual stays chunky but not tall.
 */
export function Chip({ className, demo, ...rest }: ChipProps) {
  return (
    <ToggleButton
      {...rest}
      data-demo={demo}
      className={cx(
        'relative inline-flex h-10 items-center justify-center rounded-pill px-space-3',
        'font-body font-semibold text-body select-none cursor-pointer',
        'before:absolute before:inset-x-0 before:-inset-y-1 before:content-[""]',
        'bg-surface text-text',
        'hov:bg-surface-hover press:scale-[0.97]',
        'data-[selected]:bg-primary data-[selected]:text-on-primary data-[selected]:shadow-lip-sm',
        'data-[selected]:hov:bg-primary-hover',
        'data-[disabled]:text-text-disabled data-[disabled]:cursor-not-allowed',
        'data-[disabled]:data-[selected]:bg-surface data-[disabled]:data-[selected]:shadow-none',
        'transition-[transform,box-shadow,background-color,color] duration-100 ease-out',
        'motion-reduce:transition-none',
        focusRing,
        className,
      )}
    />
  );
}

/** A single-choice row of chips (one time option at a time). */
export function ChipGroup({
  className,
  ...rest
}: Omit<ToggleButtonGroupProps, 'className' | 'style' | 'selectionMode'> & { className?: string }) {
  return (
    <ToggleButtonGroup
      {...rest}
      selectionMode="single"
      disallowEmptySelection
      className={cx('flex flex-wrap gap-space-2 pb-[3px]', className)}
    />
  );
}
