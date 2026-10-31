/**
 * PaywallSheet: the Offlead Unlock bottom sheet (DESIGN.md section 11).
 *
 * Uses the existing Sheet component. Teemo sits at the top, headline,
 * sub-headline, feature carousel with CSS scroll-snap and dots,
 * "Everything included" list with 6 tick rows, pinned price button,
 * "Restore purchase" and "Not now" text buttons, and a Terms link.
 *
 * Handles every state from the copy table with an aria-live region.
 * On success shows the success moment (Teemo celebrate, 1.2 s) then closes
 * via closePaywall(); cancelled shows nothing.
 */

import {
  Check,
  DownloadSimple,
  Drop,
  PawPrint,
  ShareFat,
  Trash,
} from '@phosphor-icons/react/dist/csr';
import { useCallback, useEffect, useRef, useState, type ComponentType, type SVGProps } from 'react';
import { useReducedMotion } from 'motion/react';
import { useEntitlement } from '../../lib/entitlement/useEntitlement';
import {
  type EntitlementStatus,
  type LockedFeature,
  type PurchaseResult,
  type RestoreResult,
} from '../../lib/entitlement/types';
import { closePaywall } from './paywallStore';
import { usePaywall } from './paywallStore';
import { Sheet } from '../../ui/Sheet';
import { cx } from '../../ui/cx';
import { Teemo } from '../../ui/teemo/Teemo';
import { unlockStrings } from './unlockStrings';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PaywallState =
  | { kind: 'priceLoading' }
  | { kind: 'purchasing' }
  | { kind: 'success' }
  | { kind: 'pending' }
  | { kind: 'cancelled' }
  | { kind: 'failed' }
  | { kind: 'offline' }
  | { kind: 'restoreFound' }
  | { kind: 'restoreNotFound' }
  | { kind: 'alreadyUnlocked' };

// ---------------------------------------------------------------------------
// Feature carousel sample data (static, no network).
// ---------------------------------------------------------------------------

interface CarouselFeature {
  /** Matches a LOCKED_FEATURES entry. */
  feature: LockedFeature;
  /** Label for the carousel dot (accessibility). */
  label: string;
  /** A small hand-built preview using tokens and static data. */
  preview: ComponentType;
}

/** A mini "off-lead badge" preview. */
function BadgePreview() {
  return (
    <div className="flex flex-col items-center gap-space-2 py-space-4">
      <div
        className={cx(
          'flex items-center gap-space-1 rounded-pill px-space-2',
          'bg-surface text-text',
        )}
      >
        <span className="font-caption font-semibold text-body">Off-lead likely</span>
        <span
          className={cx(
            'rounded-pill bg-primary-soft px-space-1 font-caption font-semibold text-body',
          )}
        >
          Estimate
        </span>
      </div>
      <div className="flex gap-space-2">
        {['Drop', 'Trash', 'PawPrint'].map((icon) => (
          <MiniPin key={icon} name={icon} />
        ))}
      </div>
    </div>
  );
}

/** A mini dog-spot pin (16px). */
function MiniPin({ name }: { name: string }) {
  const Icon = getMiniPinIcon(name);
  if (!Icon) return null;
  return (
    <span className="flex size-space-3 items-center justify-center rounded-full bg-surface text-text">
      <Icon size="16" />
    </span>
  );
}

function getMiniPinIcon(name: string): ComponentType<SVGProps<SVGSVGElement>> | null {
  switch (name) {
    case 'Drop':
      return Drop;
    case 'Trash':
      return Trash;
    case 'PawPrint':
      return PawPrint;
    default:
      return null;
  }
}

/** A mini history preview (500 walks). */
function HistoryPreview() {
  return (
    <div className="flex flex-col gap-space-2 py-space-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className={cx(
            'flex items-center justify-between rounded-md px-space-3 py-space-2',
            'bg-surface',
          )}
        >
          <span className="font-body font-semibold text-body">
            {['Clapham Common', 'Battersea Park', 'Richmond Loop', 'Hampstead Heath'][i]}
          </span>
          <span className="font-body text-body text-text-muted">{[41, 28, 55, 33][i]} min</span>
        </div>
      ))}
    </div>
  );
}

