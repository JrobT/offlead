// Copy for the walk summary (DESIGN.md §9: warm, brief, UK English, at most one
// dog joke per screen). Kept local until the Orchestrator folds it into
// src/strings.ts.
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const summaryStrings = {
  title: 'Walk summary',
  heading: 'Walk done',
  /** DESIGN.md §9, "Walk done": the one dog joke on this screen. */
  line: (minutes: number, distance: string) =>
    `${minutes} ${plural(minutes, 'minute', 'minutes')}, ${distance}, and one very happy dog.`,
  /** The route picture on a walk's detail (RoutePreview). */
  routeLabel: 'Your route',
  /** The X at the top, which replaced "Done": back to Walk. */
  close: 'Close',
  /** The heart on the card (a toggle). */
  save: 'Save loop',
  saved: 'Saved to favourites.',
  removed: 'Removed from favourites.',
  saveFailed: "Couldn't save that loop. Try again.",
  saveAnywayTitle: 'Save anyway?',
  saveAnywayBody: 'That was a short walk. Save the loop to your favourites anyway?',
  saveAnyway: 'Save anyway',
  notNow: 'Not now',
  highlightsLabel: 'Highlights',
  highlights: {
    first: 'First walk',
    newParks: (n: number) => `${n} new ${plural(n, 'park', 'parks')}`,
    longestMonth: 'Longest walk this month',
    greenestWeek: 'Greenest walk this week',
  },
  /** Under the chips: what the card does not show, and the steps' caveat. */
  statsLine: (parks: number) =>
    parks > 0
      ? `Passed ${parks} ${plural(parks, 'park', 'parks')} · steps are estimated`
      : 'Steps are estimated from your pace.',
  loading: 'Counting up your walk…',
  missingTitle: "We can't find that walk.",
  missingBody: 'It may have been deleted. Your other walks are in Walks.',
  missingAction: 'Back home',
} as const;
