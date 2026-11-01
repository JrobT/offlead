// Copy for the share card and its controls (DESIGN.md section 9: warm, brief,
// UK English). Kept local until the Orchestrator folds it into src/strings.ts.
export const shareStrings = {
  composer: {
    label: 'Share your walk',
    /** The swipeable card (a slider) and its dots need different names. */
    preview: 'Card preview',
    layoutsLabel: 'Card layouts',
    layouts: { route: 'Route', stats: 'Stats', teemo: 'Teemo' },
    /** A dot's name. */
    showLayout: (name: string) => `${name} layout`,
    /** Announced when the layout changes. */
    layoutAnnounce: (name: string, index: number, count: number) =>
      `${name} layout, ${index} of ${count}`,
    /** What the card says, for screen readers (the card is a picture). */
    previewAlt: (name: string, summary: string) =>
      `Your ${name.toLowerCase()} share card: ${summary}.`,
    addPhoto: 'Add a photo',
    changePhoto: 'Change photo',
    removePhoto: 'Remove photo',
    // The photo was refused (permission) or the picker failed, so only the
    // graphic card is offered.
    photoRefused: 'No photo access. The graphic card works without one.',
    // The picker was closed with nothing picked: the option stays.
    photoCancelled: 'No photo picked. The graphic card works on its own.',
    photoFailed: "Couldn't open that photo. Try another one.",
    // DESIGN.md section 9: "Share to stories" · "Save image".
    share: 'Share to stories',
    shareTitle: 'My walk on Offlead',
    shareFailed: "Couldn't share the image. Try again.",
    saveImage: 'Save image',
    saved: 'Image saved.',
    saveFailed: "Couldn't save the image. Try again.",
    drawFailed: "Couldn't draw the card. Try again.",
    lockedLayouts: 'Layouts 2 and 3 are part of Offlead Unlock',
    lockedPhoto: 'Adding a photo is part of Offlead Unlock',
    lockedAction: "See what's included",
    lockedShare: 'Sharing on layouts 2 and 3 is part of Offlead Unlock',
    lockedSave: 'Saving layouts 2 and 3 is part of Offlead Unlock',
  },
  card: {
    wordmark: 'offlead',
    teemo: 'Teemo',
    unitMinutes: 'min',
    unitHours: 'h',
    unitSteps: 'steps',
    unitGreen: 'green',
  },
} as const;
