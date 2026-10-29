// Units (SPEC §8 F10, plan T21): one formatter for every distance, speed and
// pace in the app, in kilometres or miles, with UK English conventions:
// "2.9 km", "1.8 mi", "850 m", "6.8 km/h", "4.2 mph", "8:49 /km".
//
// - Under 1 km, metric distances show in metres, rounded to 10 m ("850 m").
//   Miles always show as miles ("0.5 mi"): UK walkers don't use yards.
// - 1–99.9 units show one decimal ("2.9 km"); from 100, whole numbers with a
//   thousands separator ("1,204 km").
// - The unit is separated by a no-break space when `nbsp` is set, so it
//   never wraps away from its number; otherwise a plain space.
//
// Pure, DOM-free and Node-free.
import type { Settings } from './walk';

export type Units = Settings['units'];

export const METRES_PER_MILE = 1609.344;
export const METRES_PER_KM = 1000;
/** An inch is 1/63,360 of a mile: exactly 0.0254 m. */
export const METRES_PER_INCH = METRES_PER_MILE / 63360;

export interface FormatOptions {
  /** Join number and unit with U+00A0 instead of a space. */
  nbsp?: boolean;
}

const decimalFormats = new Map<number, Intl.NumberFormat>();

function formatNumber(value: number, decimals: number): string {
  let f = decimalFormats.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat('en-GB', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: true,
    });
    decimalFormats.set(decimals, f);
  }
  // Avoid "-0.0".
  const out = f.format(value);
  return /^-0(\.0+)?$/.test(out) ? out.slice(1) : out;
}

function join(n: string, unit: string, o: FormatOptions): string {
  return `${n}${o.nbsp ? '\u00a0' : ' '}${unit}`;
}

/** Metres in the given unit. */
export function metresTo(units: Units, metres: number): number {
  return metres / (units === 'mi' ? METRES_PER_MILE : METRES_PER_KM);
}

/** A value in the given unit, in metres. */
export function toMetres(units: Units, value: number): number {
  return value * (units === 'mi' ? METRES_PER_MILE : METRES_PER_KM);
}

/** The placeholder for a value that can't be shown. */
export const NO_VALUE = '–';

/** Formats a distance in metres: "2.9 km", "850 m", "1.8 mi". */
export function formatDistance(metres: number, units: Units, options: FormatOptions = {}): string {
  if (!Number.isFinite(metres)) return NO_VALUE;
  const m = Math.max(0, metres);
  if (units === 'km') {
    const rounded10 = Math.round(m / 10) * 10;
    if (rounded10 < 1000) return join(formatNumber(rounded10, 0), 'm', options);
  }
  const unit = units === 'mi' ? 'mi' : 'km';
  const v = metresTo(units, m);
  // Decide the precision on the rounded value, so 99.96 shows as "100".
  const oneDecimal = Math.round(v * 10) / 10;
  return oneDecimal >= 100
    ? join(formatNumber(Math.round(v), 0), unit, options)
    : join(formatNumber(oneDecimal, 1), unit, options);
}

/** Formats a speed in metres per second: "6.8 km/h", "4.2 mph". */
export function formatSpeed(
  metresPerSecond: number,
  units: Units,
  options: FormatOptions = {},
): string {
  if (!Number.isFinite(metresPerSecond)) return NO_VALUE;
  const perHour = metresTo(units, Math.max(0, metresPerSecond) * 3600);
  return join(formatNumber(perHour, 1), units === 'mi' ? 'mph' : 'km/h', options);
}

/** Formats a pace from metres per minute as minutes per unit: "8:49 /km", "14:12 /mi". */
export function formatPace(
  metresPerMinute: number,
  units: Units,
  options: FormatOptions = {},
): string {
  if (!Number.isFinite(metresPerMinute) || metresPerMinute <= 0) return NO_VALUE;
  const totalSec = Math.round((toMetres(units, 1) / metresPerMinute) * 60);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return join(`${min}:${String(sec).padStart(2, '0')}`, units === 'mi' ? '/mi' : '/km', options);
}

// ---------------------------------------------------------------------------
// Parsing (typed input in settings and custom goals)

const NUMBER = String.raw`(\d+(?:[.,]\d+)?|[.,]\d+)`;

function parseNumber(s: string): number {
  return Number(s.replace(',', '.'));
}

function clean(input: string): string {
  // \s also matches no-break spaces.
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

const DISTANCE_UNITS: Record<string, number> = {
  m: 1,
  metre: 1,
  metres: 1,
  meter: 1,
  meters: 1,
  km: 1000,
  kms: 1000,
  kilometre: 1000,
  kilometres: 1000,
  kilometer: 1000,
  kilometers: 1000,
  mi: METRES_PER_MILE,
  mile: METRES_PER_MILE,
  miles: METRES_PER_MILE,
};

/**
 * Parses a distance to metres: "2.9 km", "2.9km", "500 m", "1.8 mi",
 * "1.8 miles", or a bare number in `defaultUnits`. A comma decimal ("2,9")
 * is accepted. Returns null for anything else, or a negative value.
 */
export function parseDistance(input: string, defaultUnits: Units): number | null {
  const m = new RegExp(`^${NUMBER} ?([a-z]*)$`).exec(clean(input));
  if (!m) return null;
  const value = parseNumber(m[1]!);
  const unit = m[2]!;
  const factor = unit === '' ? toMetres(defaultUnits, 1) : DISTANCE_UNITS[unit];
  if (factor === undefined || !Number.isFinite(value)) return null;
  return value * factor;
}

/** Parses a speed to metres per second: "6.8 km/h", "6.8 kph", "4 mph", or a bare number. */
export function parseSpeed(input: string, defaultUnits: Units): number | null {
  const m = new RegExp(`^${NUMBER} ?(km/h|kmh|kph|km/hr|mph|mi/h)?$`).exec(clean(input));
  if (!m) return null;
  const value = parseNumber(m[1]!);
  const unit = m[2] ?? (defaultUnits === 'mi' ? 'mph' : 'km/h');
  const metresPerHour = value * (unit === 'mph' || unit === 'mi/h' ? METRES_PER_MILE : 1000);
  return Number.isFinite(metresPerHour) ? metresPerHour / 3600 : null;
}

/**
 * Parses a pace to metres per minute: "8:49 /km", "8:49/km", "14:12 /mi",
 * "8:49 min/km", or "8:49" in `defaultUnits`. Returns null for zero.
 */
export function parsePace(input: string, defaultUnits: Units): number | null {
  const m = /^(\d+):([0-5]\d) ?(?:min)? ?(?:\/ ?(km|mi))?$/.exec(clean(input));
  if (!m) return null;
  const sec = Number(m[1]) * 60 + Number(m[2]);
  if (sec <= 0) return null;
  const units: Units = m[3] === 'km' ? 'km' : m[3] === 'mi' ? 'mi' : defaultUnits;
  return toMetres(units, 1) / (sec / 60);
}
