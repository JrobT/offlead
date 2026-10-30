import { Check } from '@phosphor-icons/react/dist/csr/Check';
import { useCallback, useRef, type Ref, type RefObject } from 'react';
import {
  ToggleButton,
  ToggleButtonGroup,
  type ToggleButtonGroupProps,
  type ToggleButtonProps,
} from 'react-aria-components';
import { cx, focusRing, type DemoState } from './cx';
import { usePopOnChange } from './motion/pop';

export interface ChipProps extends Omit<ToggleButtonProps, 'className' | 'style'> {
  className?: string;
  ref?: Ref<HTMLButtonElement>;
  /**
   * A tick before the label while selected (chips that toggle on their own, like the loop
   * options): its room opens and it pops in (DESIGN.md §5, M4).
   */
  tick?: boolean;
  /** Gallery only: force a visual state. */
  demo?: DemoState;
}

/** Pops the chip when it becomes selected (a component, so it can sit in the render prop). */
function PopOnSelect({ on, target }: { on: boolean; target: RefObject<HTMLButtonElement | null> }) {
  usePopOnChange(target, on);
  return null;
}

/**
 * Time-option chip: a 40px pill. The hit area is padded out to 48px with a
 * pseudo-element so the visual stays chunky but not tall.
 *
 * Motion (DESIGN.md §5, M4): presses to 0.97 (`ol-press`); selecting it pops it on spring-pop as
 * its fill and lip change over dur-instant, and its tick (with `tick`) pops in.
 */
export function Chip({ className, demo, tick = false, children, ref, ...rest }: ChipProps) {
  const own = useRef<HTMLButtonElement | null>(null);
  const setRef = useCallback(
    (node: HTMLButtonElement | null) => {
      own.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  return (
    <ToggleButton
      {...rest}
      ref={setRef}
      data-demo={demo}
      className={cx(
        'relative inline-flex h-chip items-center justify-center rounded-pill px-space-3',
        'font-body font-semibold text-body select-none cursor-pointer',
        'before:absolute before:inset-x-0 before:-inset-y-space-1 before:content-[""]',
        'bg-surface text-text',
        'hov:bg-surface-hover',
        'data-[selected]:bg-primary data-[selected]:text-on-primary data-[selected]:shadow-lip-sm',
        'data-[selected]:hov:bg-primary-hover',
        'data-[disabled]:cursor-not-allowed data-[disabled]:text-text-disabled',
        // Disabled and selected: the selected colours must not win.
        'data-[disabled]:data-[selected]:bg-surface data-[disabled]:data-[selected]:text-text-disabled',
        'data-[disabled]:data-[selected]:shadow-none',
        // Press, and colour changes over dur-instant (styles/motion.css); none under reduced motion.
        'ol-press',
        focusRing,
        className,
      )}
    >
      {(renderProps) => (
        <>
          <PopOnSelect on={renderProps.isSelected} target={own} />
          {tick && (
            <span
              aria-hidden="true"
              data-testid="chip-tick"
              data-on={renderProps.isSelected || undefined}
              className="ol-reveal-x"
            >
              <span className="flex items-center">
                {/* In em, so it grows with the label at large text sizes. */}
                <Check
                  size="1em"
                  weight="bold"
                  data-on={renderProps.isSelected || undefined}
                  className="ol-pop mr-[0.25em] shrink-0"
                />
              </span>
            </span>
          )}
          {tick ? (
            // Its own box, so a label that wraps stays next to the tick.
            <span className="min-w-0">
              {typeof children === 'function' ? children(renderProps) : children}
            </span>
          ) : typeof children === 'function' ? (
            children(renderProps)
          ) : (
            children
          )}
        </>
      )}
    </ToggleButton>
  );
}

/** A single-choice row of chips (one time option at a time). */
export function ChipGroup({
  className,
  ...rest
}: Omit<ToggleButtonGroupProps, 'className' | 'style' | 'selectionMode'> & {
  className?: string;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <ToggleButtonGroup
      {...rest}
      selectionMode="single"
      disallowEmptySelection
      className={cx('flex flex-wrap gap-space-2 pb-space-1', className)}
    />
  );
}
