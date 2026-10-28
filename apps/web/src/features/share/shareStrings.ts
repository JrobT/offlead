// Copy for the share composer and the share card (DESIGN.md section 9: warm,
// brief, UK English). Kept local until the Orchestrator folds it into
// src/strings.ts.
export const shareStrings = {
  composer: {
    label: 'Share your walk',
    /** The swipeable preview (a slider) and the chips need different names. */
    preview: 'Card preview',
    layoutsLabel: 'Card layouts',
    layouts: { route: 'Route', stats: 'Stats', teemo: 'Teemo' },
    /** Announced when the layout changes. */
    layoutAnnounce: (name: string, index: number, count: number) =>
      `${name} layout, ${index} of ${count}`,
    /** What the preview says, for screen readers (the card is a picture). */
    previewAlt: (name: string, summary: string) =>
      `Your ${name.toLowerCase()} share card: ${summary}.`,
    styleLabel: 'Card style',
    graphic: 'Graphic',
    photo: 'Photo',
    choosePhoto: 'Choose photo',
    changePhoto: 'Change photo',
    // The photo was refused (permission) or the picker was closed without a
    // photo, so only the graphic card is offered.
    photoRefused: 'No photo access. The graphic card works without one.',
    photoFailed: "Couldn't open that photo. Try another one.",
    photoNeeded: 'Pick a photo to use as the background.',
    // DESIGN.md section 9: "Share" · "Save image".
    share: 'Share',
    shareTitle: 'My walk on Offlead',
    shareFailed: "Couldn't share the image. Try again.",
    saveImage: 'Save image',
    saved: 'Image saved.',
    saveFailed: "Couldn't save the image. Try again.",
    drawFailed: "Couldn't draw the card. Try again.",
  },
  /** The summary's entry point (T18). */
  walk: {
    open: 'Share your walk',
    loading: 'Getting your card ready…',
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
