# Success metrics: the SQL

Each query answers one row of SPEC §3 from the plain daily tallies
(`events_daily`, migrations `0002_events.sql` and `0008_no_personal_data.sql`).
A test
(`apps/worker/test/metrics.test.ts`) runs every query below on seeded data, so
they stay correct when the schema moves.

Run one against the **local** D1 (never `--remote` without the founder):

```sh
pnpm --filter @offlead/worker exec wrangler d1 execute offlead --local --command "<sql>"
```

## What the counters hold

| Table          | One row per                       | Columns that matter                                 |
| -------------- | --------------------------------- | --------------------------------------------------- |
| `events_daily` | UTC day, event name and dimension | `count`, `value_sum` (divide by `count` for a mean) |

No identifier is sent or kept (decision 67), so the tallies count events, never
people: nothing says how many installs or walkers there were. The daily cron
deletes tallies older than 13 months (decision 52).

What the client sends (`apps/web/src/lib/telemetry`):

| Event            | `dim`                                         | `value`                                |
| ---------------- | --------------------------------------------- | -------------------------------------- |
| `app_open`       | none                                          | none                                   |
| `loops_shown`    | `<loops>_<latency bucket>`, e.g. `3_2-5s`     | latency in ms                          |
| `loop_selected`  | index of the card, `0`, `1`, `2`              | none                                   |
| `walk_started`   | none                                          | none                                   |
| `walk_completed` | walk length: `<5min`, `5-20min`, ... `90+min` | whole % of the loop walked (0 if none) |
| `share_sent`     | card style: `graphic` or `photo`              | none                                   |
| `offlead_report` | none                                          | none                                   |

**Weeks.** The queries use Monday weeks, Monday 00:00 UTC to Sunday
(`date(day, '-6 days', 'weekday 1')`).

## Founder habit

_Target: the founder walks an Offlead loop on at least 5 days a week for 4 weeks
in the first month._

The tallies count walks, not walkers, so no row says "the founder". While he is
the only walker a day with a walk is his. After friends join, read his own
streak in the app's Walks tab instead.

```sql metric=founder_habit
SELECT date(day, '-6 days', 'weekday 1') AS week_start,
       COUNT(DISTINCT day)               AS days_with_a_walk,
       SUM(count)                        AS walks
FROM events_daily
WHERE event = 'walk_completed' AND count > 0
GROUP BY week_start
ORDER BY week_start;
```

Hit the target when `days_with_a_walk >= 5` in 4 weeks, while he is alone.

## Friends: weekly app opens

_Target: at least 3 friends active weekly within 3 months (so 4 people
including the founder)._

The server cannot count people (decision 67): ask the friends. The tallies show
whether use is growing: app opens a week, and on how many days.

```sql metric=weekly_app_opens
SELECT date(day, '-6 days', 'weekday 1') AS week_start,
       SUM(count)                        AS app_opens,
       COUNT(DISTINCT day)               AS days_with_an_open
FROM events_daily
WHERE event = 'app_open'
GROUP BY week_start
ORDER BY week_start;
```

## Loops walked

_Target: at least 40% of shown loop sets lead to a walk._ A shuffle shows a new
set, so it counts as one more `loops_shown`.

```sql metric=loops_walked
SELECT week_start,
       loops_shown,
       walk_started,
       ROUND(1.0 * walk_started / loops_shown, 3) AS walk_per_set
FROM (
  SELECT date(day, '-6 days', 'weekday 1')                           AS week_start,
         SUM(CASE WHEN event = 'loops_shown'  THEN count ELSE 0 END) AS loops_shown,
         SUM(CASE WHEN event = 'walk_started' THEN count ELSE 0 END) AS walk_started
  FROM events_daily
  WHERE event IN ('loops_shown', 'walk_started')
  GROUP BY week_start
)
WHERE loops_shown > 0
ORDER BY week_start;
```

## Share rate

_Target: at least 1 in 10 completed walks shared._

```sql metric=share_rate
SELECT week_start,
       walk_completed,
       share_sent,
       ROUND(1.0 * share_sent / walk_completed, 3) AS shares_per_walk
FROM (
  SELECT date(day, '-6 days', 'weekday 1')                              AS week_start,
         SUM(CASE WHEN event = 'walk_completed' THEN count ELSE 0 END)  AS walk_completed,
         SUM(CASE WHEN event = 'share_sent'     THEN count ELSE 0 END)  AS share_sent
  FROM events_daily
  WHERE event IN ('walk_completed', 'share_sent')
  GROUP BY week_start
)
WHERE walk_completed > 0
ORDER BY week_start;
```

## Speed

_Target: loops on screen in under 10 s at p90 (4G)._ Counters can't store a
distribution, so the client puts the latency in a bucket (`<2s`, `2-5s`,
`5-10s`, `10s+`) inside `loops_shown`'s dimension. **p90 is under 10 s exactly
when `share_under_10s >= 0.9`.** The counters don't know the network, so this
is across all connections; the 4G figure comes from the device rig.

```sql metric=speed
SELECT week_start,
       SUM(count)                                                         AS sets_shown,
       SUM(CASE WHEN bucket <> '10s+' THEN count ELSE 0 END)              AS under_10s,
       ROUND(1.0 * SUM(CASE WHEN bucket <> '10s+' THEN count ELSE 0 END) / SUM(count), 3)
                                                                          AS share_under_10s,
       ROUND(SUM(value_sum) / SUM(count))                                 AS mean_ms
FROM (
  SELECT date(day, '-6 days', 'weekday 1')       AS week_start,
         substr(dim, instr(dim, '_') + 1)        AS bucket,
         count,
         value_sum
  FROM events_daily
  WHERE event = 'loops_shown'
)
GROUP BY week_start
ORDER BY week_start;
```

## Fit

_Target: at least 90% of shown loops within ±10% of the target time when
walked._ The per-walk comparison of recorded time with target time stays on the
device (privacy), so the counters give a proxy: the **mean share of the loop
walked** (`walk_completed.value`). A mean near 100 says walks match their loops;
the exact ±10% check is made with the recorded real walks (T14 checklist).

```sql metric=fit_proxy
SELECT date(day, '-6 days', 'weekday 1')   AS week_start,
       SUM(count)                          AS walks,
       ROUND(SUM(value_sum) / SUM(count), 1) AS mean_pct_of_loop_walked
FROM events_daily
WHERE event = 'walk_completed'
GROUP BY week_start
ORDER BY week_start;
```

## 1-year goal

Open question for the founder (SPEC §16). Nothing to measure yet.
