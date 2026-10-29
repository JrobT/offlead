// Copy for the walking screen, in the DESIGN.md §9 voice: warm and brief,
// UK English, second person, plain words, one light dog joke at most. The
// lines §9 spells out come from strings.ts (`strings.walking`); this file adds
// what the screen needs around them.
import { strings } from '../../strings';

export const walkingStrings = {
  title: 'Walking',
  mapLabel: 'Map of your walk',
  /** The map's description for assistive technology (T26, M10): what is drawn, in words. */
  mapDescription: (distance: string, percent: number) =>
    `The loop is ${distance}. You have walked ${percent}% of it.`,
  mapDescriptionWayHome: 'The way home, back to where you started.',
  controlsLabel: 'Walk controls',
  /** Names the notices and the numbers when they scroll (at large text), so a keyboard can reach them. */
  noticesLabel: 'Notices',
  statsLabel: 'Walk progress, time and distance',
  loopFallback: 'Free walk',

  elapsed: 'Time',
  distance: 'Distance',
  progress: 'Loop progress',
  progressValue: (percent: number) => `${percent}% of the loop`,
  progressReversed: 'Going round the other way',
  progressUnknown: 'Finding the loop…',

  pause: 'Pause',
  resume: 'Resume',
  end: 'End walk',
  paused: 'Paused. Your walk is waiting.',
  recentre: 'Centre on me',
  dismiss: 'Dismiss',

  gpsWeak: strings.walking.gpsWeak,
  waitingForGps: 'Looking for your location…',

  screenOn: {
    title: 'Keep this screen on',
    body: "Your browser can't record with the screen off, so we'll keep it awake while you walk.",
    unsupported:
      "Your browser can't keep the screen awake. Keep Offlead open and the screen on while you walk.",
  },

  denied: {
    title: 'Location is off',
    body: 'Offlead needs your location to record the walk. Allow it in your browser or phone settings, then try again.',
    retry: 'Try again',
    back: 'Back',
  },
  /** The phone's Location switch is off at the start (release test, 29 Oct; auto signed off). */
  locationOff: {
    title: "Location's switched off",
    /** Android, above the button that opens the phone's Location settings. */
    body: 'Offlead needs it to record your walk. Turn it on, then try again.',
    /** The web: a page can't open the phone's settings, so it says where the switch is. */
    bodyWeb:
      "Offlead needs it to record your walk. Switch Location on in your phone's settings, then try again.",
    openSettings: strings.goal.openLocationSettings,
  },
  unavailable: {
    title: "We couldn't start recording",
    body: 'Your phone would not give us a location just now. Try again in a moment.',
  },
  storage: {
    title: "We couldn't save your walk",
    body: "This device wouldn't let Offlead store the walk, so we haven't started. Free up some space and try again.",
  },
  saveFailed: {
    title: "We couldn't finish your walk",
    body: 'Your track is safe on this device. Try again.',
    retry: 'Try again',
  },
  locationLost: {
    title: 'Location was switched off',
    body: 'We paused your walk. Turn location back on in your settings, then press Resume.',
  },

  confirmEnd: {
    title: 'End the walk early?',
    body: (percent: number) =>
      `You're ${percent}% of the way round. Ending now saves the walk as it is.`,
    keep: 'Keep walking',
    end: 'End walk',
  },

  recovery: {
    title: 'Resume or save your walk?',
    body: (time: string, distance: string) =>
      `We found a walk that didn't finish. It started at ${time}, and you'd gone ${distance}.`,
    resume: 'Resume walk',
    save: 'Save walk',
    discard: 'Delete this walk',
    discardTitle: 'Delete this walk?',
    discardBody: "It won't be saved, and this can't be undone.",
    discardConfirm: 'Delete walk',
    discardKeep: 'Keep it',
    checking: 'Checking for a walk in progress…',
    saving: 'Saving your walk…',
    failed: "We couldn't do that just now. Try again.",
  },

  notification: {
    title: 'Offlead is recording your walk',
    text: (time: string, distance: string) => `${time} · ${distance}`,
    paused: (time: string, distance: string) => `Paused · ${time} · ${distance}`,
    waiting: 'Tap to go back to your walk.',
  },

  mapUnavailable: strings.errors.noSignal,
} as const;

/** 1:23 or 1:02:03: tabular Nunito digits keep it from jumping. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** "1 hour 2 minutes 3 seconds" for a screen reader. */
export function spokenElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return [h > 0 ? part(h, 'hour') : '', m > 0 || h > 0 ? part(m, 'minute') : '', part(s, 'second')]
    .filter(Boolean)
    .join(' ');
}
