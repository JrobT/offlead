/**
 * SettingsUnlockRow: a plain row in Settings that shows the unlock status
 * and opens the paywall when locked (DESIGN.md section 11).
 *
 * - When locked: shows "Offlead Unlock" with the price and opens the
 *   paywall when tapped.
 * - When unlocked: shows "Unlocked. Thank you."
 * - Always shows a "Restore purchase" button.
 */

import { openPaywall } from './paywallStore';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { unlockStrings } from './unlockStrings';
import type { LockedFeature } from '../../lib/entitlement/types';

export interface SettingsUnlockRowProps {
  /** The feature that was tapped to open the paywall (from LOCKED_FEATURES). */
  feature?: LockedFeature;
}

export function SettingsUnlockRow({
  feature = 'offlead-badges' as LockedFeature,
}: SettingsUnlockRowProps) {
  const { unlocked, price } = useEntitlement();

  return (
    <div className="flex items-center justify-between gap-space-3 rounded-lg bg-surface p-space-3">
      <div>
        <span className="font-body font-semibold text-body">
          {unlocked
            ? unlockStrings.alreadyUnlockedHeadline
            : `${unlockStrings.headline} — ${price ?? unlockStrings.priceLoading}`}
        </span>
      </div>
      <div className="flex items-center gap-space-2">
        {!unlocked && (
          <button
            type="button"
            aria-label={unlockStrings.chipAriaName(feature)}
            className="inline-flex h-chip cursor-pointer items-center gap-space-1 rounded-pill bg-surface px-space-3 font-body font-semibold text-body select-none ol-press"
            onClick={() => {
              openPaywall(feature);
            }}
          >
            <span>Unlock</span>
          </button>
        )}
        <button
          type="button"
          className="rounded-md bg-transparent px-space-3 py-space-2 text-primary text-body text-left font-body font-semibold select-none cursor-pointer hover:underline ol-press"
          onClick={() => {
            // Restore is handled by the paywall's restore flow.
            openPaywall(feature);
          }}
        >
          {unlockStrings.restore}
        </button>
      </div>
    </div>
  );
}
