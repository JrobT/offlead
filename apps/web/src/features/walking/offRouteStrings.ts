// Copy for the off-route nudge and "Find a way home", in the DESIGN.md §9
// voice. The two lines §9 spells out live in strings.ts (`strings.walking`);
// DESIGN.md §9 lists the rest.
import { formatDistance as formatDistanceIn, METRES_PER_MILE, type Units } from '@offlead/core';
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
  /** The way is worked out on the phone (decision 67): round the loop, not a new route. */
  offerBody: 'It follows your loop back to the start. We keep recording.',
  offerAction: strings.walking.wayHome,
  notNow: 'Not now',

  activeTitle: 'Heading home',
  activeBody: (distance: string, time: string) =>
    `${distance} to the start, about ${time}. We’re still recording.`,
  /** When part of the way is a straight line across ground we know nothing about. */
  activeStraight: (distance: string) =>
    `About ${distance} of it is a straight line, so pick a safe way across.`,
  activeAction: 'Back to the loop',

  /**
   * A free walk has no loop to stray from, so the way home is a quiet button on the walking
   * panel, shown once the walker is 100 m from where they began. Auto signed off (D67 walking).
   */
  freeAction: 'Way home',
  /** The same button while the way home is on the map. */
  freeHide: 'Hide the way home',
  /** The card's first line on a free walk: the way is their own track, reversed. */
  activeTrack: 'It goes back the way you came.',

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

/**
 * "90 m" under a kilometre (to the nearest 10 m), else "1.2 km"; in miles, "0.8 mi". The nudge
 * starts at 40 m, which is 0.02 mi, so under a tenth of a mile it shows two decimals ("0.03 mi")
 * rather than "0.0 mi". Never shorter than 10 m.
 */
export function formatDistance(meters: number, units: Units = 'km'): string {
  if (units === 'mi') {
    const m = Math.max(10, meters);
    return m < METRES_PER_MILE / 10
      ? `${(m / METRES_PER_MILE).toFixed(2)} mi`
      : formatDistanceIn(m, 'mi');
  }
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/** "17 min" (at least 1), for the time a way home takes. */
export function formatMinutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}
