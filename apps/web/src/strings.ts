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
    /** Teemo's accessible name where he is not decorative (T25; every current use is decorative). */
    label: 'Teemo',
  },

  home: {
    /** The home heading's question; the greeting before it follows the time of day. */
    question: 'How long have you got?',
    /** Morning from 4:00, Afternoon from 12:00, Evening from 17:00 (local time). */
    greeting: (hour: number) =>
      `${hour >= 4 && hour < 12 ? 'Morning' : hour >= 12 && hour < 17 ? 'Afternoon' : 'Evening'}! How long have you got?`,
    start: 'Start walk',
    lastWalk: 'Your last walk',
    /** Under the chips while nothing is chosen (T34; decision 67). */
    privacy: 'Loops are planned round a ~500 m square. Your walks stay on this phone.',
  },

  /** The first-run intro (T34, SPEC J1 step 1). Step 3 reuses `goal.explainer*`. */
  intro: {
    skip: 'Skip',
    next: 'Next',
    step: (n: number, of: number) => `Step ${n} of ${of}`,
    whatTitle: 'Walks that fit your morning',
    whatBody:
      "Say how long you've got. Teemo sniffs out three loops near you, through parks and green paths, with water and bins on the way.",
    privacyTitle: 'Where you are stays with you',
    privacyBody:
      'To find loops, our server only sees a map square about 500 m across, and roughly how far you want to go. Your exact spot and your walks stay on this phone.',
  },

  goal: {
    timeLabel: 'Time',
    stepsLabel: 'Steps',
    toggleLabel: 'Count my walk in',
    chipsLabel: 'Walk length',
    minutes: (n: number) => `${n} min`,
    steps: (n: number) => n.toLocaleString('en-GB'),
    stepsAria: (n: number) => `${n.toLocaleString('en-GB')} steps`,
    custom: 'Custom',
    customMinutesLabel: 'Minutes',
    customStepsLabel: 'Steps',
    customMinutesError: 'Pick between 5 and 180 minutes.',
    customStepsError: 'Pick between 1,000 and 30,000 steps.',
    customGo: 'Find loops',
    locating: 'Finding where you are…',
    explainerTitle: 'Where are you starting from?',
    explainerBody: 'Offlead uses your location once, to find loops that start near you.',
    explainerAllow: 'Use my location',
    explainerPostcode: 'Type a postcode instead',
    locationOff:
      "Location's switched off. Turn it on and we'll find you, or type a postcode instead.",
    openLocationSettings: 'Open location settings',
    unavailable: "We couldn't find you just now. Type a postcode and we'll start from there.",
    postcodeLabel: 'Postcode',
    postcodePlaceholder: 'SW4 0AA',
    postcodeGo: 'Find loops',
    postcodeInvalid: "That doesn't look like a UK postcode. Check it and try again.",
    postcodeEmpty: 'Type a postcode to start from.',
    postcodeError: "We couldn't look that postcode up. Try again in a minute.",
    postcodeUnsupported:
      "We can't look up postcodes there yet. Use your location and we'll start from there.",
  },

  loops: {
    loading: "Teemo's sniffing out loops near you…",
    /** Short (X3, finding 17): the next card peeking in and the dots say the rest. */
    ready: 'Three loops ready',
    onlyTwo: 'Only two good loops from here. Try 30 or 50 minutes for more.',
    weakHidden: 'Only one loop here is worth walking. Try 30 or 50 minutes for more.',
    noneGood: 'No great loops from here yet. Try a different time, or start from the nearest park.',
    offLeadBadge: 'Off-lead likely',
    estimate: 'Estimate',
    offLeadTooltip: "Based on park size and distance from roads. Walkers' reports make it better.",
    noDogData: 'No dog spots mapped along this loop yet.',
    /** Free card, selected loop only (X3, finding 8): the honest reason for the lock chip. */
    badgesLocked: 'Dog-spot info needs Unlock.',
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
    share: 'Share',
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

  /** Stale-chunk recovery (marked for founder sign-off in DESIGN.md §9). */
  updated: {
    banner: 'Offlead was updated. Tap to reload.',
    title: "That screen didn't load.",
    body: 'Offlead may have been updated. Reload to get the latest.',
    action: 'Reload',
  },

  notFound: {
    title: "We can't find that page.",
    body: 'It may have moved, or the link is wrong.',
    action: 'Back to Walk',
  },
} as const;
