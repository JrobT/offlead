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
  badgesLocked: strings.loops.badgesLocked,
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

  /**
   * Loop options (T39). Worded for what the data can say: lighting and surfaces are only as
   * good as the map ("paved where possible", never "mud-free"), and nobody counts dogs
   * ("fewer likely meeting points", never "quiet").
   */
  modes: {
    label: 'Choose loop options',
    lit: 'Well-lit',
    paved: 'Paved where possible',
    hot: 'Hot day',
    quiet: 'Fewer likely meeting points',
  },
  /** The map button that opens the options (its accessible name), with how many are on. */
  modesToggle: (on: number) => (on === 0 ? 'Loop options' : `Loop options, ${on} on`),
  /** The first line of the options panel. */
  modesIntro: 'Choose any. Loops are found again with them.',
  /** What each option does, in the full sheet when it is on. */
  modesHelp: {
    lit: 'Well-lit favours streets and paths mapped as lit. Many lit ways aren’t mapped, so a dark stretch is still possible.',
    paved: 'Paved where possible: some stretches may still be grass, mud or gravel.',
    hot: 'Hot day: more shade and green, and mapped drinking water about every 1.5 km where there is some.',
    quiet:
      'Fewer likely meeting points: paths and quiet streets, away from dog parks, playgrounds and schools.',
  },
  /** On the card when the loop came from the backup router, which can't use the options. */
  modesIgnored: 'Your loop options couldn’t be used for this loop.',
  /** Advice only: the map shows farmland and pasture, not where the animals are. */
  livestock:
    'Crosses farmland or pasture. Livestock may be about: keep your dog on a lead near animals.',
  /**
   * On the card when the loop crosses England's open access land (T41; DESIGN.md §9; wording from
   * docs/audits/open-access-land.md). Guidance, never "required by law on your route": a public
   * right of way across the land is exempt and the app cannot tell, and the layer leaves out
   * land opened another way, so no line never means "no lead rule". It also says what the
   * livestock line says, so a loop with both gets this one only.
   *
   * The sheet's height is fragile (a card of about 60% of the screen leaves the map its room, one
   * over 88% squeezes the loop into a strip), so the card carries the title and `short`, as long as
   * the livestock line it replaces, and the full banner (`body` and the link) is in "About this
   * loop", which the full sheet has room for.
   */
  accessLand: {
    /** The card's line after the title: the gist, whichever the season. */
    short: 'Part of this loop crosses open access land. Check signs on the day.',
    /** 1 March to 31 July. */
    lead: {
      title: 'Dogs on a lead here',
      body: 'Part of this loop crosses open access land. Until 31 July, keep your dog on a lead of 2 metres or less, and near livestock at any time of year. Check signs on the day.',
    },
    /** 1 August to the end of February. */
    livestock: {
      title: 'Lead near livestock',
      body: 'Part of this loop crosses open access land. Keep your dog on a lead of 2 metres or less near livestock. From 1 March to 31 July it is needed everywhere on this land. Check signs on the day.',
    },
    link: 'Rules for dogs on open access land',
    href: 'https://www.gov.uk/right-of-way-open-access-land/use-your-right-to-roam',
  },
  /** On the map's own credit line, beside the basemap's, for the open access land data. */
  accessLandCredit: '© Natural England',
  /** Hot day: the longest stretch between mapped drinking water on the loop. */
  waterEvery: (distance: string) => `Mapped drinking water about every ${distance}.`,
  waterSparse: (distance: string) => `Up to ${distance} between mapped drinking water. Bring some.`,
  waterNone: 'No mapped drinking water on this loop. Bring some.',
} as const;

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
