// Copy for "Bin" on the walking screen and the "Fix the map" help (DESIGN.md §9 voice).
export const binStrings = {
  button: 'Nearest bin',
  hide: 'Hide bin',
  searching: 'Looking for a bin…',
  dogBin: (distance: string, point: string) => `Dog bin ${distance} ${point}.`,
  plainBin: (distance: string, point: string) =>
    `Nearest bin ${distance} ${point}. No dog bin is mapped close by.`,
  none: 'No bin is mapped within about 1 km.',
  noData: "Bins aren't mapped here yet.",
  unreadable: "Can't check for bins without signal yet. Try again when you're connected.",
  noLocation: "Location's off, so we can't tell where you are. Turn it on and try again.",
} as const;

export const fixMapStrings = {
  title: 'Something missing on the map?',
  how: 'In the editor, add a point (Waste Basket or Drinking Water), then Save. It needs a free OpenStreetMap account.',
  link: 'Fix the map here',
  /** Where the bin note offers it, after "No bin is mapped within about 1 km." */
  addBin: 'Add one on OpenStreetMap',
  reach: 'Fixes reach everyone in the next weekly build. Nothing is sent to Offlead.',
} as const;
