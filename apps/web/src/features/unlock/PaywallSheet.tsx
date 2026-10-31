/**
 * PaywallSheet: a small modal dialog for the Offlead Unlock paywall
 * (DESIGN.md section 11).
 *
 * Renders only when usePaywall().open. Uses the repo's dialog/overlay pattern
 * (ModalOverlay + Modal from react-aria-components) and the Presence motion
 * component so enter and exit animate with the repo's tokens and the page
 * behind is inert while open.
 *
 * Owns: PaywallSheet.tsx, PaywallSheet.test.tsx,
 *        SettingsUnlockRow.tsx, SettingsUnlockRow.test.tsx.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { cx } from '../../ui/cx';
import { Button } from '../../ui/Button';
import { Presence } from '../../ui/motion/Presence';
import { Teemo } from '../../ui/teemo/Teemo';
import { usePaywall, closePaywall } from './paywallStore';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import { unlockStrings } from './unlockStrings';

/** A purchase or restore result during the paywall session. */
type PaywallResult =
  | { kind: 'success' }
  | { kind: 'pending' }
  | { kind: 'cancelled' }
  | { kind: 'failed' }
  | { kind: 'offline' };

/* ------------------------------------------------------------------ */
/* Feature carousel card (static preview built from existing tokens).  */
/* ------------------------------------------------------------------ */

const carouselFeatures: { key: string; preview: ReactNode }[] = [
  {
    key: 'offlead-badges',
    preview: (
      <div className="flex flex-col items-center gap-space-2">
        <div className="flex gap-space-1">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-success text-on-primary">
            <span className="text-caption" aria-hidden>
              ✓
            </span>
          </span>
          <span className="rounded-pill bg-primary-soft px-space-2 text-caption text-primary">
            Off-lead likely
          </span>
        </div>
        <div className="flex gap-space-1">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-on-primary">
            <span className="text-caption" aria-hidden>
              🐾
            </span>
          </span>
          <span className="rounded-pill bg-primary-soft px-space-2 text-caption text-primary">
            Dog spot
          </span>
        </div>
      </div>
    ),
  },
  {
    key: 'loop-options',
    preview: (
      <div className="flex flex-col items-center gap-space-2">
        <div className="flex gap-space-1">
          <span className="rounded-pill bg-surface px-space-2 text-caption text-text">
            Well-lit
          </span>
          <span className="rounded-pill bg-surface px-space-2 text-caption text-text">Paved</span>
          <span className="rounded-pill bg-surface px-space-2 text-caption text-text">Hot day</span>
        </div>
      </div>
    ),
  },
  {
    key: 'share-layouts',
    preview: (
      <div className="flex flex-col items-center gap-space-2">
        <div className="flex h-24 w-32 items-center justify-center rounded-lg bg-primary-soft">
          <span className="text-caption text-text-muted">Share card</span>
        </div>
        <span className="rounded-pill bg-primary-soft px-space-2 text-caption text-primary">
          With photo
        </span>
      </div>
    ),
  },
  {
    key: 'history',
    preview: (
      <div className="flex flex-col gap-space-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex items-center gap-space-2 rounded-md bg-surface px-space-2 py-space-1"
          >
            <span className="h-4 w-4 rounded-full bg-primary-soft" />
            <span className="h-2 w-16 rounded bg-text-muted/50" />
          </div>
        ))}
      </div>
    ),
  },
  {
    key: 'stats',
    preview: (
      <div className="grid grid-cols-2 gap-space-2">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="flex flex-col items-center gap-space-1 rounded-lg bg-surface p-space-2"
          >
            <span className="font-display text-subtitle font-extrabold text-text">42</span>
            <span className="text-caption text-text-muted">mins</span>
          </div>
        ))}
      </div>
    ),
  },
  {
    key: 'places',
    preview: (
      <div className="flex flex-col gap-space-1">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex items-center gap-space-2 rounded-md bg-surface px-space-2 py-space-1"
          >
            <span className="h-4 w-4 rounded-full bg-accent" />
            <span className="h-2 w-12 rounded bg-text-muted/50" />
          </div>
        ))}
      </div>
    ),
  },
  {
    key: 'gpx',
    preview: (
      <div className="flex flex-col items-center gap-space-2">
        <div className="flex h-20 w-28 items-center justify-center rounded-lg bg-primary-soft">
          <span className="text-caption text-text-muted">.gpx</span>
        </div>
        <span className="text-caption text-text-muted">Export your walks</span>
      </div>
    ),
  },
  {
    key: 'loop-link',
    preview: (
      <div className="flex flex-col items-center gap-space-2">
        <div className="flex h-20 w-32 items-center justify-center rounded-lg bg-primary-soft">
          <span className="text-caption text-text-muted">Link</span>
        </div>
        <span className="text-caption text-text-muted">Send a loop</span>
      </div>
    ),
  },
];

/* ------------------------------------------------------------------ */
/* PaywallSheet component.                                            */
/* ------------------------------------------------------------------ */

