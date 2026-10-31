/**
 * SettingsUnlockRow: a Settings row for the paywall (DESIGN.md section 11).
 *
 * When locked: shows "Offlead Unlock" with the price and opens the paywall.
 * When unlocked: shows "Unlocked. Thank you."
 * Always includes a "Restore purchase" text button.
 */

import { useCallback, useRef, type ButtonHTMLAttributes } from 'react';
import { Lock } from '@phosphor-icons/react/dist/csr';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { cx } from '../../ui/cx';
import { openPaywall } from './paywallStore';
import { unlockStrings } from './unlockStrings';

export interface SettingsUnlockRowProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The locked feature this row represents (from LOCKED_FEATURES). */
  feature: string;
}

/**
 * A Settings row: when locked shows "Offlead Unlock" with the price and
 * opens the paywall; when unlocked shows "Unlocked. Thank you."
 * Always a "Restore purchase" text button.
 */
export function SettingsUnlockRow({ feature, className, ...rest }: SettingsUnlockRowProps) {
  const entitlement = useEntitlement();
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

  const unlocked = entitlement.status === 'unlocked' && entitlement.unlocked;
  const price = entitlement.price;

  return (
    <div
      ref={setRef}
      data-testid="settings-unlock-row"
      className={cx(
        'flex w-full items-center justify-between gap-space-3',
        'rounded-md px-space-3 py-space-2',
        className,
      )}
    >
      <div className="flex flex-1 items-center gap-space-3">
        {unlocked ? (
          <span className="font-body text-body text-text">Unlocked. Thank you.</span>
        ) : (
          <>
            <span className="font-body font-semibold text-body text-text">Offlead Unlock</span>
            {price ? <span className="font-small text-body text-text-muted">{price}</span> : null}
            <button
              type="button"
              aria-label={unlockStrings.chipAriaName(feature)}
              className={cx(
                'inline-flex h-chip cursor-pointer items-center gap-space-1 rounded-pill',
                'bg-surface px-space-3 font-body font-semibold text-body select-none',
                'ol-press',
              )}
              onClick={() => {
                openPaywall(feature as Parameters<typeof openPaywall>[0]);
              }}
            >
              {/* Lock icon when locked, LockOpen when unlocked. */}
              <span aria-hidden="true">
                <Lock size="16" weight="fill" />
              </span>
              <span>Unlock</span>
            </button>
          </>
        )}
      </div>

      {/* Restore purchase text button (always visible). */}
      <button
        type="button"
        onClick={() => {}}
        className={cx(
          'rounded-md bg-transparent px-space-3 py-space-2',
          'font-body font-semibold text-body text-primary',
          'hov:underline hov:underline-offset-4 ol-press',
          'outline-none focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 focusring:outline-accent',
        )}
      >
        {unlockStrings.restore}
      </button>
    </div>
  );
}
