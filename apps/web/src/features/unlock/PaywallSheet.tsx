/**
 * Offlead Unlock: the paywall, a modal opened by a lock chip or the Settings row
 * (DESIGN.md section 11). Mount `<PaywallSheet />` once at the app root.
 *
 * The body is keyed on the store's session counter, so every open starts with
 * fresh state (no result left over from the last time).
 */
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { useEffect, useRef, useState } from 'react';
import {
  LOCKED_FEATURES,
  type LockedFeature,
  type PurchaseResult,
  type RestoreResult,
} from '../../lib/entitlement/types';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { Teemo } from '../../ui/teemo/Teemo';
import { closePaywall, usePaywall } from './paywallStore';
import { unlockStrings as t } from './unlockStrings';

/** One line for each locked feature, shown in the swipeable row. */
const FEATURE_LINES: Record<LockedFeature, string> = {
  'offlead-badges': 'See where dogs can likely run off-lead, plus dog spots and rules on the map.',
  'loop-options': 'Well-lit, paved, hot day, or fewer likely meeting points.',
  'share-layouts': 'Three share-card layouts and your own photo on the card.',
  history: 'Every walk you have recorded, not just the last five.',
  stats: 'Steps, distance and new parks by week, month and year.',
  places: 'Save as many places and favourite loops as you like.',
  gpx: 'Export one walk or all your walks as GPX.',
  'loop-link': 'Send a loop to a friend in a link.',
};

type Outcome =
  | { kind: 'none' }
  | { kind: 'purchase'; result: PurchaseResult }
  | { kind: 'restore'; result: RestoreResult };

/** The one sentence the status region says for an outcome (copy: DESIGN.md section 11). */
function message(outcome: Outcome): string {
  if (outcome.kind === 'purchase') {
    switch (outcome.result.kind) {
      case 'success':
        return t.successHeadline;
      case 'pending':
        return `${t.pendingHeadline}. ${t.pendingBody}`;
      case 'failed':
        return `${t.failedHeadline}. ${t.failedBody}.`;
      case 'offline':
        return `${t.offlineHeadline}. ${t.offlineBody}.`;
      case 'cancelled':
        return '';
    }
  }
  if (outcome.kind === 'restore') {
    switch (outcome.result.kind) {
      case 'found':
        return `${t.restoreFoundHeadline}. ${t.restoreFoundBody}`;
      case 'not-found':
        return `${t.restoreNotFoundHeadline} ${t.restoreNotFoundBody}.`;
      case 'offline':
        return `${t.offlineHeadline}. ${t.offlineBody}.`;
    }
  }
  return '';
}