export function PaywallSheet() {
  const { open, feature } = usePaywall();
  const { status, unlocked, price, purchase, restore } = useEntitlement();

  // Track the purchase/restore result during the open session.
  const [result, setResult] = useState<PaywallResult | null>(null);
  const [restoreResult, setRestoreResult] = useState<
    { kind: 'found' } | { kind: 'not-found' } | { kind: 'offline' } | null
  >(null);
  const [carouselIndex, setCarouselIndex] = useState(0);
  // Whether the sheet is visually open (for Presence).
  const [sheetVisible, setSheetVisible] = useState(false);
  // A timer to auto-close on success, cleared on unmount.
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Open the sheet when the paywall store says so; reset state on feature change.
  useEffect(() => {
    if (open && feature && !sheetVisible) {
      setSheetVisible(true);
      setResult(null);
      setRestoreResult(null);
      // Default carousel index to the tapped feature.
      const featureIndex = carouselFeatures.findIndex((f) => f.key === feature);
      setCarouselIndex(featureIndex >= 0 ? featureIndex : 0);
    } else if (!open) {
      // Clear the success timer if the paywall was closed externally.
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      // Let the exit animation play, then hide.
      setSheetVisible(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, feature]);

  // Clean up the close timer on unmount.
  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  // Derive the "already unlocked" state.
  const alreadyUnlocked = unlocked && status === 'unlocked';

  // Derive the current state headline and body from the result or the hook.
  const stateInfo = computeStateInfo(result, restoreResult, alreadyUnlocked, price);

  const headlineId = useId();
  const bodyId = useId();

  // Carousel dots.
  const dots = carouselFeatures.map((f, i) => (
    <button
      key={f.key}
      type="button"
      aria-current={i === carouselIndex ? 'true' : undefined}
      aria-label={unlockStrings.carouselDotsLabel(f.key)}
      data-testid={`carousel-dot-${i}`}
      className={cx('paywall-dot cursor-pointer', i === carouselIndex && 'bg-primary')}
      onClick={() => setCarouselIndex(i)}
    />
  ));

  // Tick rows.
  const tickRows = unlockStrings.tickRows.map((text, i) => (
    <div key={text} className="paywall-tick" data-testid={`tick-row-${i}`}>
      <span data-on={true} />
      <span>{text}</span>
    </div>
  ));

  // Feature carousel content.
  const carouselItems = carouselFeatures.map((f, i) => (
    <div
      key={f.key}
      data-on={i === carouselIndex}
      data-testid={`carousel-card-${i}`}
      className={cx('snap-center shrink-0 paywall-card')}
    >
      {f.preview}
    </div>
  ));

  function handlePurchase(): void {
    if (alreadyUnlocked || status === 'unlocked') return;
    void (async () => {
      const res = await purchase();
      setResult(res);
      if (res.kind === 'success') {
        // Auto-close after ~1.2s (DESIGN.md §11).
        closeTimerRef.current = setTimeout(() => {
          closePaywall();
        }, 1200);
      }
    })();
  }

  function handleRestore(): void {
    void (async () => {
      const res = await restore();
      setRestoreResult(res);
      if (res.kind === 'found') {
        // Restore found: the user is now unlocked.
        closeTimerRef.current = setTimeout(() => {
          closePaywall();
        }, 1200);
      }
    })();
  }

  function handleClose(): void {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    closePaywall();
  }

  function handleEscape(): void {
    handleClose();
  }

  // The "result" region for screen readers (aria-live=polite).
  const resultRegion = renderResultRegion(result, restoreResult, alreadyUnlocked, price);

  return (
    <Presence
      show={sheetVisible}
      appear
      as="div"
      data-testid="paywall-sheet"
      onExited={() => {
        // Reset state after the exit animation completes.
        setResult(null);
        setRestoreResult(null);
      }}
    >
      <ModalOverlay
        isOpen={sheetVisible}
        onOpenChange={(isOpen) => {
          if (!isOpen) handleEscape();
        }}
        isDismissable
        className="ol-scrim fixed inset-0 z-50 flex items-end justify-center bg-text/40 p-space-3 pb-[max(var(--ol-space-3),var(--ol-inset-bottom))] min-[600px]:items-center"
        onClick={(e: React.MouseEvent<HTMLDivElement>) => {
          // Clicking the scrim closes the sheet.
          if (e.target === e.currentTarget) {
            handleEscape();
          }
        }}
      >
        <Modal className={cx('paywall-sheet w-full max-w-[420px]', 'flex max-h-[85svh] flex-col')}>
          <Dialog
            role="alertdialog"
            aria-labelledby={headlineId}
            aria-describedby={bodyId}
            data-testid="paywall-dialog"
            className="flex flex-col gap-space-4 overflow-y-auto rounded-t-lg bg-bg p-space-4 text-text outline-none"
          >
            {/* 1. Teemo sits (rest pose, 120px on a mint disc). */}
            <div className="flex justify-center" data-testid="paywall-teemo">
              <Teemo pose="rest" size={120} />
            </div>

            {/* 2. Headline. */}
            <Heading
              id={headlineId}
              slot="title"
              className={cx('m-0 font-display text-display-l font-extrabold text-balance')}
            >
              {stateInfo.headline}
            </Heading>

            {/* 3. Sub-headline. */}
            <p className={cx('m-0 text-subtitle font-semibold text-text-muted')}>
              {unlockStrings.subHeadline}
            </p>

            {/* 4. Feature carousel. */}
            <div
              className="paywall-carousel"
              data-testid="paywall-carousel"
              role="region"
              aria-label={unlockStrings.carouselLabel}
            >
              {carouselItems}
            </div>
            <div className="flex justify-center gap-space-1" data-testid="carousel-dots">
              {dots}
            </div>

            {/* 5. "Everything included" list. */}
            <div className="paywall-included-list" data-testid="paywall-included">
              {tickRows}
            </div>

            {/* 6. Price button. */}
            <div data-testid="paywall-price-section">
              {alreadyUnlocked ? (
                <p id={bodyId} className={cx('m-0 text-body text-text-muted')}>
                  {unlockStrings.successBody}
                </p>
              ) : (
                <>
                  <Button
                    data-testid="paywall-price-button"
                    variant="primary"
                    isLoading={isPurchasing(result)}
                    onPress={() => {
                      handlePurchase();
                    }}
                    aria-label={
                      alreadyUnlocked
                        ? unlockStrings.priceButton('')
                        : unlockStrings.priceButton(price ?? '£4.99')
                    }
                  >
                    {isPurchasing(result)
                      ? unlockStrings.purchasing
                      : unlockStrings.priceButton(price ?? '£4.99')}
                  </Button>
                  <p className={cx('m-0 mt-space-2 text-small text-text-muted')}>
                    {unlockStrings.priceNote}
                  </p>
                </>
              )}
            </div>

            {/* 7. Text buttons. */}
            <div className="flex flex-col gap-space-2" data-testid="paywall-actions">
              <Button
                variant="quiet"
                data-testid="paywall-restore-button"
                onPress={() => {
                  handleRestore();
                }}
              >
                {unlockStrings.restore}
              </Button>
              <Button
                variant="quiet"
                data-testid="paywall-not-now-button"
                onPress={() => {
                  handleClose();
                }}
              >
                {unlockStrings.notNow}
              </Button>
            </div>

            {/* 8. Terms link. */}
            <a
              href="/terms/"
              className={cx(
                'flex items-center gap-space-1 text-primary text-body font-body font-semibold select-none cursor-pointer hover:underline focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 focusring:outline-accent ol-press',
              )}
              data-testid="paywall-terms-link"
            >
              {unlockStrings.terms}
              <span aria-hidden>↗</span>
            </a>

            {/* Live region for state changes. */}
            <div aria-live="polite" className="sr-only" data-testid="paywall-live-region">
              {resultRegion}
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>
    </Presence>
  );
}

/* ------------------------------------------------------------------ */
/* Helpers.                                                           */
/* ------------------------------------------------------------------ */

function isPurchasing(result: PaywallResult | null): boolean {
  return result?.kind === 'pending' || false;
}

function computeStateInfo(
  result: PaywallResult | null,
  restoreResult: { kind: 'found' } | { kind: 'not-found' } | { kind: 'offline' } | null,
  alreadyUnlocked: boolean,
  price: string | null,
): { headline: string; body: string } {
  if (alreadyUnlocked) {
    return {
      headline: unlockStrings.alreadyUnlockedHeadline,
      body: unlockStrings.successBody,
    };
  }
  if (result?.kind === 'success') {
    return {
      headline: unlockStrings.successHeadline,
      body: unlockStrings.successBody,
    };
  }
  if (result?.kind === 'pending') {
    return {
      headline: unlockStrings.pendingHeadline,
      body: unlockStrings.pendingBody,
    };
  }
  if (result?.kind === 'failed') {
    return {
      headline: unlockStrings.failedHeadline,
      body: unlockStrings.failedBody,
    };
  }
  if (result?.kind === 'offline') {
    return {
      headline: unlockStrings.offlineHeadline,
      body: unlockStrings.offlineBody,
    };
  }
  if (restoreResult?.kind === 'found') {
    return {
      headline: unlockStrings.restoreFoundHeadline,
      body: unlockStrings.restoreFoundBody,
    };
  }
  if (restoreResult?.kind === 'not-found') {
    return {
      headline: unlockStrings.restoreNotFoundHeadline,
      body: unlockStrings.restoreNotFoundBody,
    };
  }
  return {
    headline: unlockStrings.headline,
    body: '',
  };
}

function renderResultRegion(
  result: PaywallResult | null,
  restoreResult: { kind: 'found' } | { kind: 'not-found' } | { kind: 'offline' } | null,
  alreadyUnlocked: boolean,
  price: string | null,
): string {
  if (alreadyUnlocked) return unlockStrings.successBody;
  if (result?.kind === 'success') return unlockStrings.successHeadline;
  if (result?.kind === 'pending') return unlockStrings.pendingBody;
  if (result?.kind === 'failed') return unlockStrings.failedBody;
  if (result?.kind === 'offline') return unlockStrings.offlineBody;
  if (restoreResult?.kind === 'found') return unlockStrings.restoreFoundBody;
  if (restoreResult?.kind === 'not-found') return unlockStrings.restoreNotFoundBody;
  return '';
}