/** A mini stats preview. */
function StatsPreview() {
  return (
    <div className="flex flex-col items-center gap-space-3 py-space-4">
      <div className="flex gap-space-4">
        <div className="flex flex-col items-center">
          <span className="font-display text-display-l">142</span>
          <span className="font-small text-body text-text-muted">Walks</span>
        </div>
        <div className="flex flex-col items-center">
          <span className="font-display text-display-l">386</span>
          <span className="font-small text-body text-text-muted">Parks</span>
        </div>
      </div>
    </div>
  );
}

/** A mini share-card preview (layout 2/3). */
function ShareCardPreview() {
  return (
    <div className="flex flex-col items-center gap-space-3 py-space-4">
      <div
        className={cx(
          'flex h-32 w-16 items-center justify-center rounded-lg',
          'bg-primary text-on-primary',
        )}
      >
        <span className="font-display text-display-xl">2.9 km</span>
      </div>
      <div className="flex gap-space-2">
        <HeartIcon filled />
        <CameraIcon />
      </div>
    </div>
  );
}

function HeartIcon({ filled }: { filled?: boolean }) {
  const Heart = filled ? Check : DownloadSimple;
  return (
    <span className="flex size-space-3 items-center justify-center rounded-full bg-primary-soft text-primary">
      <Heart size="16" weight={filled ? 'fill' : 'regular'} />
    </span>
  );
}

function CameraIcon() {
  return (
    <span className="flex size-space-3 items-center justify-center rounded-full bg-primary-soft text-primary">
      <ShareFat size="16" />
    </span>
  );
}

/** All carousel features, in order. */
const carouselFeatures: CarouselFeature[] = [
  { feature: 'offlead-badges', label: 'Off-lead badges', preview: BadgePreview },
  { feature: 'history', label: 'History', preview: HistoryPreview },
  { feature: 'stats', label: 'Stats', preview: StatsPreview },
  { feature: 'share-layouts', label: 'Share cards', preview: ShareCardPreview },
];

// ---------------------------------------------------------------------------
// PaywallSheet component
// ---------------------------------------------------------------------------

export interface PaywallSheetProps {
  /** Called when the sheet is fully closed (success, cancel, failure). */
  onClosed?: () => void;
  /** The feature that opened the paywall. */
  feature: LockedFeature | null;
  /** Optional: override the price string (for testing). */
  testPrice?: string | null;
}

/**
 * The Offlead Unlock paywall sheet (DESIGN.md section 11).
 *
 * Mount once at the app root. It reads `usePaywall()` to know when to show,
 * and `useEntitlement()` for the current entitlement state.
 */
