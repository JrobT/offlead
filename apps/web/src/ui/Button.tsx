import type { Ref } from 'react';
import {
  Button as AriaButton,
  ProgressBar,
  type ButtonProps as AriaButtonProps,
} from 'react-aria-components';
import { cx, focusRing, type DemoState } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

export interface ButtonProps extends Omit<AriaButtonProps, 'className' | 'style' | 'isPending'> {
  variant?: ButtonVariant;
  /** Replaces the label with three dots; the button keeps its width. */
  isLoading?: boolean;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
  /** Gallery only: force a visual state. */
  demo?: DemoState;
}

const base =
  'relative inline-flex items-center justify-center font-body font-semibold text-body ' +
  'select-none cursor-pointer data-[disabled]:cursor-not-allowed ' +
  // Press (DESIGN.md §5, M4): styles/motion.css. Held, it scales to 0.97 (primary: drops 4px
  // instead) and lets go on spring-press; colours change over dur-instant. Reduced motion: no
  // scale and no transitions.
  'ol-press';

const variants: Record<ButtonVariant, string> = {
  primary:
    'ol-press-lip min-h-control px-space-4 rounded-md bg-primary text-on-primary shadow-lip-lg ' +
    'hov:bg-primary-hover press:translate-y-space-1 press:shadow-none ' +
    'data-[disabled]:bg-surface data-[disabled]:text-text-disabled data-[disabled]:shadow-none',
  secondary:
    'min-h-control px-space-4 rounded-md bg-primary-soft text-primary ' +
    'hov:bg-primary-soft-hover ' +
    'data-[disabled]:bg-surface data-[disabled]:text-text-disabled',
  // A destructive action: an outline in the error colour, so it never looks like the purchase.
  danger:
    'min-h-control px-space-4 rounded-md border-2 border-error bg-transparent text-error ' +
    'hov:bg-surface data-[disabled]:border-border data-[disabled]:text-text-disabled',
  quiet:
    'min-h-touch px-space-3 rounded-md bg-transparent text-primary ' +
    'hov:underline hov:underline-offset-4 press:bg-primary-soft ' +
    'data-[disabled]:text-text-disabled data-[disabled]:no-underline',
};

/** Three bouncing dots, or a static "…" under reduced motion. Announced as "Loading". */
function Dots() {
  return (
    <ProgressBar
      isIndeterminate
      aria-label="Loading"
      className="absolute inset-0 flex items-center justify-center"
    >
      <span aria-hidden="true" className="hidden motion-reduce:inline">
        …
      </span>
      <span aria-hidden="true" className="flex gap-space-1 motion-reduce:hidden">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            data-testid="loading-dot"
            className="size-space-2 rounded-pill bg-current animate-[ol-bounce_0.9s_var(--ol-ease-in-out)_infinite]"
            style={{ animationDelay: `${i * 120}ms` }}
          />
        ))}
      </span>
    </ProgressBar>
  );
}

/**
 * Loading is handled here, not by react-aria's `isPending`. That prop announces
 * through the library's live-announcer, which leaves an unnamed `role="img"`
 * (its `aria-labelledby` points at an id that is gone) in `div[role=log]` and
 * fails axe (`role-img-alt`). The button stays focusable and exposed as
 * busy, the dots are an indeterminate progress bar named "Loading", presses do
 * nothing, and a submit button stops submitting, as `isPending` does.
 */
function withoutPresses(props: AriaButtonProps): AriaButtonProps {
  return {
    ...props,
    onPress: undefined,
    onPressStart: undefined,
    onPressEnd: undefined,
    onPressChange: undefined,
    onPressUp: undefined,
    type: props.type === 'submit' ? 'button' : props.type,
  };
}

export function Button({
  variant = 'primary',
  isLoading = false,
  className,
  demo,
  children,
  ...props
}: ButtonProps) {
  const rest = isLoading ? withoutPresses(props) : props;
  return (
    <AriaButton
      {...rest}
      {...(isLoading && { 'aria-disabled': true, 'aria-busy': true, 'data-pending': true })}
      data-demo={demo}
      data-variant={variant}
      className={cx(
        base,
        variants[variant],
        focusRing,
        isLoading && 'pointer-events-none',
        className,
      )}
    >
      {(renderProps) => (
        <>
          <span className={cx('inline-flex items-center gap-space-2', isLoading && 'opacity-0')}>
            {typeof children === 'function' ? children(renderProps) : children}
          </span>
          {isLoading && <Dots />}
        </>
      )}
    </AriaButton>
  );
}
