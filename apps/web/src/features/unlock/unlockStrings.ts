// Paywall strings (DESIGN.md section 11). Every user-facing string in this
// feature lives here, written in the DESIGN.md §9 voice: warm, brief, UK
// English, second person.
import { FREE_LIMITS } from '../../lib/entitlement/types';

/** The feature names that take "comes" (the rest are plural: "Stats come with…"). */
const SINGULAR_FEATURE_NAMES: ReadonlySet<string> = new Set(['Full history', 'GPX export']);

export const unlockStrings = {
  // Lock chip accessible name template.
  chipAriaName: (feature: string) => `${feature}, locked. Opens Offlead Unlock.`,

  // Sheet headline (always the same).
  headline: 'Unlock all of Offlead',

  // Above the headline when the sheet was opened from a lock: every lock message uses this pattern.
  comesWith: (feature: string) =>
    `${feature} ${SINGULAR_FEATURE_NAMES.has(feature) ? 'comes' : 'come'} with Offlead Unlock.`,

  // Sub-headline.
  subHeadline: 'One payment. Yours for good. No subscription.',

  // "Everything included" tick rows (6 items).
  tickRows: [
    'Off-lead spots: where dogs can likely run off-lead',
    'Loop options: well-lit, paved, hot day, fewer likely meeting points',
    'Share cards: all three layouts and your own photo',
    'Full history and Stats: every walk, by week, month and year',
    'Unlimited places and favourite loops',
    'GPX export and Loop links',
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
    'offlead-badges': 'Off-lead spots',
    'loop-options': 'Loop options',
    'share-layouts': 'Share cards',
    history: 'Full history',
    stats: 'Stats',
    places: 'Unlimited places',
    gpx: 'GPX export',
    'loop-link': 'Loop links',
  } as const,

  // --- Summary nudge (SPEC §J5 item 5) ---

  // The nudge body text.
  nudgeText: `Enjoying it? Full history keeps every walk, not just the last ${FREE_LIMITS.walks}.`,

  // The primary CTA button label.
  nudgeCta: "See what's included",

  // The quiet dismiss button accessible name.
  nudgeDismiss: 'Dismiss',
} as const;
