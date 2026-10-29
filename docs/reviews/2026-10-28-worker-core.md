# Review: Worker and core on `main`, 2026-10-28

Read-only review of what was merged today without a code review.

- **Scope:** `apps/worker/src/**`, `apps/worker/migrations/**`,
  `apps/worker/wrangler.toml`, `packages/core/src/**` (mostly `scoring.ts`,
  `shape.ts`, `offLead.ts`, `api.ts`, `summary.ts`).
- **Base:** the brief named `a3f7605`, which doesn't exist in this repository.
  I used `f39d431` (the last commit before 2026-10-28) and reviewed
  `f39d431..8921375` plus the current files.
- **Tests:** `pnpm --filter @offlead/worker test` passes 613 (1 skipped).
  `pnpm --filter @offlead/core test` passes 355 (1 skipped).
- **Measured:** a throwaway probe against the local D1 (not committed)
  confirmed the spend audit's write costs. A new counter row is 3 rows
  written, an increment 1, and a delete 1 per row (counters, guards, reports
  and `events_seen`).
- **Not checked:** nothing ran against Cloudflare. The claims about
  `*.workers.dev`, D1 Time Travel and D1's behaviour past its daily limit come
  from Cloudflare's docs and need checking on the real account.

**Update (decision 67, 2026-10-29):** `/geocode`, `/route-home`, the per-address and per-install limits, `report_guards` and `events_seen` no longer exist. Findings about them are kept as history; the status column says where decision 67 supersedes a fix.

**Counts:** 2 must-fix, 7 should-fix, 10 nits.

## Status (2026-10-28)

The first batch was fixed on `fix/worker-review` and merged to `main`. The
leftovers, the rows below that name `fix/worker-review-leftovers`, are on that
branch, not merged. Nothing is deployed. Migration 0007 is
written and tested locally only; it needs the founder's approval before it
is applied to the real D1.

