import { describe, expect, it } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import metricsMd from '../../../docs/metrics.md?raw';
import { rows, useHarness } from './helpers';

useHarness();

/** Every ```sql metric=<name> block in docs/metrics.md. */
function metricQueries(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of metricsMd.matchAll(/```sql metric=(\w+)\n([\s\S]*?)```/g)) out[m[1]!] = m[2]!;
  return out;
}
const run = (name: string) => rows<Record<string, number | string | null>>(metricQueries()[name]!);

// Two weeks: Monday 2026-10-19 .. Sunday 2026-10-25, and Monday 2026-10-26 on.
const W1 = '2026-10-19';
const W2 = '2026-10-26';
type Daily = [day: string, event: string, dim: string, count: number, valueSum: number];

async function seed(daily: Daily[], seen: [day: string, event: string, bucket: number][]) {
  const db = workerEnv.DB;
  await db.batch([
    ...daily.map(([day, event, dim, count, value]) =>
      db
        .prepare(
          'INSERT INTO events_daily (day, event, dim, count, value_sum) VALUES (?1, ?2, ?3, ?4, ?5)',
        )
        .bind(day, event, dim, count, value),
    ),
    ...seen.map(([day, event, bucket]) =>
      db
        .prepare(
          "INSERT OR IGNORE INTO events_seen (day, event, dim, bucket) VALUES (?1, ?2, '', ?3)",
        )
        .bind(day, event, bucket),
    ),
  ]);
}

describe('docs/metrics.md', () => {
  it('has a query for every success metric', () => {
    expect(Object.keys(metricQueries()).sort()).toEqual([
      'fit_proxy',
      'founder_habit',
      'loops_walked',
      'share_rate',
      'speed',
      'weekly_active_installs',
    ]);
  });

  it('returns values on seeded data', async () => {
    await seed(
      [
        // Week 1: 10 sets shown (9 under 10 s, 1 over), 5 walks started, 4 completed, 1 shared.
        [W1, 'loops_shown', '3_<2s', 4, 6000],
        [W1, 'loops_shown', '3_2-5s', 3, 10_500],
        [W1, 'loops_shown', '2_5-10s', 2, 14_000],
        [W1, 'loops_shown', '3_10s+', 1, 12_000],
        ['2026-10-20', 'walk_started', '', 3, 0],
        ['2026-10-22', 'walk_started', '', 2, 0],
        ['2026-10-20', 'walk_completed', '40-60min', 2, 190],
        ['2026-10-22', 'walk_completed', '20-40min', 2, 200],
        ['2026-10-22', 'share_sent', 'graphic', 1, 0],
        // Week 2.
        [W2, 'loops_shown', '3_<2s', 2, 3000],
        [W2, 'walk_started', '', 1, 0],
        [W2, 'walk_completed', '40-60min', 1, 100],
      ],
      [
        // Founder alone on Tuesday, two walkers on Thursday; 3 installs opened the app in week 1.
        ['2026-10-20', 'walk_completed', 17],
        ['2026-10-22', 'walk_completed', 17],
        ['2026-10-22', 'walk_completed', 2000],
        ['2026-10-19', 'app_open', 17],
        ['2026-10-21', 'app_open', 17],
        ['2026-10-21', 'app_open', 300],
        ['2026-10-24', 'app_open', 2000],
        ['2026-10-26', 'app_open', 5],
      ],
    );

    // Week 2 has no walk in events_seen, so it has no row.
    expect(await run('founder_habit')).toEqual([
      { week_start: W1, days_with_a_walk: 2, days_with_one_walker: 1 },
    ]);

    const active = await run('weekly_active_installs');
    expect(active.map((r) => [r.week_start, r.buckets])).toEqual([
      [W1, 3],
      [W2, 1],
    ]);
    // Linear counting: 3 occupied buckets estimate about 3 installs.
    expect(active[0]!.est_installs).toBeGreaterThan(2.9);
    expect(active[0]!.est_installs).toBeLessThan(3.1);

    expect(await run('loops_walked')).toEqual([
      { week_start: W1, loops_shown: 10, walk_started: 5, walk_per_set: 0.5 },
      { week_start: W2, loops_shown: 2, walk_started: 1, walk_per_set: 0.5 },
    ]);

    expect(await run('share_rate')).toEqual([
      { week_start: W1, walk_completed: 4, share_sent: 1, shares_per_walk: 0.25 },
      { week_start: W2, walk_completed: 1, share_sent: 0, shares_per_walk: 0 },
    ]);

    expect(await run('speed')).toEqual([
      { week_start: W1, sets_shown: 10, under_10s: 9, share_under_10s: 0.9, mean_ms: 4250 },
      { week_start: W2, sets_shown: 2, under_10s: 2, share_under_10s: 1, mean_ms: 1500 },
    ]);

    expect(await run('fit_proxy')).toEqual([
      { week_start: W1, walks: 4, mean_pct_of_loop_walked: 97.5 },
      { week_start: W2, walks: 1, mean_pct_of_loop_walked: 100 },
    ]);
  });

  it('returns no rows (not an error) on an empty database', async () => {
    for (const name of Object.keys(metricQueries())) expect(await run(name)).toEqual([]);
  });
});
