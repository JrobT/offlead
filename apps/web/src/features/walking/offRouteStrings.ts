// Copy for the off-route nudge and "Find a way home", in the DESIGN.md §9
// voice. The two lines §9 spells out live in strings.ts (`strings.walking`);
// DESIGN.md §9 lists the rest.
import { strings } from '../../strings';

export const offRouteStrings = {
  /** Visible title of the nudge. */
  title: strings.walking.offRoute,
  /** Spoken once when an off-route episode starts (a polite live region). */
  announce: 'You are off the route. The arrow points back.',
  /** The arrow's label for screen readers: the compass direction, in words. */
  arrowLabel: (compass: string) => `Back this way: ${compass}`,
  /** Distance to the route, rounded by `formatDistance`. */
  away: (distance: string) => `The route is about ${distance} away.`,

  /**
   * Spoken when "Find a way home from here" appears (a polite live region), since the offer
   * replaces the nudge's text and was otherwise silent. New copy (T26, S6): founder sign-off.
   */
  announceOffer: 'You can find a way home from here.',

  offerTitle: strings.walking.wayHome,
  offerBody: 'We keep recording while we look.',
  offerAction: strings.walking.wayHome,
  notNow: 'Not now',

  loading: 'Finding a way home…',

  activeTitle: 'Heading home',
  activeBody: (distance: string) => `${distance} to the start. We’re still recording.`,
  activeAction: 'Back to the loop',

  error: 'Couldn’t find a way home just now. Check your signal and try again.',
  retry: 'Try again',

  /** `region` label for the whole nudge. */
  regionLabel: 'Off route',
} as const;

const COMPASS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
];

/** 0 = north, clockwise, in plain words. */
export function compassWord(bearingDeg: number): string {
  const i = Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8;
  return COMPASS[i] as string;
}

/** "90 m" under a kilometre (to the nearest 10 m), else "1.2 km". */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}
