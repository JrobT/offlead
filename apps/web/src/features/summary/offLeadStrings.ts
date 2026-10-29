// Copy for the off-lead question (DESIGN.md §9).
export const offLeadStrings = {
  question: (park: string | undefined) => `Was off-lead OK in ${park ?? 'this park'}?`,
  groupLabel: 'Off-lead report',
  yes: 'Yes',
  no: 'No',
  unsure: 'Not sure',
  thanks: 'Thanks, that helps the next walker.',
  /** The park has had its share of answers today (the Worker's 409): nothing went wrong. */
  full: 'Plenty of walkers have answered for this park today. Thanks all the same.',
  failed: "Couldn't send that. Try again.",
} as const;
