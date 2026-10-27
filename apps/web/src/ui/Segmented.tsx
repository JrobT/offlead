import { useId } from 'react';
import { motion } from 'motion/react';
import { Radio, RadioGroup, type RadioGroupProps } from 'react-aria-components';
import { cx, focusRing } from './cx';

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
  /** Gallery only: force a focus ring on this value. */
  demoFocus?: string;
}

/**
 * Two-or-more segment toggle (Time / Steps). A radio group underneath, so
 * arrow keys move the choice and screen readers announce "1 of 2".
 * The thumb slides over 200ms; MotionConfig reducedMotion="user" makes it
 * jump instead.
 */
export function Segmented({ options, className, demoFocus, ...rest }: SegmentedProps) {
  const thumbId = useId();
  return (
    <RadioGroup
      {...rest}
      orientation="horizontal"
      className={cx('inline-flex max-w-full rounded-pill bg-surface p-1', className)}
    >
      {options.map((o) => (
        <Radio
          key={o.value}
          value={o.value}
          isDisabled={o.isDisabled}
          data-demo={demoFocus === o.value ? 'focus' : undefined}
          className={cx(
            'relative flex min-h-11 min-w-[72px] flex-1 cursor-pointer items-center justify-center rounded-pill px-space-3',
            'font-body font-semibold text-body select-none',
            'before:absolute before:inset-x-0 before:-inset-y-0.5 before:content-[""]',
            'text-text-muted data-[selected]:text-text',
            'data-[disabled]:cursor-not-allowed data-[disabled]:text-text-disabled',
            focusRing,
          )}
        >
          {({ isSelected }) => (
            <>
              {isSelected && (
                <motion.span
                  layoutId={thumbId}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-pill bg-bg"
                  transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                />
              )}
              <span className="relative">{o.label}</span>
            </>
          )}
        </Radio>
      ))}
    </RadioGroup>
  );
}
