// Copy for the Stats tab (DESIGN.md §9: warm, brief, UK English). The empty
// state's copy lives in src/strings.ts (`strings.stats`), shared with the tab bar tests.
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const statsStrings = {
  loading: 'Counting up your walks…',
  loadFailed: "Couldn't read your walks. Close the app and open it again.",
  /** Neutral: no warning about losing it (SPEC F9). */
  streak: (days: number) => `${days} ${plural(days, 'day', 'days')} in a row`,
  periodLabel: 'Period',
  periods: { week: 'Week', month: 'Month', year: 'Year' },
  previous: 'Previous period',
  next: 'Next period',
  thisPeriod: { week: 'This week', month: 'This month', year: 'This year' },
  totalsLabel: (period: string) => `Totals for ${period}`,
  tiles: {
    walks: 'Walks',
    steps: 'Steps (estimated)',
    distance: 'Distance',
    time: 'Time',
  },
  averagesLabel: 'Average per walk',
  averages: {
    steps: 'Steps',
    distance: 'Distance',
    time: 'Time',
  },
  noWalksInPeriod: 'No walks in this period.',
  mapTitle: 'All your walks',
  mapLabel: (n: number) => `A map of ${n} recorded ${plural(n, 'walk', 'walks')}`,
  favouritesTitle: 'Favourite spots',
  favouritesNote: 'The parks you pass most.',
  visits: (n: number) => `${n} ${plural(n, 'walk', 'walks')}`,
  newParksTitle: 'New parks',
  newParksCount: (n: number) => `${n} ${plural(n, 'park', 'parks')} discovered`,
  newParksNone: 'Walk past a park you have not seen and it shows up here.',
  unnamedPark: 'A park',
  hours: 'h',
  minutes: 'min',

  unlock: {
    lockedTitle: 'See the whole pattern',
    lockedBody:
      'Month and year totals, averages, a map of all your walks, favourite spots and new parks.',
    comesWith: 'Stats come with Offlead Unlock.',
    lockedAction: "See what's included",
  },
} as const;