export function PaywallSheet({ onClosed, feature, testPrice }: PaywallSheetProps) {
  const paywall = usePaywall();
  const entitlement = useEntitlement();
  const reduced = useReducedMotion();

  // Derive the paywall state from entitlement + the store.
  const paywallState = derivePaywallState(paywall, entitlement);
  const [activeIndex, setActiveIndex] = useState(0);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const dotsRef = useRef<HTMLDivElement | null>(null);

  // Live region text for screen readers.
  const [liveText, setLiveText] = useState<string | null>(null);

  // Whether we are in the "success moment" (Teemo celebrate, then close).
  const [showSuccessMoment, setShowSuccessMoment] = useState(false);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Whether the purchase is in the "pending" state (Google confirmed but not acknowledged).
  const [isPending, setIsPending] = useState(false);

  // Success moment: Teemo celebrate, then close after 1.2 s.
  function handleSuccess() {
    setShowSuccessMoment(true);
    setLiveText(unlockStrings.successHeadline);
    // After 1.2 s, close the paywall.
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = setTimeout(() => {
      closePaywall();
      onClosed?.();
    }, 1200);
  }

  function handlePurchaseResult(result: PurchaseResult) {
    switch (result.kind) {
      case 'success':
        handleSuccess();
        break;
      case 'pending':
        setIsPending(true);
        setLiveText(unlockStrings.pendingBody);
        break;
      case 'cancelled':
        // Silent: no state change.
        break;
      case 'failed':
        setLiveText(unlockStrings.failedBody);
        break;
      case 'offline':
        setLiveText(unlockStrings.offlineBody);
        break;
    }
  }

  // Reset carousel when a new feature opens.
  useEffect(() => {
    if (paywall.open && feature) {
      const idx = carouselFeatures.findIndex((f) => f.feature === feature);
      setActiveIndex(idx >= 0 ? idx : 0);
      setShowSuccessMoment(false);
      setIsPending(false);
      setLiveText(null);
    }
  }, [paywall.open, paywall.feature]);

  // Handle entitlement changes that trigger state transitions.
  useEffect(() => {
    if (!paywall.open) return;

    const { status, unlocked, price, purchase } = entitlement;

    // If entitlement says unlocked, show success.
    if (status === 'unlocked' && unlocked && paywallState.kind !== 'alreadyUnlocked') {
      handleSuccess();
      return;
    }

    // If a purchase result is available, handle it.
    if (purchase) {
      handlePurchaseResult(purchase);
    }
  }, [entitlement, paywall.open]);

  // Cleanup timers on unmount.
  useEffect(() => {
    return () => {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, []);

  // If the paywall is not open, render nothing.
  if (!paywall.open) return null;

  const price = testPrice ?? entitlement.price ?? null;
  const isLocked = entitlement.status !== 'unlocked';

  // Determine which state's copy to show.
  const stateCopy = getStateCopy(paywallState, {
    price,
    isPending,
    isLocked,
  });

  return (
    <div className="relative">
      {/* Live region for state changes. */}
      <div
        role="status"
        aria-live="polite"
        className="absolute -ml-px -mt-px h-0 w-0 overflow-hidden whitespace-nowrap p-0"
      >
        {liveText ?? ''}
      </div>

      <Sheet
        label={unlockStrings.sheetLabel}
        handleLabel="Resize paywall"
        snap="half"
        onSnapChange={() => {}}
        header={
          <PaywallHeader
            state={paywallState}
            reduced={reduced}
            showSuccessMoment={showSuccessMoment}
          />
        }
        footer={
          <PaywallFooter
            state={paywallState}
            price={price}
            isLocked={isLocked}
            reduced={reduced}
            onRestore={() => {}}
            onNotNow={() => {}}
            onBuy={() => {}}
            onTerms={() => {}}
          />
        }
      >
        <div className="flex flex-col px-space-4 pb-space-6">
          {/* Sub-headline. */}
          <p className="pb-space-4 font-body text-body font-semibold text-text-muted">
            {unlockStrings.subHeadline}
          </p>

          {/* Feature carousel. */}
          <FeatureCarousel
            features={carouselFeatures}
            activeIndex={activeIndex}
            onIndexChange={setActiveIndex}
            reduced={reduced}
            ref={carouselRef}
            dotsRef={dotsRef}
          />

          {/* "Everything included" tick rows. */}
          <TickRows reduced={reduced} />

          {/* Terms link row. */}
          <div className="flex justify-center pt-space-3">
            <TermsLink />
          </div>
        </div>
      </Sheet>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Header: Teemo sits, headline, sub-line
// ---------------------------------------------------------------------------

interface PaywallHeaderProps {
  state: PaywallState;
  reduced: boolean;
  showSuccessMoment: boolean;
}

function PaywallHeader({ state, reduced, showSuccessMoment }: PaywallHeaderProps) {
  return (
    <div className="flex flex-col items-center gap-space-3 pt-space-4">
      {/* Teemo sits (or celebrates on success). */}
      <div className="flex justify-center">
        {showSuccessMoment ? (
          <Teemo pose="celebrate" size={72} label="Teemo celebrates" />
        ) : (
          <div className="flex justify-center">
            <Teemo pose="rest" size={120} />
            {/* Small mint disc under Teemo */}
            <div
              className="absolute -bottom-2 flex h-16 w-16 items-center justify-center rounded-full"
              style={{ backgroundColor: 'var(--ol-teemo-tag)', opacity: 0.2 }}
            />
          </div>
        )}
      </div>

      {/* Headline. */}
      <h2
        className={cx(
          'text-center font-display text-display-l font-black text-text',
          'text-balance',
        )}
      >
        {state.headline}
      </h2>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feature carousel: CSS scroll-snap, dots, opens on tapped feature.
// ---------------------------------------------------------------------------

interface FeatureCarouselProps {
  features: CarouselFeature[];
  activeIndex: number;
  onIndexChange: (index: number) => void;
  reduced: boolean;
  ref: React.RefObject<HTMLDivElement | null>;
  dotsRef: React.RefObject<HTMLDivElement | null>;
}

function FeatureCarousel({
  features,
  activeIndex,
  onIndexChange,
  reduced,
  ref,
  dotsRef,
}: FeatureCarouselProps) {
  // Track scroll position to update active dot.
  const handleScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const scrollLeft = el.scrollLeft;
    const width = el.clientWidth;
    const index = Math.round(scrollLeft / width);
    const clamped = Math.min(features.length - 1, Math.max(0, index));
    if (clamped !== activeIndex) {
      onIndexChange(clamped);
    }
  }, [ref, activeIndex, onIndexChange, features.length]);

  return (
    <div className="flex flex-col">
      <h3 className="sr-only">{unlockStrings.carouselLabel}</h3>
      <div
        ref={ref}
        onScroll={handleScroll}
        className={cx(
          'flex snap-x snap-mandatory overflow-x-auto',
          '-ml-space-4 pl-space-4',
          reduced && 'snap-none',
        )}
        style={{ scrollSnapType: reduced ? 'none' : 'x mandatory' }}
      >
        {features.map((f, i) => (
          <div
            key={f.feature}
            className={cx('snap-center shrink-0', reduced ? '' : 'transition-opacity duration-200')}
            style={{ width: '100%', minWidth: '100%' }}
          >
            <div
              className={cx(
                'flex flex-col items-center rounded-lg bg-surface p-space-4',
                reduced ? '' : 'ol-pop',
              )}
              data-on={i === activeIndex ? 'true' : undefined}
            >
              <f.preview />
            </div>
          </div>
        ))}
      </div>

      {/* Dots. */}
      <div
        ref={dotsRef}
        className="flex justify-center gap-space-2 pt-space-3"
        role="group"
        aria-label={unlockStrings.carouselLabel}
      >
        {features.map((f, i) => (
          <button
            key={f.feature}
            type="button"
            aria-label={unlockStrings.carouselDotsLabel(f.label)}
            aria-current={i === activeIndex ? 'true' : undefined}
            onClick={() => {
              const el = ref.current;
              if (!el) return;
              const width = el.clientWidth;
              el.scrollTo({ left: i * width, behavior: reduced ? 'auto' : 'smooth' });
              onIndexChange(i);
            }}
            className={cx(
              'h-2 rounded-full bg-border-strong',
              i === activeIndex && 'w-6 bg-primary',
              'transition-[width] duration-200',
              reduced && 'transition-none',
            )}
            style={{
              width: i === activeIndex ? '1.5rem' : '0.5rem',
              transition: reduced ? 'none' : 'width 200ms ease-out',
            }}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// "Everything included" tick rows (6 items, spring-pop staggered).
// ---------------------------------------------------------------------------

function TickRows({ reduced }: { reduced: boolean }) {
  const rows = unlockStrings.tickRows;

  return (
    <ul className="flex flex-col gap-space-2 pt-space-4" aria-label="Everything included">
      {rows.map((text, i) => (
        <li
          key={i}
          className={cx('flex items-center gap-space-2', reduced ? '' : 'ol-pop')}
          data-on="true"
          style={{
            animationDelay: reduced ? '0ms' : `${i * 40}ms`,
          }}
        >
          <span
            aria-hidden="true"
            className={cx(
              'flex size-5 items-center justify-center rounded-full bg-primary',
              reduced ? '' : 'ol-pop',
            )}
            data-on="true"
          >
            <Check size="12" weight="bold" />
          </span>
          <span className="font-body text-body text-text">{text}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Footer: price button, text buttons, terms link.
// ---------------------------------------------------------------------------

interface PaywallFooterProps {
  state: PaywallState;
  price: string | null;
  isLocked: boolean;
  reduced: boolean;
  onRestore: () => void;
  onNotNow: () => void;
  onBuy: () => void;
  onTerms: () => void;
}

function PaywallFooter({
  state,
  price,
  isLocked,
  reduced,
  onRestore,
  onNotNow,
  onBuy,
  onTerms,
}: PaywallFooterProps) {
  return (
    <div className="flex flex-col items-center gap-space-3 pt-space-4">
      {/* Price button. */}
      {isLocked ? (
        <PriceButton price={price} state={state} reduced={reduced} onBuy={onBuy} />
      ) : (
        <p className="font-body text-body text-text-muted">{unlockStrings.successBody}</p>
      )}

      {/* Text buttons. */}
      <div className="flex w-full flex-col items-center gap-space-3">
        <button
          type="button"
          onClick={onRestore}
          className={cx(
            'w-full rounded-md bg-transparent px-space-4 py-space-2',
            'font-body font-semibold text-body text-primary',
            'hov:underline hov:underline-offset-4 ol-press',
            'outline-none focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 focusring:outline-accent',
          )}
        >
          {unlockStrings.restore}
        </button>
        <button
          type="button"
          onClick={onNotNow}
          className={cx(
            'w-full rounded-md bg-transparent px-space-4 py-space-2',
            'font-body font-semibold text-body text-primary',
            'hov:underline hov:underline-offset-4 ol-press',
            'outline-none focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 focusring:outline-accent',
          )}
        >
          {unlockStrings.notNow}
        </button>
      </div>

      {/* Terms link. */}
      <TermsLink />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Price button with light sweep animation.
// ---------------------------------------------------------------------------

interface PriceButtonProps {
  price: string | null;
  state: PaywallState;
  reduced: boolean;
  onBuy: () => void;
}

function PriceButton({ price, state, reduced, onBuy }: PriceButtonProps) {
  const sweepRef = useRef<HTMLDivElement | null>(null);
  const openedRef = useRef(false);

  // Trigger one 600ms light sweep per sheet open.
  useEffect(() => {
    if (!reduced && !openedRef.current && sweepRef.current) {
      openedRef.current = true;
      const el = sweepRef.current;
      el.style.backgroundPositionX = '-120%';
      // Force reflow to restart animation.
      void el.offsetWidth;
      el.style.backgroundPositionX = '220%';
    }
  }, [reduced]);

  const label = getPriceLabel(state, price);

  return (
    <div className="flex w-full flex-col items-center">
      <button
        type="button"
        onClick={onBuy}
        aria-label={getPriceAriaLabel(state, price)}
        className={cx(
          'relative flex w-full items-center justify-center overflow-hidden',
          'min-h-control rounded-md bg-primary px-space-4 font-body font-semibold text-body text-on-primary',
          'shadow-lip-lg hov:bg-primary-hover',
          'data-[disabled]:bg-surface data-[disabled]:text-text-disabled data-[disabled]:shadow-none',
          'ol-press-lip',
          'outline-none focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 focusring:outline-accent',
        )}
        data-pending={state.kind === 'purchasing' || state.kind === 'pending' ? 'true' : undefined}
        disabled={state.kind === 'purchasing' || state.kind === 'pending'}
      >
        {/* Light sweep overlay (disabled under reduced motion). */}
        <div
          ref={sweepRef}
          className={cx(
            'absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent',
            'pointer-events-none',
          )}
          style={{
            backgroundSize: '200% 100%',
            backgroundPositionX: '220%',
            transition: reduced ? 'none' : 'background-position-x 600ms ease-out',
          }}
        />
        <span
          className={state.kind === 'purchasing' || state.kind === 'pending' ? 'opacity-0' : ''}
        >
          {label}
        </span>
        {state.kind === 'purchasing' || state.kind === 'pending' ? <Dots /> : null}
      </button>
      <p className="pt-space-2 font-small text-body text-text-muted">{unlockStrings.priceNote}</p>
    </div>
  );
}

/** Three bouncing dots (or static "…" under reduced motion). */
function Dots() {
  return (
    <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
      <span className="hidden motion-reduce:inline">…</span>
      <span className="flex gap-space-1 motion-reduce:hidden">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-space-2 rounded-pill bg-current"
            style={{
              animation: `ol-bounce 0.9s var(--ol-ease-in-out) infinite`,
              animationDelay: `${i * 120}ms`,
            }}
          />
        ))}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Terms link.
// ---------------------------------------------------------------------------

function TermsLink() {
  return (
    <a
      href="/terms/"
      className={cx(
        'inline-flex items-center gap-1',
        'font-body font-semibold text-body text-primary',
        'hov:underline hov:underline-offset-4 ol-press',
        'outline-none focusring:outline-solid focusring:outline-2 focusring:outline-offset-2 focusring:outline-accent',
      )}
    >
      <span>{unlockStrings.terms}</span>
      {/* External link arrow. */}
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="inline-block"
      >
        <path
          d="M9 3H3.5C2.67 3 2 3.67 2 4.5V9.5C2 10.33 2.67 11 3.5 11H8.5C9.33 11 10 10.33 10 9.5V4.5C10 3.67 9.33 3 8.5 3"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M7 1H9.5V3.5"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M7 1L10 4"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </a>
  );
}

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

function getPriceLabel(state: PaywallState, price: string | null): string {
  switch (state.kind) {
    case 'purchasing':
    case 'pending':
      return unlockStrings.purchasing;
    case 'failed':
    case 'offline':
      return unlockStrings.priceLoading;
    default:
      return price ?? unlockStrings.priceLoading;
  }
}

function getPriceAriaLabel(state: PaywallState, price: string | null): string {
  const label = getPriceLabel(state, price);
  // The price is embedded in the label; use it as the accessible name.
  return label;
}

interface StateCopyData {
  price: string | null;
  isPending: boolean;
  isLocked: boolean;
}

function getStateCopy(
  paywallState: PaywallState,
  { price, isPending, isLocked }: StateCopyData,
): { headline: string; body?: string } {
  switch (paywallState.kind) {
    case 'priceLoading':
      return { headline: unlockStrings.headline };
    case 'purchasing':
      return { headline: unlockStrings.headline };
    case 'success':
      return { headline: unlockStrings.successHeadline, body: unlockStrings.successBody };
    case 'pending':
      return { headline: unlockStrings.pendingHeadline, body: unlockStrings.pendingBody };
    case 'cancelled':
      return { headline: unlockStrings.headline };
    case 'failed':
      return { headline: unlockStrings.failedHeadline, body: unlockStrings.failedBody };
    case 'offline':
      return { headline: unlockStrings.offlineHeadline, body: unlockStrings.offlineBody };
    case 'restoreFound':
      return { headline: unlockStrings.restoreFoundHeadline, body: unlockStrings.restoreFoundBody };
    case 'restoreNotFound':
      return {
        headline: unlockStrings.restoreNotFoundHeadline,
        body: unlockStrings.restoreNotFoundBody,
      };
    case 'alreadyUnlocked':
      return { headline: unlockStrings.alreadyUnlockedHeadline };
  }
}

function derivePaywallState(
  paywall: { open: boolean; feature: LockedFeature | null },
  entitlement: {
    status: EntitlementStatus;
    unlocked: boolean;
    price: string | null;
    purchase: PurchaseResult | null;
    restore: RestoreResult | null;
  },
): PaywallState {
  const { status, unlocked, purchase, restore } = entitlement;

  // Already unlocked (or restored).
  if (status === 'unlocked' && unlocked) {
    return { kind: 'alreadyUnlocked' };
  }

  // If there's a purchase result, derive from that.
  if (purchase) {
    switch (purchase.kind) {
      case 'success':
        return { kind: 'success' };
      case 'pending':
        return { kind: 'pending' };
      case 'cancelled':
        return { kind: 'cancelled' };
      case 'failed':
        return { kind: 'failed' };
      case 'offline':
        return { kind: 'offline' };
    }
  }

  // If there's a restore result, derive from that.
  if (restore) {
    switch (restore.kind) {
      case 'found':
        return { kind: 'restoreFound' };
      case 'not-found':
        return { kind: 'restoreNotFound' };
      case 'offline':
        return { kind: 'offline' };
    }
  }

  // Still loading the price.
  if (status === 'unknown') {
    return { kind: 'priceLoading' };
  }

  // Free user with no purchase yet.
  return { kind: 'priceLoading' };
}
