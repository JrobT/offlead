// Copy for Settings (DESIGN.md §9: warm, brief, UK English). The theme labels and the
// "Delete all data" confirm copy are DESIGN.md's and live in src/strings.ts; they are
// re-exported here so the screen reads from one place.
import { strings } from '../../strings';

export const settingsStrings = {
  ...strings.settings,
  back: strings.nav.back,
  unitsLabel: 'Distance',
  units: { km: 'Kilometres', mi: 'Miles' },
  paceLabel: 'Walking pace',
  paceIntro: 'We use your pace to turn "40 minutes" into a loop length.',
  paceMode: { auto: 'Auto', manual: 'Manual' },
  paceAutoNone: (minWalks: number) =>
    `Using our standard pace for now. It adapts once you've finished ${minWalks} walks.`,
  paceAutoLearned: (walks: number, pace: string) => `Based on your last ${walks} walks: ${pace}.`,
  // The manual pace fields follow the Distance setting: metres in kilometres, mph and inches in miles.
  perMinuteLabel: { km: 'Metres per minute', mi: 'Miles per hour' },
  perStepLabel: { km: 'Metres per step', mi: 'Inches per step' },
  paceSave: 'Save pace',
  paceSaved: 'Pace saved.',
  paceError: (
    units: 'km' | 'mi',
    [loMin, hiMin]: readonly [number, number],
    [loStep, hiStep]: readonly [number, number],
  ) =>
    units === 'mi'
      ? `Pick ${loMin} to ${hiMin} miles per hour and ${loStep} to ${hiStep} inches per step.`
      : `Pick ${loMin} to ${hiMin} metres per minute and ${loStep} to ${hiStep} metres per step.`,
  usageLabel: 'Share anonymous usage counts',
  usageIntro:
    'We count things like walks started, so we know Offlead works. No places, no names, nothing that points to you.',
  usage: { on: 'On', off: 'Off' },
  usageOff: 'Nothing is counted.',
  aboutLabel: 'About Offlead',
  mapCredits: 'Map credits',
  privacy: 'Privacy policy',
  terms: 'Terms of use',
  exportLabel: 'Export your walks',
  exportIntro:
    'Save your walks as a GPX file to keep a copy, or to open them in another app. The file is made on this phone, and it shows each whole route, including where you started and finished. Your places go in too, as waypoints.',
  exportButton: 'Export all walks (GPX)',
  exportWorking: 'Making the file…',
  exportEmpty: 'No walks to export yet. Finished walks will show up here.',
  exportError: "Couldn't make the file. Try again.",
  dataLabel: 'Your data',
  dataBody:
    'Your walks and places stay on this phone. Deleting wipes them, your saved loops, your settings and the offline map.',
  confirmBody:
    'Your walks, places, saved loops, settings and offline map go from this phone for good.',
  deleteAll: {
    ...strings.settings.deleteAll,
    button: 'Delete all data',
    working: 'Deleting…',
    done: 'All your data is deleted.',
    error: "We couldn't delete everything. Try again.",
  },
} as const;
