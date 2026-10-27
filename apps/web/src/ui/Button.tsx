import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components';
import { cx, focusRing, type DemoState } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet';

export interface ButtonProps extends Omit<AriaButtonProps, 'className' | 'style' | 'isPending'> {
  variant?: ButtonVariant;
  /** Replaces the label with three dots; the button keeps its width. */
  isLoading?: boolean;
  className?: string;
  /** Gallery only: force a visual state. */
  demo?: DemoState;
}

const base =
  'relative inline-flex items-center justify-center font-body font-semibold text-body ' +
  'select-none cursor-pointer data-[disabled]:cursor-not-allowed ' +
  'transition-[transform,box-shadow,background-color,color] duration-100 ease-out ' +
  'motion-reduce:transition-none';

const variants: Record<ButtonVariant, string> = {
  primary:
    'min-h-[52px] px-space-4 rounded-md bg-primary text-on-primary shadow-lip-lg ' +
    'hov:bg-primary-hover press:translate-y-1 press:shadow-none ' +
    'data-[disabled]:bg-surface data-[disabled]:text-text-disabled data-[disabled]:shadow-none',
  secondary:
    'min-h-[52px] px-space-4 rounded-md bg-primary-soft text-primary ' +
    'hov:bg-primary-soft-hover press:scale-[0.98] ' +
    'data-[disabled]:bg-surface data-[disabled]:text-text-disabled',
  quiet:
    'min-h-12 px-space-3 rounded-md bg-transparent text-primary ' +
    'hov:underline hov:underline-offset-4 press:bg-primary-soft ' +
    'data-[disabled]:text-text-disabled data-[disabled]:no-underline',
};

function Dots() {
  return (
    <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center gap-1.5">
      <span className="hidden motion-reduce:inline">…</span>
      <span className="flex gap-1.5 motion-reduce:hidden">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            data-testid="loading-dot"
            className="size-2 rounded-pill bg-current animate-[ol-bounce_0.9s_var(--ol-ease-in-out)_infinite]"
            style={{ animationDelay: `${i * 120}ms` }}
          />
        ))}
      </span>
    </span>
  );
}

export function Button({
  variant = 'primary',
  isLoading = false,
  className,
  demo,
  children,
  ...rest
}: ButtonProps) {
  return (
    <AriaButton
      {...rest}
      isPending={isLoading}
      data-demo={demo}
      data-variant={variant}
      className={cx(base, variants[variant], focusRing, className)}
    >
      {(renderProps) => (
        <>
          <span className={cx('inline-flex items-center gap-2', isLoading && 'opacity-0')}>
            {typeof children === 'function' ? children(renderProps) : children}
          </span>
          {isLoading && <Dots />}
        </>
      )}
    </AriaButton>
  );
}
