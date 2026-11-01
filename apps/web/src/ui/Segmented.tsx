import { useCallback, useLayoutEffect, useRef, useState, type Ref } from 'react';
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
 * One thumb glides with a CSS transform on spring-glide, a ~2% overshoot (`ol-glide`; it
 * jumps under prefers-reduced-motion), and the labels' colours follow over 200ms. Segments are equal width. Height and padding are in
 * rem (44px and 8px at the default size), so at large text sizes the segments
 * and the thumb grow with the label instead of the label touching the edge,
 * and a long label wraps rather than spilling out of the thumb.
 * A label wraps between words only. When even the longest word does not fit
 * its segment (large text on a narrow screen), the segments stack in one
 * column and the thumb moves vertically, instead of a word breaking mid-way.
 */
export function Segmented({ options, className, demo, ref, ...rest }: SegmentedProps) {
  const count = options.length;
  const groupRef = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      groupRef.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  const [stacked, setStacked] = useState(false);
  // The width the row needs, learnt when it overflowed; used to switch back.
  const needed = useRef(0);
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const check = () => {
      if (!stacked) {
        // Overflowing, or a long label pushing its column wider than the others: the thumb is
        // one equal share wide, so unequal columns would leave the label under its edge.
        const widths = Array.from(group.querySelectorAll<HTMLElement>(':scope > label')).map(
          (r) => r.offsetWidth,
        );
        const widest = Math.max(0, ...widths);
        const uneven = widths.length > 1 && widest - Math.min(...widths) > 1;
        if (uneven || group.scrollWidth > group.clientWidth + 1) {
          const style = getComputedStyle(group);
          const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
          needed.current = Math.max(
            group.scrollWidth,
            widest * widths.length + (Number.isNaN(pad) ? 0 : pad),
          );
          setStacked(true);
        }
      } else {
        const parent = group.parentElement;
        const pad = parent
          ? parseFloat(getComputedStyle(parent).paddingLeft) +
            parseFloat(getComputedStyle(parent).paddingRight)
          : 0;
        const room = parent ? parent.clientWidth - (Number.isNaN(pad) ? 0 : pad) : 0;
        if (room > 0 && room >= needed.current) setStacked(false);
      }
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(group);
    if (group.parentElement) observer.observe(group.parentElement);
    return () => observer.disconnect();
  }, [stacked, options]);
  return (
    <RadioGroup
      {...rest}
      ref={setRef}
      orientation={stacked ? 'vertical' : 'horizontal'}
      data-stacked={stacked ? 'true' : undefined}
      style={
        stacked
          ? { gridTemplateColumns: 'minmax(0, 1fr)', gridAutoRows: '1fr' }
          : { gridTemplateColumns: `repeat(${count}, minmax(min-content, 1fr))` }
      }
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
                'pointer-events-none absolute rounded-pill',
                stacked ? 'inset-x-space-1 top-space-1' : 'inset-y-space-1 left-space-1',
                'border-[1.5px] border-border-strong bg-segment-thumb',
                // Glides on spring-glide (DESIGN.md §5, M4); jumps under reduced motion.
                'ol-glide',
                index < 0 && 'opacity-0',
              )}
              style={
                stacked
                  ? {
                      height: `calc((100% - 2 * var(--ol-space-1)) / ${count})`,
                      transform: `translateY(${Math.max(index, 0) * 100}%)`,
                    }
                  : {
                      width: `calc((100% - 2 * var(--ol-space-1)) / ${count})`,
                      transform: `translateX(${Math.max(index, 0) * 100}%)`,
                    }
              }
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
                  'relative z-10 flex min-h-[3rem] min-w-[3rem] cursor-pointer items-center justify-center rounded-pill px-[0.5rem] py-[0.25rem]',
                  'font-body font-semibold text-body text-center leading-tight select-none [overflow-wrap:break-word]',
                  'before:absolute before:inset-x-0 before:-inset-y-space-1 before:content-[""]',
                  'text-text-muted data-[selected]:text-text',
                  'transition-colors duration-200 ease-out motion-reduce:transition-none',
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
