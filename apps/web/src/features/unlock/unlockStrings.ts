// Paywall strings (DESIGN.md section 11). Every user-facing string in this
// feature lives here, written in the DESIGN.md §9 voice: warm, brief, UK
// English, second person.
import { FREE_LIMITS } from '../../lib/entitlement/types';

export const unlockStrings = {
  // Lock chip accessible name template.
  chipAriaName: (feature: string) => `${feature}, locked. Opens Offlead Unlock.`,

  // Sheet headline (always the same).
  headline: 'Unlock all of Offlead',

  // Sub-headline.
  subHeadline: 'One payment. Yours for good. No subscription.',

  // "Everything included" tick rows (6 items).
  tickRows: [
    'Off-lead likely badges and dog-spot pins',
    'Loop options (well-lit, paved, hot day, fewer likely meeting points)',
    'Share-card layouts 2 and 3, plus the photo on the card',
    'Full history and the stats screen',
    'All saved places and unlimited favourites',
    'GPX export (one walk and all walks), send-a-loop links',
  ] as const,

  // Price button label template (price from the hook).
  priceButton: (price: string) => `Unlock for ${price}`,

  // Below the price button.
  priceNote: 'One-off payment. No account.',

  // Restore purchase text button.
  restore: 'Restore purchase',

  // Not now text button.
  notNow: 'Not now',

  // The same button once the purchase or restore has gone through (the sheet no longer closes itself).
  done: 'Done',

  // Terms link label.
  terms: 'Terms',

  // --- States ---

  // Price loading: placeholder button (same as default, price updates when real price arrives).
  priceLoading: 'Unlock for £4.99',

  // Purchasing: button text while Google Play billing dialog is open.
  purchasing: 'Waiting for Google Play…',

  // Success: headline.
  successHeadline: 'Unlocked. Thank you, Teemo says woof.',

  // Success: secondary text.
  successBody: "You're all set.",

  // Pending: headline.
  pendingHeadline: 'Your payment is pending',

  // Pending: body text.
  pendingBody: "We'll unlock Offlead as soon as Google confirms it.",

  // Pending: close button.
  pendingClose: 'Close',

  // Failed: headline.
  failedHeadline: "That didn't go through",

  // Failed: secondary text.
  failedBody: "You haven't been charged. Try again",

  // Offline: headline.
  offlineHeadline: "Offlead can't reach Google Play",

  // Offline: secondary text.
  offlineBody: "Try again when you're connected",

  // Restore found: headline.
  restoreFoundHeadline: 'Welcome back',

  // Restore found: body text.
  restoreFoundBody: 'Offlead is unlocked.',

  // Restore not found: headline.
  restoreNotFoundHeadline: "We couldn't find a purchase",

  // Restore not found: body text.
  restoreNotFoundBody: 'on this Google account. Try again',

  // Already unlocked: headline.
  alreadyUnlockedHeadline: 'Unlocked. Thank you',

  // Feature carousel labels (for accessibility).
  carouselLabel: 'Features',
  carouselDotsLabel: (feature: string) => feature,

  // Paywall sheet accessible name.
  sheetLabel: 'Offlead Unlock',

  // Feature names for the carousel (matching LOCKED_FEATURES).
  featureNames: {
    'offlead-badges': 'Off-lead badges',
    'loop-options': 'Loop options',
    'share-layouts': 'Share cards',
    history: 'History',
    stats: 'Stats',
    places: 'Saved places',
    gpx: 'GPX export',
    'loop-link': 'Loop links',
  } as const,

  // --- Summary nudge (SPEC §J5 item 5) ---

  // The nudge body text.
  nudgeText: `Enjoying it? Unlock shows every walk, not just the last ${FREE_LIMITS.walks}.`,

  // The primary CTA button label.
  nudgeCta: "See what's included",

  // The quiet dismiss button accessible name.
  nudgeDismiss: 'Dismiss',
} as const;
