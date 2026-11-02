// Copy for the Walks tab and the walk detail (DESIGN.md §9: warm, brief, UK
// English, at most one dog joke per screen).
import { FREE_LIMITS } from '../../lib/entitlement/types';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const historyStrings = {
  loading: 'Fetching your walks…',
  loadFailed: "Couldn't read your walks just now. Close the app and open it again.",
  favouritesHeading: 'Favourites',
  listLabel: 'Your walks',
  freeWalk: 'Free walk',
  unnamedLoop: 'Saved loop',
  walkCount: (n: number) => `${n} ${plural(n, 'walk', 'walks')}`,
  walkNow: 'Walk it',
  /** The title on Android's share sheet when a GPX file is sent. */
  exportShareTitle: 'Offlead walk (GPX)',

  detail: {
    title: 'Walk',
    back: 'Back to Walks',
    routeLabel: 'Your route',
    noRoute: "This walk didn't record a route.",
    statsLabel: 'Walk stats',
    stats: {
      time: 'Time',
      distance: 'Distance',
      steps: 'Steps (estimated)',
      green: 'Green',
      parks: 'Parks passed',
      newParks: 'New parks',
    },
    again: 'Walk this loop again',
    exportGpx: 'Export walk (GPX)',
    exportFailed: "Couldn't make the file. Try again.",
    delete: 'Delete walk',
    loading: 'Fetching that walk…',
    missingTitle: "We can't find that walk.",
    missingBody: 'It may have been deleted. Your other walks are in Walks.',
    missingAction: 'Back to Walks',
    deleteFailed: "Couldn't delete that walk. Try again.",
  },

  confirmDelete: {
    title: 'Delete this walk?',
    body: "This can't be undone. The walk leaves your stats too.",
    confirm: 'Delete walk',
    cancel: 'Keep walk',
  },

  unlock: {
    lockedRow: `Full history comes with Offlead Unlock: every walk, not just your last ${FREE_LIMITS.walks}.`,
  },

  gpx: {
    locked: 'GPX export comes with Offlead Unlock.',
  },
} as const;
