# PARKS: loading the parks table into the production D1

**Branch:** `task/parks-d1-load`. **Status:** built and tested against local
D1 only. Nothing has run against production. The orchestrator runs the first
remote batch after review.

**Update (Worker review leftovers):** migration 0007 dropped `parks_position`,
so a new park now costs **2** rows written, not 3, and `D1_WRITES_PER_ROW` is
2. The figures below are restated at 2. The "Local test" section at the end
is the record of a run made at 3 a park, before 0007, and is left as it was.

## The problem

- The production `parks` table is empty. `POST /reports` accepts only a
  `park_id` found there, so today every off-lead answer gets a 404. The client
  shows its "couldn't send" state and keeps asking.
- The plan's risk: London alone is 68k parks, and a whole-GB load is far over
  D1 Free's 100k rows written a day. The app's own limit counters also write
  to D1, so a bulk load must never take the app down.

## Decision: an incremental D1 load of the parks the app can report on

**What gets loaded.** Only the parks a report can be about:
**named OSM** areas of kind `park`, `common`, `dog_park`,
`recreation_ground` or `nature_reserve`.

- The app gets a walk's park ids from the basemap's named park labels
  (`parkIdFromFeatureId` in `packages/core/src/areaContext.ts`). These are
  always `osm:` ids of named areas.
- `os:` ids, grass, woods, forests and unnamed areas can never reach
  `POST /reports`, so loading them would only use up writes.
- The pipeline's names are a superset of the basemap's: an unnamed OSM park
  takes its OS site's name. So the filter doesn't drop any park the app can
  report on, apart from the edge cases under "Limits".

**Counts.** These come from the GB build: OSM 2026-10-25, OS Greenspace
2026-04, `pipeline/out/work/gb/green.geojsonseq`.

|                                      | Parks     | Worst-case D1 rows written | Days at the default budget (10k) | Days at 40k (`--reserve 50000 --max-writes 40000`) |
| ------------------------------------ | --------- | -------------------------- | -------------------------------- | -------------------------------------------------- |
| **GB, reportable (what we load)**    | 25,893    | 51,786                     | **6**                            | **2**                                              |
| London bbox, reportable              | 3,212     | 6,424                      | 1                                | 1                                                  |
| London bbox, every green feature     | 68,428    | 136,856                    | 14                               | 4                                                  |
| GB, every green feature (not loaded) | 1,412,822 | 2,825,644                  | 283                              | 71                                                 |

The full breakdown by source, kind and name is in `gb-counts.txt`. It holds
counts only.

**Why D1 and not a static file on R2:**

1. **The Worker looks parks up by id alone.** The client never sends a
   position. `SELECT lat, lng FROM parks WHERE park_id = ?` reads 1 row.
   - A tile-keyed static file can't answer "does `osm:w123` exist" without
     an id-to-tile index, so it would need a second, id-sharded file.
   - On a cache miss, each report would also be an R2 read. That shares the
     3,000-a-day R2 budget with the map's pins, and fails closed.
2. **The static route is off in production.** `/data` serves only when
   `DATA_SERVING=on` (production ships `off`), and publishing to R2 needs the
   owner's OK. Reports would depend on both. The D1 path depends on neither.
3. **The filter shrinks the problem 55 times,** from 1.41M rows to 25.9k. The
   whole GB set then takes 6 days within the strict budget, or 2 days on the
   pre-launch budget.
4. **Nothing else changes.** There is no migration, no Worker or client
   change and no new R2 object. The schema (0004) and the queries (0006)
   stay as they are.
5. **Weekly changes are small.** The local test's diff was 73 rows out of
   3,174. A GB week should be hundreds of rows, a few hundred to a few
   thousand writes, so one run.

## What a park costs in D1 writes (measured)

`apps/worker/test/parks-load.test.ts` runs the loader's real SQL against the
local D1 (workerd). The fixture is synthetic parks, emitted by
`pipeline/lib/parks-d1.fixture.ts`. `parks-d1.test.ts` checks that it still
matches the library.

