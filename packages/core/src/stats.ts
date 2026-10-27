// Stats by week, month and year (SPEC §8 F9, plan T20): totals and per-walk
// averages of steps, distance and time; favourite spots (the most-visited
// parks); new parks discovered; and a neutral streak ("12 days in a row").
//
// Calendar maths is done in the user's time zone (default Europe/London)
// with `Intl.DateTimeFormat`, which both the WebView and Node provide:
//
// - A walk belongs to the local calendar day, week, month and year of its
//   start (`startedAt`). Days are counted on the calendar (day numbers),
//   never by adding 24 hours, so the 23- and 25-hour days when British
//   Summer Time starts and ends are one day each.
// - Weeks start on Monday by default (UK convention); a week is keyed by its
//   first day ("2026-10-26"), months as "2026-10", years as "2026".
// - Period start and end instants are local midnights converted to epoch
//   milliseconds, so a week containing a clock change is 167 or 169 hours.
//
// Pure, DOM-free and Node-free.
import type { Walk } from './walk';

export const DEFAULT_TIME_ZONE = 'Europe/London';

export type Period = 'week' | 'month' | 'year';

/** The walk fields stats need. */
export type StatsWalk = Pick<
  Walk,
  'startedAt' | 'durationSec' | 'movingSec' | 'distanceM' | 'stepsEst' | 'parksPassed' | 'newParks'
>;

export interface StatsOptions {
  /** IANA time zone. Default Europe/London. */
  timeZone?: string;
  /** First day of the week, 0 = Sunday … 6 = Saturday. Default 1 (Monday). */
  weekStartsOn?: number;
}

/** A calendar date (month 1–12). */
export interface LocalDate {
  year: number;
  month: number;
  day: number;
}

// ---------------------------------------------------------------------------
// Calendar helpers

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

interface LocalDateTime extends LocalDate {
  hour: number;
  minute: number;
  second: number;
}

function localParts(epochMs: number, timeZone: string): LocalDateTime {
  const out: LocalDateTime = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const part of formatter(timeZone).formatToParts(new Date(epochMs))) {
    if (part.type in out) out[part.type as keyof LocalDateTime] = Number(part.value);
  }
  // Some engines print midnight as hour 24 even with h23.
  if (out.hour === 24) out.hour = 0;
  return out;
}

/** The local calendar date of an instant. */
export function localDate(epochMs: number, timeZone: string = DEFAULT_TIME_ZONE): LocalDate {
  const { year, month, day } = localParts(epochMs, timeZone);
  return { year, month, day };
}

/** Days since 1970-01-01 (negative before). Leap years via the UTC calendar. */
export function dayNumber(d: LocalDate): number {
  return Math.round(Date.UTC(d.year, d.month - 1, d.day) / DAY_MS);
}

