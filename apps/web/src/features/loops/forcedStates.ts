/** The states the fake hook can be forced into with `?state=` (shared with the e2e spec; no Vite env here). */
export const FORCED_STATES = [
  'loading',
  'ready',
  'partial',
  'partial-one',
  'none',
  'offline',
  'busy',
  'error',
  'shuffle-busy',
] as const;
export type ForcedState = (typeof FORCED_STATES)[number];
