/**
 * LockChip: a locked-feature pill that opens the paywall (DESIGN.md section 11).
 *
 * A real `<button>` pill with `surface` fill, "Unlock" label in Figtree 600,
 * and a 16px Phosphor `Lock` glyph in `fill` weight. Accessible name:
 * "`<feature>`, locked. Opens Offlead Unlock."
 */

import { Lock } from '@phosphor-icons/react/dist/csr/Lock';
import { useCallback, useRef, type ButtonHTMLAttributes } from 'react';
import { cx } from '../../ui/cx';
import { openPaywall } from './paywallStore';
import { unlockStrings } from './unlockStrings';

export interface LockChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The locked feature this chip belongs to (from LOCKED_FEATURES). */
  feature: string;
}

/**
 * A small pill button: "Unlock" with a Phosphor Lock icon.
 *
 * On tap, opens the paywall for the given feature. The control it sits beside
 * works as normal; it is not greyed out.
 */
export function LockChip({ feature, className, ...rest }: LockChipProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const setRef = useCallback(
    (node: HTMLButtonElement | null) => {
      buttonRef.current = node;
      if (typeof rest.ref === 'function') {
        rest.ref(node);
      } else if (rest.ref) {
        (rest.ref as { current: HTMLButtonElement | null }).current = node;
      }
    },
    [rest.ref],
  );

  return (
    <button
      {...rest}
      ref={setRef}
      type="button"
      aria-label={unlockStrings.chipAriaName(feature)}
      data-testid="lock-chip"
      className={cx(
        'inline-flex h-chip cursor-pointer items-center gap-space-1 rounded-pill',
        'bg-surface px-space-3 font-body font-semibold text-body select-none',
        'ol-press',
        className,
      )}
      onClick={() => {
        openPaywall(feature as Parameters<typeof openPaywall>[0]);
      }}
    >
      <Lock size="16" weight="fill" aria-hidden="true" />
      <span>Unlock</span>
    </button>
  );
}