export function fromDayNumber(n: number): LocalDate {
  const date = new Date(n * DAY_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(d: LocalDate): number {
  return (((dayNumber(d) + 4) % 7) + 7) % 7;
}

/** "YYYY-MM-DD". */
export function dayKey(d: LocalDate): string {
  return `${String(d.year).padStart(4, '0')}-${pad2(d.month)}-${pad2(d.day)}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Offset of local time from UTC at an instant (ms; +1 h in BST). */
function offsetAt(epochMs: number, timeZone: string): number {
  const p = localParts(epochMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/** The instant of local midnight at the start of `d` (the first instant of the day). */
export function startOfLocalDay(d: LocalDate, timeZone: string = DEFAULT_TIME_ZONE): number {
  const guess = Date.UTC(d.year, d.month - 1, d.day);
  let t = guess - offsetAt(guess, timeZone);
  // The offset at the answer can differ from the offset at the guess near a
  // clock change; one more step settles it.
  t = guess - offsetAt(t, timeZone);
  // If midnight doesn't exist that day (a zone that skips it), move forward
  // to the first instant that is on the right date.
  const got = localDate(t, timeZone);
  if (dayNumber(got) < dayNumber(d)) t += 3_600_000;
  return t;
}

// ---------------------------------------------------------------------------
// Periods

export interface PeriodRange {
  period: Period;
  /** "2026-10-26" (week start), "2026-10" or "2026". */
  key: string;
  /** First local day of the period. */
  firstDay: LocalDate;
  /** Number of calendar days in the period. */
  days: number;
  /** Epoch ms of the period's first local midnight (inclusive). */
  start: number;
  /** Epoch ms of the next period's first local midnight (exclusive). */
  end: number;
}

function rangeFromFirstDay(period: Period, first: LocalDate, timeZone: string): PeriodRange {
  const firstN = dayNumber(first);
  let next: LocalDate;
  if (period === 'week') next = fromDayNumber(firstN + 7);
  else if (period === 'month')
    next =
      first.month === 12
        ? { year: first.year + 1, month: 1, day: 1 }
        : { ...first, month: first.month + 1 };
  else next = { year: first.year + 1, month: 1, day: 1 };
  const key =
    period === 'week'
      ? dayKey(first)
      : period === 'month'
        ? `${String(first.year).padStart(4, '0')}-${pad2(first.month)}`
        : String(first.year).padStart(4, '0');
  return {
    period,
    key,
    firstDay: first,
    days: dayNumber(next) - firstN,
    start: startOfLocalDay(first, timeZone),
    end: startOfLocalDay(next, timeZone),
  };
}

function firstDayOf(period: Period, d: LocalDate, weekStartsOn: number): LocalDate {
  if (period === 'month') return { year: d.year, month: d.month, day: 1 };
  if (period === 'year') return { year: d.year, month: 1, day: 1 };
  const back = (((weekday(d) - weekStartsOn) % 7) + 7) % 7;
  return fromDayNumber(dayNumber(d) - back);
}

/** The week, month or year containing an instant, in the user's time zone. */
export function periodOf(epochMs: number, period: Period, options: StatsOptions = {}): PeriodRange {
  const tz = options.timeZone ?? DEFAULT_TIME_ZONE;
  const d = localDate(epochMs, tz);
  return rangeFromFirstDay(period, firstDayOf(period, d, options.weekStartsOn ?? 1), tz);
}

/** The period `delta` periods before (negative) or after (positive) `range`. */
export function shiftPeriod(
  range: PeriodRange,
  delta: number,
  options: StatsOptions = {},
): PeriodRange {
  const tz = options.timeZone ?? DEFAULT_TIME_ZONE;
  const f = range.firstDay;
  let first: LocalDate;
  if (range.period === 'week') first = fromDayNumber(dayNumber(f) + 7 * delta);
  else if (range.period === 'month') {
    const m = f.year * 12 + (f.month - 1) + delta;
    first = { year: Math.floor(m / 12), month: (((m % 12) + 12) % 12) + 1, day: 1 };
  } else first = { year: f.year + delta, month: 1, day: 1 };
  return rangeFromFirstDay(range.period, first, tz);
}

// ---------------------------------------------------------------------------
// Aggregation

export interface ParkVisits {
  parkId: string;
  /** Walks that passed the park. */
  visits: number;
  lastVisitedAt: number;
}

export interface PeriodStats extends PeriodRange {
  walks: number;
  distanceM: number;
  durationSec: number;
  movingSec: number;
  steps: number;
  /** Days in the period with at least one walk. */
  activeDays: number;
  /** Per-walk averages (0 with no walks). */
  average: { distanceM: number; durationSec: number; movingSec: number; steps: number };
  /** The most-visited parks in the period (top 5). */
  favouriteSpots: ParkVisits[];
  /** Parks first discovered in the period, in discovery order. */
  newParks: string[];
}

export const FAVOURITE_SPOTS = 5;

/** Totals for the walks that started within `range`. */
export function periodStats(
  walks: readonly StatsWalk[],
  range: PeriodRange,
  options: StatsOptions = {},
): PeriodStats {
  const tz = options.timeZone ?? DEFAULT_TIME_ZONE;
  const inRange = walks
    .filter((w) => w.startedAt >= range.start && w.startedAt < range.end)
    .sort((a, b) => a.startedAt - b.startedAt);
  const n = inRange.length;
  const sum = (f: (w: StatsWalk) => number) => inRange.reduce((s, w) => s + (f(w) || 0), 0);
  const distanceM = sum((w) => w.distanceM);
  const durationSec = sum((w) => w.durationSec);
  const movingSec = sum((w) => w.movingSec);
  const steps = sum((w) => w.stepsEst);
  const days = new Set(inRange.map((w) => dayNumber(localDate(w.startedAt, tz))));
  const newParks: string[] = [];
  const seenNew = new Set<string>();
  for (const w of inRange) {
    for (const id of w.newParks) {
      if (!seenNew.has(id)) {
        seenNew.add(id);
        newParks.push(id);
      }
    }
  }
  return {
    ...range,
    walks: n,
    distanceM,
    durationSec,
    movingSec,
    steps,
    activeDays: days.size,
    average: {
      distanceM: n ? distanceM / n : 0,
      durationSec: n ? durationSec / n : 0,
      movingSec: n ? movingSec / n : 0,
      steps: n ? steps / n : 0,
    },
    favouriteSpots: favouriteSpots(inRange),
    newParks,
  };
}

/** Stats for every period that has walks, oldest first. */
export function aggregateWalks(
  walks: readonly StatsWalk[],
  period: Period,
  options: StatsOptions = {},
): PeriodStats[] {
  const ranges = new Map<string, PeriodRange>();
  for (const w of walks) {
    const r = periodOf(w.startedAt, period, options);
    if (!ranges.has(r.key)) ranges.set(r.key, r);
  }
  return [...ranges.values()]
    .sort((a, b) => a.start - b.start)
    .map((r) => periodStats(walks, r, options));
}

/** The most-visited parks (ties: most recent visit, then id), top `limit`. */
export function favouriteSpots(walks: readonly StatsWalk[], limit = FAVOURITE_SPOTS): ParkVisits[] {
  const byId = new Map<string, ParkVisits>();
  for (const w of walks) {
    for (const id of new Set(w.parksPassed)) {
      const v = byId.get(id);
      if (v) {
        v.visits++;
        v.lastVisitedAt = Math.max(v.lastVisitedAt, w.startedAt);
      } else byId.set(id, { parkId: id, visits: 1, lastVisitedAt: w.startedAt });
    }
  }
  return [...byId.values()]
    .sort(
      (a, b) =>
        b.visits - a.visits ||
        b.lastVisitedAt - a.lastVisitedAt ||
        (a.parkId < b.parkId ? -1 : a.parkId > b.parkId ? 1 : 0),
    )
    .slice(0, limit);
}

/** Every park discovered, in discovery order, with when. */
export function newParksDiscovered(
  walks: readonly StatsWalk[],
): { parkId: string; discoveredAt: number }[] {
  const out: { parkId: string; discoveredAt: number }[] = [];
  const seen = new Set<string>();
  for (const w of [...walks].sort((a, b) => a.startedAt - b.startedAt)) {
    for (const id of w.newParks) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push({ parkId: id, discoveredAt: w.startedAt });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Streak

export interface Streak {
  /**
   * Consecutive local days with a walk, ending today, or yesterday if there
   * is no walk yet today (the day isn't over, so nothing is "lost"). 0 when
   * the last walk was before yesterday.
   */
  current: number;
  /** The longest run ever. */
  longest: number;
  /** "YYYY-MM-DD" of the last day with a walk. */
  lastWalkDay: string | undefined;
}

export function walkStreak(
  walks: readonly Pick<StatsWalk, 'startedAt'>[],
  now: number,
  options: StatsOptions = {},
): Streak {
  const tz = options.timeZone ?? DEFAULT_TIME_ZONE;
  const days = [...new Set(walks.map((w) => dayNumber(localDate(w.startedAt, tz))))].sort(
    (a, b) => a - b,
  );
  if (days.length === 0) return { current: 0, longest: 0, lastWalkDay: undefined };
  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i++) {
    run = days[i]! === days[i - 1]! + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  const today = dayNumber(localDate(now, tz));
  const set = new Set(days);
  let end = set.has(today) ? today : set.has(today - 1) ? today - 1 : undefined;
  let current = 0;
  while (end !== undefined && set.has(end)) {
    current++;
    end--;
  }
  return { current, longest, lastWalkDay: dayKey(fromDayNumber(days[days.length - 1]!)) };
}
