import { describe, expect, it } from 'vitest';
import {
  aggregateWalks,
  dayKey,
  dayNumber,
  favouriteSpots,
  fromDayNumber,
  localDate,
  newParksDiscovered,
  periodOf,
  periodStats,
  shiftPeriod,
  startOfLocalDay,
  walkStreak,
  weekday,
  type StatsWalk,
} from './stats';

const H = 3_600_000;
const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min);

function walk(startedAt: number, extra: Partial<StatsWalk> = {}): StatsWalk {
  return {
    startedAt,
    durationSec: 2400,
    movingSec: 2300,
    distanceM: 3000,
    stepsEst: 4000,
    parksPassed: [],
    newParks: [],
    ...extra,
  };
}

// 2026: British Summer Time starts Sun 29 March (01:00 GMT → 02:00 BST) and
// ends Sun 25 October (02:00 BST → 01:00 GMT).

describe('local calendar (Europe/London)', () => {
  it('puts a walk just after local midnight in BST on the local day, not the UTC day', () => {
    // 00:30 BST on 25 Oct is 23:30 UTC on 24 Oct.
    expect(localDate(utc(2026, 10, 24, 23, 30))).toEqual({ year: 2026, month: 10, day: 25 });
    // 00:30 BST on 1 Sept is 23:30 UTC on 31 Aug.
    expect(localDate(utc(2026, 8, 31, 23, 30))).toEqual({ year: 2026, month: 9, day: 1 });
    // In winter UTC and London agree.
    expect(localDate(utc(2026, 12, 31, 23, 59))).toEqual({ year: 2026, month: 12, day: 31 });
  });

  it('finds local midnight across both clock changes', () => {
    // 29 March starts at 00:00 GMT (the change is at 01:00).
    expect(startOfLocalDay({ year: 2026, month: 3, day: 29 })).toBe(utc(2026, 3, 29));
    // 30 March starts at 00:00 BST = 23:00 UTC the day before.
    expect(startOfLocalDay({ year: 2026, month: 3, day: 30 })).toBe(utc(2026, 3, 29, 23));
    // 25 October starts at 00:00 BST; 26 October at 00:00 GMT.
    expect(startOfLocalDay({ year: 2026, month: 10, day: 25 })).toBe(utc(2026, 10, 24, 23));
    expect(startOfLocalDay({ year: 2026, month: 10, day: 26 })).toBe(utc(2026, 10, 26));
  });

  it('counts days on the calendar, with leap years', () => {
    expect(dayNumber({ year: 1970, month: 1, day: 1 })).toBe(0);
    expect(
      dayNumber({ year: 2028, month: 3, day: 1 }) - dayNumber({ year: 2028, month: 2, day: 28 }),
    ).toBe(2);
    expect(
      dayNumber({ year: 2027, month: 3, day: 1 }) - dayNumber({ year: 2027, month: 2, day: 28 }),
    ).toBe(1);
    expect(fromDayNumber(dayNumber({ year: 2028, month: 2, day: 29 }))).toEqual({
      year: 2028,
      month: 2,
      day: 29,
    });
    expect(weekday({ year: 2026, month: 10, day: 27 })).toBe(2); // a Tuesday
    expect(dayKey({ year: 2026, month: 3, day: 9 })).toBe('2026-03-09');
  });

  it('takes the time zone as an option', () => {
    const t = utc(2026, 10, 24, 23, 30);
    expect(localDate(t, 'Europe/London').day).toBe(25);
    expect(localDate(t, 'America/New_York').day).toBe(24);
    expect(localDate(t, 'UTC').day).toBe(24);
  });
});

