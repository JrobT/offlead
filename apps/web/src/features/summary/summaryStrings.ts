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
  statsLabel: 'Walk stats',
  routeLabel: 'Your route',
  stats: {
    time: 'Time',
    distance: 'Distance',
    steps: 'Steps (estimated)',
    green: 'Green',
    parks: 'Parks passed',
    newParks: 'New parks',
  },
  save: 'Save loop',
  saved: 'Saved to favourites.',
  savedButton: 'Saved',
  saveFailed: "Couldn't save that loop. Try again.",
  saveAnywayTitle: 'Save anyway?',
  saveAnywayBody: 'That was a short walk. Save the loop to your favourites anyway?',
  saveAnyway: 'Save anyway',
  notNow: 'Not now',
  done: 'Done',
  loading: 'Counting up your walk…',
  missingTitle: "We can't find that walk.",
  missingBody: 'It may have been deleted. Your other walks are in Walks.',
  missingAction: 'Back home',
} as const;
