import { calibratePace, CALIBRATE_DEFAULTS, type CalibratedPace } from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';
import { updateSettings } from '../../lib/settings';

/** Ranges the manual fields accept (the same clamps auto calibration uses). */
export const PACE_LIMITS = {
  metresPerMinute: [CALIBRATE_DEFAULTS.minMetresPerMinute, CALIBRATE_DEFAULTS.maxMetresPerMinute],
  metresPerStep: [CALIBRATE_DEFAULTS.minMetresPerStep, CALIBRATE_DEFAULTS.maxMetresPerStep],
} as const;

/** Reads "72" or "0,7" (a decimal comma is common on UK phones too); undefined if out of range. */
function parseIn(text: string, [lo, hi]: readonly [number, number]): number | undefined {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  const n = Number(t);
  return n >= lo && n <= hi ? n : undefined;
}

export function parseManualPace(
  perMinute: string,
  perStep: string,
): { metresPerMinute: number; metresPerStep: number } | undefined {
  const metresPerMinute = parseIn(perMinute, PACE_LIMITS.metresPerMinute);
  const metresPerStep = parseIn(perStep, PACE_LIMITS.metresPerStep);
  return metresPerMinute === undefined || metresPerStep === undefined
    ? undefined
    : { metresPerMinute, metresPerStep };
}

/**
 * Auto pace: calibrates from the last 10 finished walks and saves the result, so the next
 * loop search uses it. Fewer than 3 usable walks keeps the standard pace. Does nothing to
 * the saved values in manual mode (it still returns the calibration, for display).
 */
export async function recalibrate(database?: OffleadDB): Promise<CalibratedPace> {
  const db = database ?? (await import('../../lib/db/schema')).db;
  const walks = (await db.walks.orderBy('startedAt').reverse().limit(60).toArray()).filter(
    (w) => !w.recording,
  );
  const calibrated = calibratePace(walks);
  const row = await db.settings.get('app');
  if (row?.paceMode !== 'manual') {
    if (
      row === undefined ||
      row.metresPerMinute !== calibrated.metresPerMinute ||
      row.metresPerStep !== calibrated.metresPerStep
    ) {
      await updateSettings(
        {
          metresPerMinute: calibrated.metresPerMinute,
          metresPerStep: calibrated.metresPerStep,
          paceMode: 'auto',
        },
        db,
      );
    }
  }
  return calibrated;
}
