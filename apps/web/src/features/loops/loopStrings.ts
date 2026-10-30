// Copy for the route options screen, in the DESIGN.md §9 voice. The lines that
// §9 spells out live in strings.ts (`strings.loops`, `strings.errors`); this
// file adds what the screen needs around them.
import { strings } from '../../strings';

export const loopStrings = {
  title: 'Loops',
  mapLabel: 'Map of your loops',
  sheetLabel: 'Loop options',
  /** Names the sheet's body when it scrolls (at large text), so a keyboard can reach it. */
  bodyLabel: 'Loop options, scrollable',
  /** What the map shows, for screen readers (T26, M10). */
  mapDescription: (distance: string, greenPercent: number) =>
    `Route of ${distance}, ${greenPercent}% green.`,
  /** The map's chunk failed to load but the loops did: said in the sheet, where it can be seen (S3). */
  mapFailed: "The map didn't load.",
  handleLabel: 'Resize loop options',
  carouselLabel: 'Loop options',

  shuffle: strings.loops.shuffle,
  retry: strings.loops.retry,
  /** The Worker said when to try again; the button counts down. */
  retryIn: (seconds: number) => `Try again in ${seconds} s`,
  start: strings.home.start,
  changeTime: 'Change time',

  slide: (position: number, count: number, name: string) => `Loop ${position} of ${count}: ${name}`,
  showLoop: (position: number, count: number) => `Show loop ${position} of ${count}`,
  dotsLabel: 'Choose a loop',

  distanceLabel: 'Distance',
  timeLabel: 'Walk time',
  minutes: (m: number) => `${m} min`,
  green: (percent: number) => `${percent}% green`,
  offLead: {
    likely: strings.loops.offLeadBadge,
    unlikely: strings.loops.offLeadUnlikely,
    unknown: strings.loops.offLeadUnknown,
  },
  /** A verdict from walkers' reports rather than our estimate. */
  fromReports: (verdict: string) => `${verdict}, from walkers’ reports`,
  offLeadWhy: strings.loops.offLeadTooltip,
  pins: (n: number) => `${n} dog ${n === 1 ? 'spot' : 'spots'}`,
  /**
   * On the card when the loop's nearest point is more than 150 m from the walker (decision 67:
   * loops are planned round their grid square). DESIGN.md §9.
   */
  startsAway: (distance: string) => `Starts ${distance} away`,
  /** A loop with no dog pins on it: not mapped here (or none along the way). */
  noPins: strings.loops.noDogData,
  /** The line under "ready": named places the shown loop passes (owner sign-off, DESIGN.md §9). */
  alsoPasses: (names: string[]) => `Passes ${list(names)}.`,
  /**
   * Under "Passes …" (T38; DESIGN.md §9): what OSM's dog tags say about part of the loop. Always
   * "mapped rule", never the legal position: coverage is patchy and signs on the day win.
   */
  ruleNote: {
    lead: 'Mapped rule: dogs on lead on part of this loop. Check the signs.',
    conditions: 'Mapped rule: conditions for dogs on part of this loop. Check the signs.',
  },
  detailsTitle: 'About this loop',
  /** The map's re-centre button, once the loop has been panned out of view. */
  recentre: 'Re-centre on this loop',
} as const;

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
