/** Settings: the Offlead Unlock row, and Restore purchase (DESIGN.md section 11). */
import { useState } from 'react';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { Button } from '../../ui/Button';
import { openPaywall } from './paywallStore';
import { unlockStrings as t } from './unlockStrings';

export function SettingsUnlockRow() {
  const { unlocked, price, restore } = useEntitlement();
  const [note, setNote] = useState('');

  function onRestore(): void {
    void restore().then((result) => {
      setNote(
        result.kind === 'found'
          ? `${t.restoreFoundHeadline}. ${t.restoreFoundBody}`
          : result.kind === 'not-found'
            ? `${t.restoreNotFoundHeadline} ${t.restoreNotFoundBody}.`
            : `${t.offlineHeadline}. ${t.offlineBody}.`,
      );
    });
  }

  return (
    <div data-testid="settings-unlock-row" className="flex flex-col gap-space-2">
      {unlocked ? (
        // Not beside the restore result that says the same ("Welcome back. Offlead is unlocked.").
        !note && <p className="m-0 text-body font-semibold">{t.alreadyUnlockedHeadline}.</p>
      ) : (
        <Button variant="secondary" onPress={() => openPaywall('offlead-badges')}>
          {price ? `${t.sheetLabel}: ${price}` : t.sheetLabel}
        </Button>
      )}
      <Button variant="quiet" onPress={onRestore}>
        {t.restore}
      </Button>
      <p role="status" className="m-0 min-h-[1.5em] text-body text-text-muted">
        {note}
      </p>
    </div>
  );
}
