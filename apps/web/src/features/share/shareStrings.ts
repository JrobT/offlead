// Copy for the share composer and the share card (DESIGN.md section 9: warm,
// brief, UK English). Kept local until the Orchestrator folds it into
// src/strings.ts.
export const shareStrings = {
  composer: {
    label: 'Share your walk',
    carousel: 'Card layouts',
    layouts: { route: 'Route', stats: 'Stats', teemo: 'Teemo' },
    /** Announced when the layout changes. */
    layoutAnnounce: (name: string, index: number, count: number) =>
      `${name} layout, ${index} of ${count}`,
    previewAlt: (name: string) => `Preview of your ${name.toLowerCase()} share card`,
    styleLabel: 'Card style',
    graphic: 'Graphic',
    photo: 'Photo',
    choosePhoto: 'Choose photo',
    changePhoto: 'Change photo',
    // The photo was refused (permission), so only the graphic card is offered.
    photoRefused: 'No photo access. The graphic card works without one.',
    photoFailed: "Couldn't open that photo. Try another one.",
    photoNeeded: 'Pick a photo to use as the background.',
    // DESIGN.md section 9: "Save image".
    saveImage: 'Save image',
    saved: 'Image saved.',
    saveFailed: "Couldn't save the image. Try again.",
    drawing: 'Drawing your card…',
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
