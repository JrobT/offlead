// Every user-facing string lives here (SPEC §14), written in the DESIGN.md §9
// voice: warm and brief, UK English, second person, plain words. Later tasks
// add to their own namespace; don't reword the §9 lines without updating it.

const count = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const strings = {
  appName: 'Offlead',

  nav: {
    label: 'Main',
    walk: 'Walk',
    walks: 'Walks',
    stats: 'Stats',
    settings: 'Settings',
    back: 'Back',
  },

  teemo: {
    /** The placeholder slot's label until the Rive art lands (T25). */
    label: 'Teemo',
  },

  home: {
    greeting: 'Morning! How long have you got?',
    start: 'Start walk',
  },

  loops: {
    loading: "Teemo's sniffing out loops near you…",
    ready: 'Three loops ready. The middle one passes a pond, so expect a wet dog.',
    onlyTwo: 'Only two good loops from here. Try 30 or 50 minutes for more.',
    weakHidden: 'Only one loop here is worth walking. Try 30 or 50 minutes for more.',
    noneGood: 'No great loops from here yet. Try a different time, or start from the nearest park.',
    offLeadBadge: 'Off-lead likely',
    estimate: 'Estimate',
    offLeadTooltip: "Based on park size and distance from roads. Walkers' reports make it better.",
    noDogData: "Dog spots aren't mapped here yet. Loops still work.",
    // T10: states the DESIGN.md §9 table doesn't cover. Offline and busy reuse
    // `errors.noSignal` and `errors.routingBusy`.
    /** A failure that isn't offline or busy (a Worker 5xx, a bad answer). */
    error: "Teemo couldn't fetch loops just now. Try again in a moment.",
    retry: 'Try again',
    shuffle: 'Shuffle',
    offLeadUnlikely: 'Off-lead unlikely',
    offLeadUnknown: 'Off-lead unknown',
    /** Auto-names (core `NameFormat`): "Clapham Common loop", "Common & Pond loop". */
    naming: {
      loop: (names: string) => `${names} loop`,
      join: ' & ',
      direction: {
        n: 'North loop',
        ne: 'North-east loop',
        e: 'East loop',
        se: 'South-east loop',
        s: 'South loop',
        sw: 'South-west loop',
        w: 'West loop',
        nw: 'North-west loop',
      },
      local: 'Local loop',
      qualify: (name: string, direction: 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw') =>
        `${name} (${
          {
            n: 'north',
            ne: 'north-east',
            e: 'east',
            se: 'south-east',
            s: 'south',
            sw: 'south-west',
            w: 'west',
            nw: 'north-west',
          }[direction]
        })`,
    },
  },

  walking: {
    offRoute: 'Back this way',
    wayHome: 'Find a way home from here',
    gpsWeak: "GPS is weak here. We'll keep recording.",
  },

  summary: {
    done: (minutes: number, km: string) =>
      `Walk done. ${minutes} ${count(minutes, 'minute', 'minutes')}, ${km} km, and one very happy dog.`,
    offLeadQuestion: (park: string) => `Was off-lead OK in ${park}?`,
    yes: 'Yes',
    no: 'No',
    notSure: 'Not sure',
    reportThanks: 'Thanks, that helps the next walker.',
    shareToStories: 'Share to Stories',
    saveImage: 'Save image',
  },

  location: {
    refused: "No problem. Type a postcode and we'll start from there.",
  },

  errors: {
    noSignal: "No signal. Teemo can't sniff out loops offline. Try again when you're connected.",
    routingBusy: 'Busy morning. Try again in a minute.',
  },

  walks: {
    title: 'Walks',
    emptyTitle: 'Your walks will live here.',
    emptyBody: 'Every walk you finish, and every loop you favourite, shows up here.',
    emptyAction: 'Find a walk',
  },

  stats: {
    title: 'Stats',
    emptyTitle: 'Your stats start with your first walk.',
    emptyBody: "Time, distance and new parks add up here once you've finished a walk.",
    emptyAction: 'Find a walk',
  },

  settings: {
    title: 'Settings',
    themeLabel: 'Theme',
    // 'Auto' not 'System': short enough to fit a third of the track at 200% text.
    theme: { system: 'Auto', light: 'Light', dark: 'Dark' },
    deleteAll: {
      prompt: "Delete all walks? This can't be undone.",
      confirm: 'Delete everything',
      cancel: 'Keep my walks',
    },
  },

  notFound: {
    title: "We can't find that page.",
    body: 'It may have moved, or the link is wrong.',
    action: 'Back to Walk',
  },
} as const;