describe('periods', () => {
  it('weeks start on Monday and span the clock change correctly', () => {
    const w = periodOf(utc(2026, 10, 25, 12), 'week');
    expect(w.key).toBe('2026-10-19');
    expect(w.days).toBe(7);
    expect(w.start).toBe(utc(2026, 10, 18, 23)); // Mon 00:00 BST
    expect(w.end).toBe(utc(2026, 10, 26)); // next Mon 00:00 GMT
    expect((w.end - w.start) / H).toBe(169);
    const spring = periodOf(utc(2026, 3, 29, 12), 'week');
    expect((spring.end - spring.start) / H).toBe(167);
  });

  it('a week can cross the year; weekStartsOn is configurable', () => {
    const w = periodOf(utc(2027, 1, 2, 10), 'week');
    expect(w.key).toBe('2026-12-28');
    const sunday = periodOf(utc(2027, 1, 2, 10), 'week', { weekStartsOn: 0 });
    expect(sunday.key).toBe('2026-12-27');
  });

  it('months and years have the right lengths, including leap years', () => {
    expect(periodOf(utc(2028, 2, 10), 'month').days).toBe(29);
    expect(periodOf(utc(2027, 2, 10), 'month').days).toBe(28);
    expect(periodOf(utc(2028, 6, 1), 'year').days).toBe(366);
    expect(periodOf(utc(2027, 6, 1), 'year').days).toBe(365);
    const oct = periodOf(utc(2026, 10, 10), 'month');
    expect(oct.key).toBe('2026-10');
    expect(oct.start).toBe(utc(2026, 9, 30, 23)); // 1 Oct 00:00 BST
    expect(oct.end).toBe(utc(2026, 11, 1)); // 1 Nov 00:00 GMT
  });

  it('shifts back and forward across month and year boundaries', () => {
    const jan = periodOf(utc(2027, 1, 15), 'month');
    expect(shiftPeriod(jan, -1).key).toBe('2026-12');
    expect(shiftPeriod(jan, 12).key).toBe('2028-01');
    expect(shiftPeriod(jan, -13).key).toBe('2025-12');
    const week = periodOf(utc(2026, 10, 27), 'week');
    expect(shiftPeriod(week, -1).key).toBe('2026-10-19');
    expect(shiftPeriod(week, 10).key).toBe('2027-01-04');
    expect(shiftPeriod(periodOf(utc(2026, 5, 5), 'year'), -1).key).toBe('2025');
  });
});

describe('aggregation', () => {
  it('assigns walks near midnight to the local month', () => {
    const walks = [
      walk(utc(2026, 8, 31, 22, 30)), // 23:30 BST 31 Aug → August
      walk(utc(2026, 8, 31, 23, 30)), // 00:30 BST 1 Sept → September
      walk(utc(2026, 10, 31, 23, 30)), // 23:30 GMT 31 Oct → October
      walk(utc(2026, 11, 1, 0, 30)), // November
    ];
    const months = aggregateWalks(walks, 'month');
    expect(months.map((m) => [m.key, m.walks])).toEqual([
      ['2026-08', 1],
      ['2026-09', 1],
      ['2026-10', 1],
      ['2026-11', 1],
    ]);
  });

  it('assigns walks near New Year to the local year', () => {
    const walks = [walk(utc(2026, 12, 31, 23, 59)), walk(utc(2027, 1, 1, 0, 1))];
    expect(aggregateWalks(walks, 'year').map((y) => [y.key, y.walks])).toEqual([
      ['2026', 1],
      ['2027', 1],
    ]);
  });

  it('totals and averages steps, distance and time', () => {
    const walks = [
      walk(utc(2026, 10, 26, 7), {
        distanceM: 2000,
        durationSec: 1800,
        movingSec: 1700,
        stepsEst: 2800,
      }),
      walk(utc(2026, 10, 27, 7), {
        distanceM: 4000,
        durationSec: 3000,
        movingSec: 2900,
        stepsEst: 5600,
      }),
      walk(utc(2026, 10, 27, 18), {
        distanceM: 3000,
        durationSec: 2400,
        movingSec: 2300,
        stepsEst: 4200,
      }),
      walk(utc(2026, 11, 3, 7)), // next week
    ];
    const week = periodStats(walks, periodOf(utc(2026, 10, 28), 'week'));
    expect(week.walks).toBe(3);
    expect(week.activeDays).toBe(2);
    expect(week.distanceM).toBe(9000);
    expect(week.durationSec).toBe(7200);
    expect(week.movingSec).toBe(6900);
    expect(week.steps).toBe(12600);
    expect(week.average).toEqual({
      distanceM: 3000,
      durationSec: 2400,
      movingSec: 2300,
      steps: 4200,
    });
    const empty = periodStats(walks, periodOf(utc(2026, 6, 1), 'week'));
    expect(empty.walks).toBe(0);
    expect(empty.average).toEqual({ distanceM: 0, durationSec: 0, movingSec: 0, steps: 0 });
  });

  it('ranks favourite spots by visits and lists new parks in discovery order', () => {
    const walks = [
      walk(utc(2026, 10, 1, 7), { parksPassed: ['a', 'b'], newParks: ['a', 'b'] }),
      walk(utc(2026, 10, 2, 7), { parksPassed: ['b', 'c', 'b'], newParks: ['c'] }),
      walk(utc(2026, 10, 3, 7), { parksPassed: ['b', 'd'], newParks: ['d'] }),
      walk(utc(2026, 10, 4, 7), { parksPassed: ['e', 'f', 'g', 'a'], newParks: ['e', 'f', 'g'] }),
    ];
    const spots = favouriteSpots(walks);
    expect(spots).toHaveLength(5);
    expect(spots[0]).toEqual({ parkId: 'b', visits: 3, lastVisitedAt: utc(2026, 10, 3, 7) });
    expect(spots[1]!.parkId).toBe('a');
    expect(spots.slice(2).map((s) => s.parkId)).toEqual(['e', 'f', 'g']);
    expect(newParksDiscovered([...walks].reverse()).map((p) => p.parkId)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
    ]);
    const month = periodStats(walks, periodOf(utc(2026, 10, 15), 'month'));
    expect(month.newParks).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(month.favouriteSpots[0]!.parkId).toBe('b');
  });
});

