import {
  calibratePace,
  CALIBRATE_DEFAULTS,
  metresTo,
  METRES_PER_INCH,
  toMetres,
  type CalibratedPace,
  type Units,
} from '@offlead/core';
import type { OffleadDB } from '../../lib/db/schema';
import { updateSettings } from '../../lib/settings';

/** Ranges the manual fields accept (the same clamps auto calibration uses). */
export const PACE_LIMITS = {
  metresPerMinute: [CALIBRATE_DEFAULTS.minMetresPerMinute, CALIBRATE_DEFAULTS.maxMetresPerMinute],
  metresPerStep: [CALIBRATE_DEFAULTS.minMetresPerStep, CALIBRATE_DEFAULTS.maxMetresPerStep],
} as const;

type Range = readonly [number, number];

/** A walking pace as it is stored: always metres. */
export interface ManualPace {
  metresPerMinute: number;
  metresPerStep: number;
}

/**
 * The two manual fields in the units the walker sees. Kilometres: metres per minute and
 * metres per step. Miles: miles per hour (one decimal) and inches per step (whole number).
 * Storage stays metres; only what is shown and typed changes.
 */
function toShownPerMinute(units: Units, metresPerMinute: number): number {
  return units === 'mi' ? metresTo('mi', metresPerMinute * 60) : metresPerMinute;
}
function toShownPerStep(units: Units, metresPerStep: number): number {
  return units === 'mi' ? metresPerStep / METRES_PER_INCH : metresPerStep;
}
function fromShownPerMinute(units: Units, shown: number): number {
  return units === 'mi' ? round(toMetres('mi', shown) / 60, 4) : shown;
}
function fromShownPerStep(units: Units, shown: number): number {
  return units === 'mi' ? round(shown * METRES_PER_INCH, 4) : shown;
}

/** Text for a field: "72" and "0.7" in kilometres; "2.7" and "28" in miles. */
export function perMinuteText(units: Units, metresPerMinute: number): string {
  return units === 'mi'
    ? toShownPerMinute('mi', metresPerMinute).toFixed(1)
    : String(metresPerMinute);
}
export function perStepText(units: Units, metresPerStep: number): string {
  return units === 'mi'
    ? String(Math.round(toShownPerStep('mi', metresPerStep)))
    : String(metresPerStep);
}

