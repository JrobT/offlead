export type Goal = { kind: 'time'; minutes: number } | { kind: 'steps'; steps: number };

export interface Pace {
  metresPerMinute: number;
  metresPerStep: number;
}

// Dog walks average 4.3 km/h including sniff stops (PMC11002884).
export const DEFAULT_PACE: Pace = { metresPerMinute: 72, metresPerStep: 0.7 };

/** Accepted deviation from the target distance (±10%). */
export const TARGET_TOLERANCE = 0.1;

/** Target loop length for a goal, plus the ±10% window we accept. */
export function goalToDistance(goal: Goal, pace: Pace = DEFAULT_PACE) {
  const target =
    goal.kind === 'time' ? goal.minutes * pace.metresPerMinute : goal.steps * pace.metresPerStep;
  return { target, min: target * (1 - TARGET_TOLERANCE), max: target * (1 + TARGET_TOLERANCE) };
}