| Finding            | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Commit               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| M1                 | **Fixed; superseded by 67** (the per-address share is gone, only global caps remain). A 5% daily share per address of every global cap (`IP_DAILY_SHARE`); loops, route-home and events charged the rows they write; caps resized (89,600 rows planned); cron logs cap use and flags 50%; single-address case in `spend.md`. Optional request id in the install row: **left undone on purpose** (see M1; leftovers)                                                                                                               | `ddf163f`            |
| M2                 | **Fixed.** ORS and GraphHopper budgets fail open on D1 errors or no `LIMITS_SECRET` (20 and 240 calls a minute per isolate); `GRAPHHOPPER_METERED=true` fails closed; R2 stays closed; parks-load ceiling in the runbook. Loader upsert (`pipeline/`): **fixed** on `fix/worker-review-leftovers`: the upsert, 2 writes a park, a stop if D1 writes more than charged, docs restated at 2 (`0394fe3`)                                                                                                                             | `9951142`            |
| S1                 | **Fixed**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `bd1fcc0`            |
| S2                 | **Fixed** (docs): runbook day-1 check for `/loops` and `/data`; spend.md note. The check itself needs production                                                                                                                                                                                                                                                                                                                                                                                                                  | `58a3b58`            |
| S3                 | **Fixed** in `privacy.md` and Worker comments (`58a3b58`). **The `/privacy` page is fixed too** (leftovers): a "Backups of our database" section, and every "deleted" claim says backups keep it 7 more days                                                                                                                                                                                                                                                                                                                      | `58a3b58`, `3252d52` |
| S4                 | **Fixed, differently; superseded by 67** (no per-IP counter now). `PARK_SCORES_MIN_ROWS` 1,000 → 400 (3,000 calls a day, as many as the loops cap serves); the global is charged once, after the query. The per-IP counter stays, because it is the M1 share: 5 rows a call at worst, not 1                                                                                                                                                                                                                                       | `ddf163f`            |
| S5                 | **Fixed:** migration 0007 drops `parks_position`; comment in `reports.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `58a3b58`            |
| S6                 | **Fixed:** position update in the report batch; 0007 backfill                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `58a3b58`            |
| S7                 | **Fixed:** digits only, `bad_cap_setting` logged; `retentionDays` too                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `ddf163f`            |
| N1, N2             | **Fixed**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `9951142`, `ddf163f` |
| N3                 | **Fixed.** `SpendEnv` folded into `Env`; scopes typed `CappedScope` (`9951142`, `ddf163f`). **Splitting `limits.ts` done** (leftovers): `limits/{counters,budgets,routers,requestId,killSwitch}.ts` behind an `index.ts`                                                                                                                                                                                                                                                                                                          | `e9a9d41`            |
| N4                 | **Fixed**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `bd1fcc0`            |
| N10                | **Fixed:** `pruneExpired` returns the count or -1, in the cron log                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `ddf163f`            |
| N5, N6, N7, N8, N9 | **N5, N6: deferred on purpose**, both change behaviour (N5 makes the breaker trip on 429 and 5xx; N6 stops reading the ORS cache for seeds it will not call, so fewer cached loops come back). **N7 fixed** (leftovers): `areaAt` skips the ring test when a part can improve neither area nor dog-park state, same results. **N8 fixed** by the comment: the 240 m (`max + 2 * DETOUR_SEARCH_M`) is what the code does. **N9 fixed**: `mvt.ts` is out of the `@offlead/core` barrel, and web fixtures import `@offlead/core/mvt` | `a63c908`            |

## Must-fix

### M1. One address, or about 100 walkers, can stop loops for everyone until 00:00 UTC

- **Where:** `apps/worker/src/limits.ts:15` (`loopsPerHourIp: 120`), `:58-59`
  (`loopsDailyBudget: 1_500`, `routeHomeDailyBudget: 600`), and
  `consumeSubjects` at `:340-401`.
- **What's wrong:** the global daily caps have no per-IP daily share. ORS has
  one (`orsDailyIpShare`), but these caps don't.
  - The per-IP limit is hourly: 120 loads an hour is 2,880 a day, almost twice
    the global 1,500.
  - Install hashes are chosen by the client, so the 30-an-hour install limit
    doesn't bind an attacker.
  - The cap is also sized for the worst case of 15 rows per load (fresh IP,
    fresh install, new request-id row). The audit's "realistic use" is 6 to 20
    loads a day per walker, so 1,500 loads covers only 75 to 250 walkers.
- **Failure scenarios:**
  - **A script from one IPv4 address.** It sends 2 loads a minute with random
    install hashes, under the 9-a-minute binding. After about 12.5 hours,
    `loops:<day>` reaches 1,500 and every `/loops` call in the world gets a 429
    with `Retry-After` until midnight UTC.
  - **`/route-home`** works the same way: 60 an hour from one address reaches
    the 600 cap in 10 hours, so "Find a way home" is gone for the evening.
  - **Normal growth** does it too. On a good launch day with 150 walkers at 10
    loads each, the cap is spent by mid-afternoon.
  - Smaller caps fall to a few addresses:
    - `/park-scores`: 300 a day per IP against 1,200, so 4 addresses.
    - `/events`: about 5,180 units a day per IP against 15,000, so 3
      addresses.
    - `/data`: 300 a day per IP against 3,000, so 10 addresses.
- **Status:** fixed (`ddf163f`). See the Status table.
- **Optional request id in the install row: not done, on purpose.** It needs
  a migration (0008, which needs the founder's approval), and it is not small
  or safe:
  - `limit_counters` has no spare column, so the row would need `request_id`,
    `uses` and expiry columns, and `CONSUME_SQL` (the hot statement every
    limit shares) and the follow-up claim would change.
  - One install row holds one id, but a walker can have a load and a shuffle
    in flight at once. The second would overwrite the first, so its follow-ups
    would be charged as new loads. Without an install hash (the field is
    optional) there is no install row at all.
  - It would save 4 of the 15 worst-case rows, for a first load from a fresh
    install only. A returning walker's load is already about 10.

  Revisit if real use shows request-id rows dominating the write budget.

- **Fix:** the founder decides the product side, but the code should not allow
  this.
  1. Give `loops` and `route-home` a per-IP daily share of the global cap,
     gated the way `reserveOrsCalls` does. For example, at most 5% of the cap
     per address per day. Do the same for `park-scores`, `events` and
     `data-r2`, where the per-IP limit is a large fraction of the cap.
  2. Charge the loops cap in rows actually written, not in loads:
     - sum `meta.rows_written` of the counter statements, as reports and
       events already budget in rows;
     - a returning walker's load then costs about 3 rows (the IP, install
       and global increments), plus the request-id row, instead of 15;
     - the same 22,500-row budget then serves several times more real loads
       than attacker loads.
     - Optionally, keep the request id in the install's hourly row instead of
       its own row. It costs 4 of the 15 rows and needs a column, so a
       migration.
  3. Alert at 50% of each global counter. A daily read of `limit_counters`
     from the cron, logged, is enough to start.
  4. Add the single-address case to `docs/audits/spend.md`. The audit only
     analyses the distributed attacker.

### M2. Router budgets fail closed on any D1 error, so a D1 write outage stops all routing, although neither router can bill

- **Status:** fixed (`9951142`); the loader upsert and its docs are done too (`0394fe3`).
- **Where:** `apps/worker/src/limits.ts:204-207`, `:472-475` and `:480`
  (`reserveOrsCalls`), `:504-513` (`reserveGraphHopperCalls`); used in
  `loops.ts:265-271` and `routehome.ts:100-106`.
- **What's wrong:** the comment says the ORS budget fails closed because "it
  is what protects a metered key". The ORS key isn't metered.
  `docs/audits/spend.md:25` says "no payment method, quota refusals only".
  The GraphHopper host isn't chosen, and on a fixed-price host the budget only
  spreads load. So failing closed protects no money. It turns any D1 write
  failure into "routing is busy":
  - D1's free 100k rows written a day;
  - a D1 incident;
  - a missing `LIMITS_SECRET`, which refuses all ORS calls.
- **Failure scenario:** the parks load (`task/parks-d1-load`).
  - `pipeline/parks-export.ts:17-18` says to split a whole-GB export and "load
    it over several days" against the 100,000-rows-a-day limit.
  - Each park costs 3 rows: the row, the primary-key index and the unused
    `parks_position`. `INSERT OR REPLACE` (`pipeline/lib/parks-sql.ts:56-59`)
    rewrites every row, even an unchanged one.
  - A chunk sized to the limit, plus the day's traffic, passes 100k. D1
    refuses writes, every `INSERT … RETURNING` in `consume` throws, and both
    reservations answer "not allowed".
  - `/loops` and `/route-home` then answer 503 to everyone until 00:00 UTC.
    Reports and events answer 500.
  - Only 10k rows are left after `D1_WRITE_PLAN` (`limits.ts:91`), and the
    loader doesn't know that.
- **Fix:**
  1. ORS: fail open when the counter can't be read (D1 error or no
     `LIMITS_SECRET`), with a small per-isolate in-memory cap, for example 20
     calls a minute. ORS enforces its own 2,000 a day at $0.
  2. GraphHopper: make the fail mode a setting (`GRAPHHOPPER_METERED=true`
     fails closed) and default to open while the host is fixed-price or not
     chosen. Log `limits_unavailable` either way.
  3. Parks load:
     - drop `parks_position` (S5);
     - emit an upsert that writes nothing for an unchanged park:
       `INSERT … ON CONFLICT(park_id) DO UPDATE SET … WHERE lat IS NOT excluded.lat OR lng IS NOT excluded.lng OR name IS NOT excluded.name`;
     - document a per-day ceiling in the loader and the runbook (the 10k
       margin, or lower the other caps with the Worker variables on load days).

## Should-fix

### S1. A loop pushed out of the window by a cut detour gets the wrong shortfall message

- **Status:** fixed (`bd1fcc0`).
- **Where:** `packages/core/src/scoring.ts:514-520` (`trimmedOutOfWindow`),
  and the detail text at `:566`.
- **What's wrong:** C8 cuts detours as well as spurs, but the function still
  tests `loop.spurs.length > 0`. A loop that was in the ±10% window before
  trimming and fell out only because a detour (up to 200 m, or 600 m for a
  lollipop) was cut isn't counted. So `counts.trimmedOutOfWindow` and the
  `shortened_by_trim` shortfall miss it.
- **Failure scenario:** a 20-minute target of 1,440 m. A 1,450 m loop (in the
  window) loses a 180 m detour and becomes 1,270 m, which is −12%, out of the
  window. It had no spurs, so it isn't counted as trimmed out. If that happens
  to every loop, the user sees "none in window" instead of "shortened by
  trim". The drop detail also says "before cutting spurs".
- **Fix:** test `(loop.spurs.length > 0 || loop.detours.length > 0)`, and say
  "before cutting spurs and detours". Add a test with a detour-only loop.

### S2. Production is on `*.workers.dev`, where the Cache API may do nothing

- **Status:** fixed in the runbook (`58a3b58`); the check runs on production.
- **Where:** `apps/worker/src/cache.ts:40-56` (loop candidates),
  `geocode.ts:50-81` (postcodes), `data.ts:80-98` and `:208-268` (dog-data
  ranges and meta); `docs/runbook.md:202`.
- **What's wrong:** as far as I know, Cloudflare's "How the cache works" page
  says Cache API operations on `*.workers.dev` deployments have no effect.
  `docs/audits/spend.md:135-137` says the docs are silent, and it considers
  only `/data`.
- **Failure scenario:** if it's a no-op:
  - Every load and shuffle is a full GraphHopper fan-out. The "a fresh request
    is deterministic and so cacheable" design (`loops.ts:53-56`) buys nothing.
  - Every postcode lookup is a miss charged to `geocode` (600 a day for
    everyone).
  - Once dog data is on, every range read is an R2 read. With tens of ranges
    a map pan, the 3,000-a-day budget lasts about 100 sessions.
  - It's still $0, but it's another way to hit a cap early (M1).
- **Fix:** run the runbook's `X-Offlead-Cache` check on day 1, and add a
  similar check for `/loops` (`cached: true` on a repeat). If it's a no-op,
  move the Worker to a custom-domain route before turning `DATA_SERVING` on.

### S3. The privacy claims ignore D1 Time Travel

- **Status:** fixed in `privacy.md` (`58a3b58`) and on the `/privacy` page (`3252d52`).
- **Where:** `apps/worker/src/reports.ts:33-38`,
  `migrations/0005_report_guards.sql:1-9`, `retention.ts:27-39`,
  `docs/audits/privacy.md:111-112` and `:191`, and `/privacy`.
- **What's wrong:** D1 keeps point-in-time recovery: 7 days on the free plan,
  30 on paid, and it can't be turned off. So these stay restorable by the
  account owner for 7 days:
  - the rows the cron deletes (`report_guards`, `events_seen`, reports past
    90 days);
  - the HMAC columns that 0005 dropped.

  The docs and the policy say the guards live "until the next daily cron" and
  that reports are anonymous after their day.

- **Failure scenario:** a subject-access or erasure request, or an ICO
  question, asks whether report data can be linked to an IP after the day.
  The honest answer is "for 7 more days, from backups", and the published
  policy says otherwise.
- **Fix:** state the Time Travel window in `privacy.md` and the `/privacy`
  page ("deleted, and gone from backups after 7 days"). Apply the same wording
  to every "deleted by the cron" claim. No code change is needed.

### S4. Park scores run out before loops do

- **Status:** fixed differently (`ddf163f`): minimum 400, per-IP counter kept as the M1 share.
- **Where:** `apps/worker/src/limits.ts:71` (`parkScoresDailyRows: 1_200_000`),
  `:87` (`PARK_SCORES_MIN_ROWS = 1_000`); `reports.ts:216`.
- **What's wrong:** the client makes one `/park-scores` call per load
  (`apps/web/src/features/loops/parkScores.ts:89-105`). The cap allows 1,200
  calls a day against 1,500 loads. Since 0006, a call reads far fewer than
  1,000 rows (the test bounds it at 2 per scored park in the band). So the
  1,000-row minimum mostly serves to cap writes at 6 rows a call.
- **Failure scenario:** on a busy day, from about the 1,200th load, every
  card silently goes back to "Estimate". The client swallows the 429, so
  nobody notices that reports stopped showing.
- **Fix:** drop the per-IP D1 counter for this route. The `park-scores` key
  on `API_LIMITER` already limits a burst, and reads are cheap. That leaves 1
  write a call plus a rare top-up. Then lower `PARK_SCORES_MIN_ROWS` to a
  measured figure, for example 300. That gives 4,000 calls a day for about
  4,000 rows written, against 1,200 calls and 7,200 rows today. Update `WRITES_PER_UNIT.parkScoresPerCall` and the spend audit together.

### S5. `parks_position` is dead weight since 0006 (needs migration 0007)

- **Status:** fixed by migration 0007 (`58a3b58`).
- **Where:** `migrations/0004_parks.sql:17-18`; the only query on `parks` is
  `reports.ts:79` (by primary key).
- **What's wrong:** after 0006, `GET /park-scores` reads only `park_scores`.
  The `(lat, lng)` index on `parks` serves nothing, but every park inserted or
  replaced writes it.
- **Failure scenario:** a 30k-park load is 90k rows written instead of 60k.
  Together with M2, that's what ends the day's routing.
- **Fix:** add `0007_drop_parks_position.sql`
  (`DROP INDEX IF EXISTS parks_position;`) and update the comment in
  `reports.ts:171-175`. Also consider the loader upsert in M2.

### S6. `park_scores.lat/lng` are written once and never fixed

- **Status:** fixed (`58a3b58`).
- **Where:** `apps/worker/src/reports.ts:112-122`;
  `migrations/0006_park_scores_position.sql:16-18`.
- **What's wrong:** the `ON CONFLICT … DO UPDATE` changes only the counts. A
  row that the 0006 backfill left `NULL` stays invisible to `/park-scores`
  forever, because `BETWEEN` never matches `NULL`. That happens when the park
  wasn't in `parks` at migration time. A park whose position the weekly
  pipeline moves keeps its old position.
- **Failure scenario:** production D1 got 0001 to 0006 the day `parks` was
  empty (the load is still pending). Any `park_scores` row that existed then
  is now `NULL`, and its reports never show again. The impact is likely nil
  today (I couldn't check production), but this is the code path that would
  heal it, and it doesn't.
- **Fix:**
  - Add a separate statement in the batch:
    `UPDATE park_scores SET lat = ?2, lng = ?3 WHERE park_id = ?1 AND (lat IS NULL OR lat <> ?2 OR lng <> ?3)`.
    It writes only when the position changed. Don't put `lat`/`lng` in the upsert's `SET`: that rewrites the
    index on every report.
  - Add a one-off backfill to 0007:
    `UPDATE park_scores SET lat = (…), lng = (…) WHERE lat IS NULL`.

### S7. A typo in a cap variable can lock a feature for the day

- **Status:** fixed (`ddf163f`).
- **Where:** `apps/worker/src/limits.ts:237-240` (`capSetting`).
- **What's wrong:** `Number.parseInt` accepts a prefix. `"1,500"`, `"1e4"`
  and `"1.5k"` all parse to `1`, and the lower-only rule then keeps that.
- **Failure scenario:** the founder lowers `LOOPS_DAILY_BUDGET` to `"1,000"`
  in the dashboard during an incident. The cap becomes 1, and every load after
  the first is a 429 until 00:00 UTC.
- **Fix:** accept only `/^\d+$/`. For anything else, log
  `{cause: 'bad_cap_setting', name}` and use the default. Do the same for
  `retentionDays` (`retention.ts:7-10`).

## Nits

- **N1. `apps/worker/src/env.ts:42-45`:** the comments say the
  `DATA_R2_DAILY_BUDGET` and `DATA_R2_DAILY_IP_SHARE` defaults are 20,000 and
  1,000. The code (`limits.ts:47-49`) and `wrangler.toml` say 3,000 and 300.
- **N2. `apps/worker/wrangler.toml:36`:** `REPORTS_DAILY_WRITES` "default 6800
  (400 reports)". It's 7,600 since the 19-row reports (`limits.ts:68`).
- **N3. Types and structure in `limits.ts`:**
  - `SpendEnv` (`:243-258`) puts Worker variables outside `env.ts`. Readers
    of `Env` don't see the kill switches.
  - `consumeSubjects` and `globalCap` take `scope: string` although
    `CappedScope` exists (`:261`). A typo such as `'park-score'` returns
    `null` and silently drops the global cap.
  - At 715 lines the file mixes the counter primitive, policy, request ids,
    kill switches and budget arithmetic. Split it into
    `limits/{counters,budgets,requestId,killSwitch}.ts`.
- **N4. `packages/core/src/scoring.ts:385`:** `SHORT_WALK_MAX_METERS = 45 * 72`
  duplicates `OVERSAMPLE_UP_TO_METERS = 3_240` (`apps/worker/src/select.ts:13`).
  Both mean "45 minutes at the default pace". Derive one from the other in
  core.
- **N5. Breaker gaps (`breaker.ts:42-47`, `routehome.ts:116-127`):**
  - A GraphHopper 429 (from a proxy rate limit) neither trips the breaker nor
    counts as busy. Each request spends a full fan-out of reservations on
    429s before the ORS fallback.
  - `/route-home` trips the GraphHopper breaker on 401/403 but not on
    5xx/timeouts, so each walk-home call waits up to 3 s on a dead
    GraphHopper.
  - The 401/403 handling itself is right: `trip` never shortens an open
    breaker, so the end-of-fan-out 30 s trip can't cut the 5-minute one.
- **N6. Subrequests (`loops.ts:245-246`, `select.ts:14-20`):** the project's
  own worst-case count (`docs/evidence/C6-C7/README.md`, "Worst-case
  subrequests") is now 51.
  - The path: GraphHopper fails on a cold short request with a request id,
    then the ORS fallback runs. The GraphHopper budget statement added today
    is the extra one.
  - The 51st is a deferred cache write, which is swallowed, so nothing breaks.
  - Read the ORS cache only for the ≤ 4 seeds it may call.
- **N7. `packages/core/src/offLead.ts:308-318`:** `areaAt` lost the
  `area <= best` short-circuit. It now runs point-in-polygon on every
  overlapping part for every 10 m sample. That's client CPU on big multi-part
  parks. Skip the ring test when neither the area nor the dog-park state can
  improve.
- **N8. `packages/core/src/shape.ts:872`:** a lollipop's loop is accepted up
  to `max + 2 * DETOUR_SEARCH_M` (240 m). The doc comment says
  `maxDetourMeters` (200 m). Pick one.
- **N9. `packages/core/src/index.ts`:** it re-exports `mvt.ts`, which is a
  test-fixture writer by its own header, from the package's public barrel.
  Tree-shaking hides it today, but it reads as app API. Import it from the
  file in tests instead.
- **N10. `apps/worker/src/retention.ts:68`:** `pruneExpired` swallows its
  error and isn't in the cron's log line. A failing prune (`limit_counters`
  growing) is invisible. Return the count, or -1, like the other steps.

## Checked and fine

- **Request-id charging (`limits.ts:552-606`, `loops.ts:191-212`):**
  - `claimFollowUp` counts the use in the same `UPDATE … RETURNING`, so
    parallel calls can't share a slot.
  - A refused call never records an id.
  - The key is scoped to IP and install and stored as an HMAC.
  - Follow-ups still reserve router budget.
- **`CONSUME_SQL` (`limits.ts:162-168`):** the gate is in both the
  `INSERT … SELECT … WHERE` and the `DO UPDATE … WHERE`, so a spent global
  cap refuses with zero rows written. The `SELECT` has its `WHERE`, so the
  upsert parses.
- **The `/data` path (`data.ts`):**
  - The kill switch is exact `on` and is off in production.
  - There's an allow-list, and one bounded range per request.
  - Every refusal comes before any R2 call.
  - Range cache keys carry the object ETag, and a new build is re-keyed
    within the 5-minute meta TTL. A mixed-build session converges because a
    miss that sees a new ETag rewrites the meta.
  - The global R2 budget is charged once (`charge: false` plus the explicit
    `consume`), and fails closed.
- **Report guards:**
  - The guard, report and totals are one batch, so a 409 changes nothing.
  - `report_guards` is `WITHOUT ROWID`, so nothing records insertion order
    to link a guard to the report's `AUTOINCREMENT` id.
  - The cron deletes `day < today` and catches up after a missed run.
  - 0005's carry-over uses the same HMAC formats as before, so same-day
    duplicates stay blocked across the migration.
- **Park-scores query:** `PARK_SCORES_SQL` binds `?1..?4` in lat, lat, lng,
  lng order. The plan uses `park_scores_position`, and the test bounds rows
  read.
- **Migrations 0005 and 0006** are correct as applied. 0005 drops the indexes
  before the columns. Nothing in them needs reverting, only the 0007
  follow-up in S5 and S6.
- **Write plan:** with today's caps, `dailyWriteBudget` totals 87,400. The
  probe confirms the per-row costs it assumes.
- **CPU:** the Worker no longer trims or selects. A cold 12-loop load is
  parsing and zod validation, measured at about 2 ms p50 and under 6 ms p90
  in Node (`docs/evidence/C6-C7`). I saw nothing new on the hot path except a
  few extra WebCrypto HMACs per request. Confirm with `wrangler tail`.
- **`summary.ts`:** unchanged today. Pause clipping, segment splitting and
  first-reached ordering read correctly.

## What's done well

- **The spend work is measured, not guessed.** `test/spend.test.ts` meters
  real local D1 `rows_written` per endpoint and fails the build if the plan
  passes 90k. That's why the findings above are about policy, not arithmetic.
- **Refusals cost nothing.** Putting the global gate inside the per-IP
  statement means a refused request writes zero rows, which is the property
  that makes a write budget enforceable at all.
- **C8 detour cutting is careful.** It tells lollipops from crossings,
  tie-breaks in opposite directions for the two, keeps the longest of
  overlapping detours, and composes source maps through repeated cuts
  (`composeSource`). Way kinds stay aligned.
- **Privacy is consistent in the Worker.** Logs carry only statuses and
  counts, and the tests grep logs for coordinates, hashes and addresses. The
  geocode cache key is an HMAC, not a reversible hash.