describe('walkStreak', () => {
  it('counts consecutive local days across the autumn clock change', () => {
    // 00:30 local on 24, 25 and 26 Oct: 23:30 UTC, 23:30 UTC, 00:30 UTC.
    const walks = [
      walk(utc(2026, 10, 23, 23, 30)),
      walk(utc(2026, 10, 24, 23, 30)),
      walk(utc(2026, 10, 26, 0, 30)),
    ];
    expect(walkStreak(walks, utc(2026, 10, 26, 20)).current).toBe(3);
  });

  it('counts across a leap day and month end', () => {
    const walks = [
      utc(2028, 2, 27, 9),
      utc(2028, 2, 28, 9),
      utc(2028, 2, 29, 9),
      utc(2028, 3, 1, 9),
    ].map((t) => walk(t));
    expect(walkStreak(walks, utc(2028, 3, 1, 20))).toEqual({
      current: 4,
      longest: 4,
      lastWalkDay: '2028-03-01',
    });
  });

  it("is neutral: a day without a walk yet doesn't end the streak", () => {
    const walks = [
      walk(utc(2026, 11, 10, 8)),
      walk(utc(2026, 11, 11, 8)),
      walk(utc(2026, 11, 12, 8)),
    ];
    // Morning of the 13th, no walk yet today: still 3.
    expect(walkStreak(walks, utc(2026, 11, 13, 7)).current).toBe(3);
    // The 14th: the run ended; the longest is remembered.
    expect(walkStreak(walks, utc(2026, 11, 14, 7))).toEqual({
      current: 0,
      longest: 3,
      lastWalkDay: '2026-11-12',
    });
  });

  it('counts two walks on one day once and handles no walks', () => {
    const walks = [
      walk(utc(2026, 11, 10, 8)),
      walk(utc(2026, 11, 10, 18)),
      walk(utc(2026, 11, 11, 8)),
    ];
    expect(walkStreak(walks, utc(2026, 11, 11, 20)).current).toBe(2);
    expect(walkStreak([], utc(2026, 11, 11))).toEqual({
      current: 0,
      longest: 0,
      lastWalkDay: undefined,
    });
  });

  it('uses the given time zone', () => {
    // 23:30 UTC walks are on consecutive London days in winter but would be
    // the next day in Tokyo.
    const walks = [walk(utc(2026, 12, 1, 23, 30)), walk(utc(2026, 12, 2, 23, 30))];
    expect(walkStreak(walks, utc(2026, 12, 2, 23, 45)).current).toBe(2);
    expect(walkStreak(walks, utc(2026, 12, 4, 1), { timeZone: 'Asia/Tokyo' }).current).toBe(2);
    expect(walkStreak(walks, utc(2026, 12, 4, 1)).current).toBe(0);
  });
});
