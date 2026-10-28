// The goal choices on the Walk screen, and remembering the last one.
// The last goal lives in the `settings` row (`lastGoal`, SPEC §11), so it
// survives launches. Once the settings store has the row (every save
// republishes it), Walk shows the goal at once when you come back from the
// loops screen, without waiting for IndexedDB again.
import type { Goal } from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';
import { currentSettings, loadSettings, updateSettings } from '../../lib/settings';

export type GoalKind = Goal['kind'];

export const TIME_PRESETS = [20, 40, 60] as const;
export const STEPS_PRESETS = [3000, 5000, 8000] as const;

export const CUSTOM_LIMITS = {
  time: { min: 5, max: 180 },
  steps: { min: 1000, max: 30_000 },
} as const;

export const presetsFor = (kind: GoalKind): readonly number[] =>
  kind === 'time' ? TIME_PRESETS : STEPS_PRESETS;

export const goalValue = (goal: Goal): number => (goal.kind === 'time' ? goal.minutes : goal.steps);

export const makeGoal = (kind: GoalKind, value: number): Goal =>
  kind === 'time' ? { kind, minutes: value } : { kind, steps: value };

export const isPreset = (goal: Goal): boolean => presetsFor(goal.kind).includes(goalValue(goal));

/** A custom amount typed as text; null when it isn't a whole number in range. */
export function parseCustom(kind: GoalKind, text: string): Goal | null {
  const trimmed = text.trim().replace(/,/g, '');
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  const { min, max } = CUSTOM_LIMITS[kind];
  return value >= min && value <= max ? makeGoal(kind, value) : null;
}

/** Accepts only a goal we could have written; anything else reads as "none". */
export function validGoal(value: unknown): Goal | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const g = value as Record<string, unknown>;
  if (g.kind === 'time' && typeof g.minutes === 'number') {
    return parseCustom('time', String(g.minutes)) ?? undefined;
  }
  if (g.kind === 'steps' && typeof g.steps === 'number') {
    return parseCustom('steps', String(g.steps)) ?? undefined;
  }
  return undefined;
}

/** The saved goal, or undefined on a first run or when storage is blocked. */
export async function readLastGoal(db?: OffleadDB): Promise<Goal | undefined> {
  // A test database is always read; the app's own store answers from memory.
  const known = db ? null : currentSettings();
  if (known) return validGoal(known.lastGoal);
  try {
    const { settings } = await loadSettings(db);
    return validGoal(settings.lastGoal);
  } catch {
    return undefined;
  }
}

/** Saves the goal (and publishes it); a failed save only costs the next launch. */
export async function saveLastGoal(goal: Goal, db?: OffleadDB): Promise<void> {
  try {
    await updateSettings({ lastGoal: goal }, db);
  } catch {
    // Blocked storage (private window): the goal still holds for this session.
  }
}
