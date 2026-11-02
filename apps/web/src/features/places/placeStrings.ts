// Copy for "My places" (DESIGN.md §9: warm, brief, UK English). A place is the walker's own pin:
// it stays on this phone, so the copy says so wherever it is made.
import { MAX_PLACES, PLACE_EXPORT_RADIUS_M, PLACE_LABEL_MAX } from '@offlead/core';
import { FREE_LIMITS } from '../../lib/entitlement/types';

export const placeStrings = {
  /** The map button (on the walking screen). */
  addHere: 'Add a place here',
  /** The words offered under the field, one tap each; the walker can write anything. */
  presets: ['Good bin', 'Dog-friendly cafe', 'Gate sticks'],
  presetsLabel: 'Ideas',

  dialog: {
    locked: `You've saved your ${FREE_LIMITS.places} free places. Unlimited places come with Offlead Unlock.`,

    addTitle: 'Add a place',
    editTitle: 'Your place',
    privacy: 'Only on this phone. Nothing is sent anywhere.',
    labelLabel: 'What is it?',
    placeholder: 'For example, good bin',
    save: 'Save place',
    cancel: 'Cancel',
    delete: 'Delete place',
    confirmDelete: 'Delete this place?',
    keep: 'Keep place',
    empty: 'Give it a name first.',
    full: `You have ${MAX_PLACES} places, the most we keep. Delete one to add another.`,
    failed: "Couldn't save that. Try again.",
    max: PLACE_LABEL_MAX,
  },

  /** The map's long-press hint, for screen readers and the Settings list. */
  holdHint: 'Press and hold on the map to add a place.',

  /** Drop mode: the toggle button label. */
  dropToggle: 'Choose a spot for a place',
  /** Drop mode: the confirm button label. */
  dropHere: 'Drop a place here',
  /** Drop mode: the live region text, shown when the mode is on. */
  dropOn: 'Move the map until the cross is over the spot, then press Drop a place here.',

  settings: {
    title: 'My places',
    intro: `Pins you drop on the map, like a good bin or a gate that sticks. They stay on this phone, and no one else sees them. Press and hold on the map, or tap the pin button while you walk. They go into your GPX file as waypoints: all of them in "Export all walks", and only those within ${PLACE_EXPORT_RADIUS_M} m of the route in a single walk's file.`,
    empty: 'No places yet.',
    count: (n: number) => `${n} ${n === 1 ? 'place' : 'places'}`,
    listLabel: 'Your places',
    edit: (label: string) => `Edit ${label}`,
    loadFailed: "Couldn't read your places just now.",
  },
} as const;