/** Rounds the limit inwards (up for the low end, down for the high), so anything shown inside it is valid. */
function inward([lo, hi]: Range, step: number, nudge = 1e-9): Range {
  return [Math.ceil(lo / step - nudge) * step, Math.floor(hi / step + nudge) * step];
}
function round(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/** The ranges the two fields accept, in the shown units: 40 to 140 and 0.4 to 1.1; or 1.5 to 5.2 and 16 to 43. */
export function paceLimitsShown(units: Units): { perMinute: Range; perStep: Range } {
  if (units !== 'mi') {
    return { perMinute: PACE_LIMITS.metresPerMinute, perStep: PACE_LIMITS.metresPerStep };
  }
  const [loMin, hiMin] = PACE_LIMITS.metresPerMinute.map((v) => toShownPerMinute('mi', v)) as [
    number,
    number,
  ];
  const [loStep, hiStep] = PACE_LIMITS.metresPerStep.map((v) => toShownPerStep('mi', v)) as [
    number,
    number,
  ];
  const mph = inward([loMin, hiMin], 0.1);
  const inches = inward([loStep, hiStep], 1);
  return {
    perMinute: [round(mph[0], 1), round(mph[1], 1)],
    perStep: [round(inches[0], 0), round(inches[1], 0)],
  };
}

/** Reads "72" or "0,7" (a decimal comma is common on UK phones too); undefined if not a plain number. */
function readNumber(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : undefined;
}

function readIn(text: string, [lo, hi]: Range): number | undefined {
  const n = readNumber(text);
  return n !== undefined && n >= lo && n <= hi ? n : undefined;
}

function inLimits(pace: ManualPace): boolean {
  const [loMin, hiMin] = PACE_LIMITS.metresPerMinute;
  const [loStep, hiStep] = PACE_LIMITS.metresPerStep;
  return (
    pace.metresPerMinute >= loMin &&
    pace.metresPerMinute <= hiMin &&
    pace.metresPerStep >= loStep &&
    pace.metresPerStep <= hiStep
  );
}

/**
 * Turns the two typed fields (in `units`) into metres, or undefined if either is missing or
 * out of range in the shown units. `keep` is the pace the fields were filled from: a field
 * still showing that pace gives it back exactly, so saving without a change can't drift the
 * stored value through the rounding in miles (72 m/min shows as "2.7", which is 72.4).
 */
export function parseManualPace(
  perMinute: string,
  perStep: string,
  units: Units = 'km',
  keep?: ManualPace,
): ManualPace | undefined {
  const limits = paceLimitsShown(units);
  const kept = keep && inLimits(keep) ? keep : undefined;
  const typedMin = readIn(perMinute, limits.perMinute);
  const typedStep = readIn(perStep, limits.perStep);
  const sameMin =
    kept &&
    typedMin !== undefined &&
    typedMin === Number(perMinuteText(units, kept.metresPerMinute));
  const sameStep =
    kept && typedStep !== undefined && typedStep === Number(perStepText(units, kept.metresPerStep));
  const metresPerMinute = sameMin
    ? kept.metresPerMinute
    : typedMin === undefined
      ? undefined
      : fromShownPerMinute(units, typedMin);
  const metresPerStep = sameStep
    ? kept.metresPerStep
    : typedStep === undefined
      ? undefined
      : fromShownPerStep(units, typedStep);
  return metresPerMinute === undefined || metresPerStep === undefined
    ? undefined
    : { metresPerMinute, metresPerStep };
}

/**
 * The manual form's state: what is typed, and the pace in metres each field was filled
 * from (`anchor`), so switching units and back, or saving unchanged, never drifts.
 */
export interface PaceForm {
  perMinute: string;
  perStep: string;
  anchor: ManualPace;
}

/** Fills the form from a stored pace, in `units`. */
export function seedPaceForm(units: Units, pace: ManualPace): PaceForm {
  return {
    perMinute: perMinuteText(units, pace.metresPerMinute),
    perStep: perStepText(units, pace.metresPerStep),
    anchor: { metresPerMinute: pace.metresPerMinute, metresPerStep: pace.metresPerStep },
  };
}

/**
 * Re-expresses the form in other units. A field still showing its anchor shows the anchor
 * in the new units; a field the walker has typed into is read in the old units (whatever it
 * says, in range or not) and shown in the new, and becomes its own anchor. A field that
 * isn't a number goes back to its anchor.
 */
export function convertPaceForm(form: PaceForm, from: Units, to: Units): PaceForm {
  if (from === to) return form;
  const anchor = { ...form.anchor };
  let perMinute: string;
  let perStep: string;

  const typedMin = readNumber(form.perMinute);
  if (typedMin === undefined || form.perMinute === perMinuteText(from, anchor.metresPerMinute)) {
    perMinute = perMinuteText(to, anchor.metresPerMinute);
  } else {
    anchor.metresPerMinute = fromShownPerMinute(from, typedMin);
    perMinute = perMinuteText(to, anchor.metresPerMinute);
  }
  const typedStep = readNumber(form.perStep);
  if (typedStep === undefined || form.perStep === perStepText(from, anchor.metresPerStep)) {
    perStep = perStepText(to, anchor.metresPerStep);
  } else {
    anchor.metresPerStep = fromShownPerStep(from, typedStep);
    perStep = perStepText(to, anchor.metresPerStep);
  }
  return { perMinute, perStep, anchor };
}

/** Reads the form in `units`, or undefined when a field is missing or out of range. */
export function parsePaceForm(form: PaceForm, units: Units): ManualPace | undefined {
  return parseManualPace(form.perMinute, form.perStep, units, form.anchor);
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