function PaywallBody({ feature }: { feature: LockedFeature | null }) {
  const { unlocked, price, purchase, restore } = useEntitlement();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'none' });
  const [busy, setBusy] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);

  const celebrate =
    (outcome.kind === 'purchase' && outcome.result.kind === 'success') ||
    (outcome.kind === 'restore' && outcome.result.kind === 'found');

  // No auto-close (a screen reader may not have finished the message in 1.2 s, WCAG 2.2.1): the
  // sheet stays until "Done". The buy button is gone once unlocked, so focus would be lost with
  // it; it goes to the status line, which a screen reader reads out in full, and Tab reaches Done.
  useEffect(() => {
    if (celebrate) statusRef.current?.focus();
  }, [celebrate]);

  // A busy button is not `disabled`: that would drop focus out of the dialog. It stays focusable,
  // exposed as disabled and busy, and presses do nothing (as Button's `isLoading` does).
  function onBuy(): void {
    if (busy) return;
    setBusy(true);
    void purchase().then((result) => {
      setBusy(false);
      setOutcome({ kind: 'purchase', result });
    });
  }

  function onRestore(): void {
    if (busy) return;
    setBusy(true);
    void restore().then((result) => {
      setBusy(false);
      setOutcome({ kind: 'restore', result });
    });
  }

  /** Opens the feature row on the card for the control that opened the sheet. */
  function scrollToFeature(node: HTMLUListElement | null): void {
    if (!node || !feature) return;
    const card = node.querySelector<HTMLElement>(`[data-feature="${feature}"]`);
    if (card) node.scrollLeft = card.offsetLeft - node.offsetLeft;
  }

  return (
    <Dialog
      aria-label={t.sheetLabel}
      className="flex max-h-[92svh] flex-col gap-space-3 outline-none"
    >
      {/* Layout (X1, review finding 5): only this middle part scrolls, so the price button and
          "Not now" are always on screen, at 200% text too. `shrink-0` keeps the carousel cards
          whole inside it. */}
      <div className="flex min-h-0 flex-col gap-space-3 overflow-y-auto">
        <div className="flex shrink-0 items-center gap-space-3">
          <Teemo pose={celebrate ? 'celebrate' : 'idle'} size={72} />
          <div>
            {/* Opened from a lock: say which feature this is about before the general pitch. */}
            {feature ? (
              <p className="m-0 font-semibold text-body text-text-muted">
                {t.comesWith(t.featureNames[feature])}
              </p>
            ) : null}
            <Heading slot="title" className="m-0 font-display text-subtitle font-extrabold">
              {t.headline}
            </Heading>
            <p className="m-0 text-body text-text-muted">{t.subHeadline}</p>
          </div>
        </div>

        <ul className="m-0 flex shrink-0 list-none flex-col gap-space-1 p-0">
          {t.tickRows.map((row) => (
            <li key={row} className="flex gap-space-2 text-body">
              <span aria-hidden="true" className="text-primary">
                ✓
              </span>
              <span>{row}</span>
            </li>
          ))}
        </ul>

        {/* After the ticks, which say the same: if the middle is short, the cut falls here. */}
        <ul
          ref={scrollToFeature}
          aria-label={t.carouselLabel}
          // A scrolling row must be reachable by keyboard (WCAG 2.1.1); LoopCarousel does the same.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className={cx(
            'm-0 -mx-space-4 flex shrink-0 list-none snap-x snap-mandatory gap-space-2 overflow-x-auto p-0 px-space-4',
            focusRing,
          )}
        >
          {LOCKED_FEATURES.map((key) => (
            <li
              key={key}
              data-feature={key}
              className="w-[70%] shrink-0 snap-center rounded-lg bg-surface p-space-3"
            >
              <p className="m-0 font-semibold text-text">{t.featureNames[key]}</p>
              <p className="m-0 text-body text-text-muted">{FEATURE_LINES[key]}</p>
            </li>
          ))}
        </ul>

        <p
          ref={statusRef}
          role="status"
          tabIndex={-1}
          className="m-0 min-h-[1.5em] shrink-0 text-body font-semibold text-text outline-none"
        >
          {message(outcome)}
        </p>
      </div>

      <div className="flex shrink-0 flex-col gap-space-3">
        {unlocked ? (
          // Not while the status line above is already saying so (restore: "Welcome back...").
          !celebrate && <p className="m-0 text-body font-semibold">{t.alreadyUnlockedHeadline}.</p>
        ) : (
          <>
            <Button aria-disabled={busy} aria-busy={busy} onPress={onBuy}>
              {busy ? t.purchasing : price ? t.priceButton(price) : 'Unlock'}
            </Button>
            <p className="m-0 text-center text-body text-text-muted">{t.priceNote}</p>
          </>
        )}
        <div className="flex flex-wrap items-center justify-center gap-space-3">
          <Button variant="quiet" aria-disabled={busy} onPress={onRestore}>
            {t.restore}
          </Button>
          <Button variant="quiet" onPress={closePaywall}>
            {celebrate ? t.done : t.notNow}
          </Button>
          <a
            className="inline-flex min-h-[44px] items-center text-body text-primary underline"
            href="/terms/"
            target="_blank"
            rel="noreferrer"
          >
            {t.terms}
          </a>
        </div>
      </div>
    </Dialog>
  );
}

export function PaywallSheet() {
  const { open, feature, session } = usePaywall();
  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) closePaywall();
      }}
      isDismissable
      className="ol-scrim fixed inset-0 z-50 flex items-end justify-center bg-text/40 p-space-3 min-[600px]:items-center"
    >
      <Modal className="ol-dialog w-full max-w-[420px] rounded-lg bg-bg p-space-4 text-text">
        <PaywallBody key={session} feature={feature} />
      </Modal>
    </ModalOverlay>
  );
}
