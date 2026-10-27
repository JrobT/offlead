import type { Ref } from 'react';
import { Radio, RadioGroup, type RadioGroupProps } from 'react-aria-components';
import { cx, focusRing, type DemoState } from './cx';

export interface SegmentedOption {
  value: string;
  label: string;
  isDisabled?: boolean;
}

export interface SegmentedProps extends Omit<
  RadioGroupProps,
  'className' | 'style' | 'children' | 'orientation'
> {
  options: SegmentedOption[];
  className?: string;
  ref?: Ref<HTMLDivElement>;
  /** Gallery only: `focus` shows the focus ring on the selected segment. */
  demo?: Extract<DemoState, 'focus'>;
}

/**
 * Two-or-more segment toggle (Time / Steps). A radio group underneath, so
 * arrow keys move the choice and screen readers announce "1 of 2".
 * One thumb slides with a CSS transform over 200ms (no transition under
 * prefers-reduced-motion). Segments are equal width. Height and padding are in
 * rem (44px and 8px at the default size), so at large text sizes the segments
 * and the thumb grow with the label instead of the label touching the edge,
 * and a long label wraps rather than spilling out of the thumb.
 */
export function Segmented({ options, className, demo, ...rest }: SegmentedProps) {
  const count = options.length;
  return (
    <RadioGroup
      {...rest}
      orientation="horizontal"
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      className={cx('relative inline-grid max-w-full rounded-pill bg-surface p-space-1', className)}
    >
      {({ state }) => {
        const index = options.findIndex((o) => o.value === state.selectedValue);
        return (
          <>
            <span
              aria-hidden="true"
              data-testid="segment-thumb"
              className={cx(
                'pointer-events-none absolute inset-y-space-1 left-space-1 rounded-pill',
                'border-[1.5px] border-border-strong bg-segment-thumb',
                'transition-transform duration-200 ease-out motion-reduce:transition-none',
                index < 0 && 'opacity-0',
              )}
              style={{
                width: `calc((100% - 2 * var(--ol-space-1)) / ${count})`,
                transform: `translateX(${Math.max(index, 0) * 100}%)`,
              }}
            />
            {options.map((o) => (
              <Radio
                key={o.value}
                value={o.value}
                isDisabled={o.isDisabled}
                data-demo={
                  demo === 'focus' && state.selectedValue === o.value ? 'focus' : undefined
                }
                className={cx(
                  'relative z-10 flex min-h-[2.75rem] min-w-0 cursor-pointer items-center justify-center rounded-pill px-[0.5rem] py-[0.25rem]',
                  'font-body font-semibold text-body text-center leading-tight select-none [overflow-wrap:anywhere]',
                  'before:absolute before:inset-x-0 before:-inset-y-space-1 before:content-[""]',
                  'text-text-muted data-[selected]:text-text',
                  'data-[disabled]:cursor-not-allowed data-[disabled]:text-text-disabled',
                  focusRing,
                )}
              >
                {o.label}
              </Radio>
            ))}
          </>
        );
      }}
    </RadioGroup>
  );
}