| Statement                                                        | Rows written per park                                       |
| ---------------------------------------------------------------- | ----------------------------------------------------------- |
| New park (the row and its primary-key index)                     | **2** (3 before 0007, with `parks_position`)                |
| Same park again (a resumed or repeated batch)                    | **0** (the upsert's `WHERE` skips unchanged rows)           |
| Moved or renamed                                                 | 1                                                           |
| Delete                                                           | 1 (the loader charges 2)                                    |
| `INSERT OR REPLACE` (the old exporter's SQL, not used for loads) | 2 or more, every time, because it deletes and inserts again |

The loader charges **2 per row before it runs** (`D1_WRITES_PER_ROW`). That is the worst case, so a
run never writes more than it planned.

## The budget: why it can't take the app down

The Worker review (`docs/reviews/2026-10-28-worker-core.md`, must-fix 2) found
two things. Any D1 write failure stopped all routing for the day, and the
app's own caps can use about 86.6k to 87.4k of D1's 100k free writes a day.
(Routing is being changed to fail open in a separate task.) So the loader
has three limits, and the smallest one wins:

- **`--max-writes`, default 10,000** worst-case rows written per run (5,000
  parks). It can be set up to 60,000. This is the margin the app's caps leave,
  so it is also the most a load should write on a day of full traffic.
- **The 60k ceiling.** Rows written in the last 24 h, plus the loader's own
  charges today, plus this run must stay **at or under 60,000**. No flag
  lifts it (`LOAD_CEILING`). If the day's usage is already near or over 60k,
  the run applies nothing and exits 2.
- **`--reserve`, default 90,000.**
  - This is left to the app, so the run fits into 100,000 − reserve − usage.
  - `apps/worker/test/spend.test.ts` fails if the endpoints' global caps
    add up to more than 90k. So with the defaults, even an attacker hitting
    every cap on the same day can't push D1 past 100k.
  - The loader refuses a reserve under 20,000.

**The day's usage is read before any write.**

- It comes from `wrangler d1 info offlead --env production --json`.
  Wrangler gets `rows_written_24h` from Cloudflare's GraphQL
  `d1AnalyticsAdaptiveGroups` `sum.rowsWritten`, over the last 24 hourly
  buckets. That is read-only.
- The window covers all of today since 00:00 UTC, so it can't undercount.
  Just after midnight it also includes yesterday evening, which only makes it
  more cautious.
- The loader's own charges today are added on top. That counts them twice on
  purpose, because analytics lag.
- **If `d1 info` fails, the loader refuses (fails closed).**
  - The fallback is to read "Rows written" for the last 24 h in the dashboard
    and pass `--writes-used-today N`.
  - If you can't read it at all, the rule is: run after 00:30 UTC, at most
    10k (the default).

**What the defaults give:**

- Budget = min(10,000, 100,000 − 90,000 − used, 60,000 − used). With no
  traffic that is **10,000 a day: 10 batches, 5,000 parks**. GB takes **6
  days**.
- To go faster while there is no traffic: `--reserve 50000 --max-writes
40000` gives 40k a day, so GB takes 2 days. That still stops at 60k in
  total for the day.
  - The trade-off: until routing fails open, every app cap being hit on the
    same day could then run D1 out of writes, and routing would stop until
    00:00 UTC. Nothing is billed: D1 Free stops, it doesn't bill.
- **Reads:** an upsert reads about 1 row per park, so about 26k for GB.
  That is nothing against the 5M a day.

## How to run it

These commands run from the main checkout, after the merge. They need
`pipeline/out/work/gb/green.geojsonseq` from `pnpm pipeline:build`.
`--manifest` paths are relative to `pipeline/`.

```sh
# 1. Emit the batches (prints counts only; files are git-ignored)
pnpm --filter @offlead/pipeline parks:batches -- --country gb
#    → out/parks-d1/gb/<id>/manifest.json, rows.ndjson, batch-0001.sql … batch-0052.sql

# 2. Rehearse on the local D1
pnpm --filter @offlead/worker db:migrate:local
pnpm --filter @offlead/pipeline parks:load -- --manifest out/parks-d1/gb/<id>/manifest.json --local --max-writes 60000

# 3. Production: dry run (counts only, makes no calls), then the real run, once a day
pnpm --filter @offlead/pipeline parks:load -- --manifest out/parks-d1/gb/<id>/manifest.json \
  --remote --i-understand-this-writes-to-production --dry-run
pnpm --filter @offlead/pipeline parks:load -- --manifest out/parks-d1/gb/<id>/manifest.json \
  --remote --i-understand-this-writes-to-production
#    (add --reserve 50000 --max-writes 40000 for 40k a day while there is no traffic)
```

- **Remote runs** use `wrangler d1 execute offlead --remote --env production
--command <batch>`. That is D1's query API, the same path as normal
  queries.
  - They never use `--file`. `--file` uploads an import, and D1 is
    "unavailable to serve queries" while it runs.
  - Each batch is 500 parks in 5 statements of 100 (about 10 KB each, under
    D1's 100 KB limit).
- **Progress** is in `pipeline/out/parks-d1/load-state.json` (git-ignored),
  per target. Wrangler's output goes to `load-<day>.log` next to it, because
  it contains the SQL. The console shows counts only.
- **Resuming** is re-running the same command. A batch is marked done only
  after wrangler exits 0. A batch that failed halfway is safe to apply again.
- **Safety checks:**
  - **The production flag.** `--remote` is refused without
    `--i-understand-this-writes-to-production`, even with `--dry-run`.
  - **Batch hashes.** Every batch file's sha256 is checked against the
    manifest before it runs.
  - **A lock file.** It stops two loaders running at once.
  - **Exit 2** when today's budget is smaller than one batch, for example
    when the day is already near 60k.

## Weekly updates: load only what changed

1. The weekly pipeline build writes a new `green.geojsonseq`.
2. Diff it against the build the target last finished loading:
   `parks:batches -- --country gb --since out/parks-d1/gb/<last id>/manifest.json`.
   - The diff holds new and changed parks as upserts, and parks that have
     gone as deletes.
   - It **refuses more than 5% deletes** without `--allow-mass-delete`, which
     catches a broken source or filter.
3. Load it with `parks:load` as above. That is usually one run of a few
   hundred writes.
   - The loader **refuses a diff that isn't built on the snapshot this target
     last finished.** The state records each completed manifest's snapshot
     hash.

**Notes on weekly updates:**

- **Deleting a park** only stops new reports for it. Its `park_scores` row
  and reports stay, and they keep their own position (0006).
- **If the base snapshot is lost,** load a full manifest again.
  - Unchanged parks write 0 rows, but the loader still budgets the worst
    case, so it takes as many days as the first load.
  - A full manifest has no deletes. Parks that have gone stay in the table,
    which does no harm.
- **Automated since 2026-10-30** (decision 56): the `parks` job of
  `dog-data.yml` keeps the state and the base snapshot as a 90-day
  artifact (`parks-state`), finishes a part-loaded manifest before building
  the next diff, and loads with `--max-writes 8000`. It runs once the
  owner's `production` token is set. Details: `docs/runbook.md`, "Weekly
  parks refresh (CI)".

## Local test (`local-load.txt`)

The test ran local only (`--local --persist-to` scratch folders), on real
pipeline data. `local-load.txt` shows each table as a count plus a sha256,
with no positions or names.

1. **Emit:** GB 25,893 parks in 52 batches. London 3,212. London-sized (every
   green feature in the London bbox) 68,428 in 137 batches.
2. **Refusals:** `--remote` without the flag is refused, exit 1, before any
   call.
3. **Remote dry runs of GB:**
   - The default budget is 10,000, so 6 batches (9,000 writes) a day and 9
     runs in all.
   - With 55,000 already written and the loosest flags, the 60k ceiling cuts
     the run to 5,000.
4. **London, reportable parks, default budget:** all 7 batches in one run
   (3,212 rows, at most 9,636 writes). A second run has nothing to do.
5. **Idempotent:** applying every batch again with a fresh state leaves the
   table hash unchanged.
6. **London-sized, 68,428 rows at 40,000 writes a run:** 13,000 rows a run
   over 6 runs, resuming each time. The 7th run has nothing to do. Every id
   is distinct.
7. **Tampered batch:** the run stops at it with exit 1, after 2 batches.
   Fixing the file and re-running resumes at batch 3, and the end table
   matches step 4.
8. **Weekly diff on a synthetic "next week"** (some parks removed, some
   renamed, 5 added):
   - The diff is 32 upserts plus 41 deletes, 219 writes at most.
   - It is refused on a target that never finished week A.
   - After week A, it gives **the same table hash as a fresh full load of
     week B**.

**Unit tests:**

- `pipeline/lib/parks-d1.test.ts` checks the SQL against the real 0004 schema
  in `node:sqlite`. It covers repeat, update, injection, and that diff then
  load equals a fresh load.
- `pipeline/lib/parks-load.test.ts` covers argument refusals, the budget
  (including the 60k ceiling), resume, base checks and days.

## Migrations

**None needed, and none added by this task.** (0007, by the Worker review,
drops `parks_position`; apply it before the first remote batch.)

- **Optional, approval-first, not written:** `DROP INDEX parks_position`.
  - Nothing has queried it since 0006: `/park-scores` reads
    `park_scores (lat, lng)`.
  - Dropping it makes a new park cost 2 writes instead of 3, a third fewer.
    GB would then take 6 days instead of 9 at the strict budget.
  - It is only worth doing if loading every green feature is ever wanted.
  - **Done since:** migration 0007 drops it (Worker review S5), and the loader
    charges 2.
- **The schema has no size column, and none is added.** Nothing reads a
  park's size from D1 (the off-lead estimate takes area from the tiles).
  Adding one would be a migration with no reader.

## Limits and follow-ups

- **Gardens (fixed).** The pipeline now extracts public `leisure=garden`
  (kind `garden`, id scheme unchanged) and `garden` is in `REPORTABLE_KINDS`.
  Excluded: `access=private|no`, `garden:type=residential|private`, building
  or `landuse=residential` gardens, and gardens under 400 m2. The summary
  question also only asks about `osm:` ids. Counted separately as
  `green_garden`. On a London bbox extract: 31,349 tagged gardens, 1,734 kept,
  422 of them named (reportable).
- **Data freshness.**
  - A park added to OSM after the pipeline's snapshot 404s until the next
    weekly load.
  - A basemap name that the pipeline doesn't see (`name` missing but
    `name:latin` set) is skipped by the "named" filter. This is rare.
- **The 24 h analytics window is rolling,** so it can include yesterday
  evening's writes. That is conservative.
- **`parks-export.ts`** (the old one-file exporter) is still used for the
  Worker's test fixture. Its `INSERT OR REPLACE` rewrites every park it
  meets, even an unchanged one, so use it for local fixtures only.
