// Copy for the off-lead question (DESIGN.md §9).
export const offLeadStrings = {
  question: (park: string | undefined) => `Was off-lead OK in ${park ?? 'this park'}?`,
  groupLabel: 'Off-lead report',
  yes: 'Yes',
  no: 'No',
  unsure: 'Not sure',
  thanks: 'Thanks, that helps the next walker.',
  failed: "Couldn't send that. Try again.",
} as const;
