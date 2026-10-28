# C6 and C7: short loops at home, the rate limit, installHash, Worker CPU

Branch `fix/loops-api`. Aggregates only: no coordinates, postcodes, place or
street names. Starts, loops, tiles and logs stay in the git-ignored
`pipeline/out/c6c7/`.

## Read this first

1. **C6 is not a calibration problem.** In the founder's area a 20-minute loop
   overshoots more than in London (median 1.28 x the target after trimming,
   London 1.15), but no request length helps: asking for 0.60 to 0.75 of the
   target moved the share of 20-minute loads with 3 loops by noise only (27 to
   34%).
   **What hides loops is the client's green bar:** at 20 minutes, 43% of the
   loops of the right length are under 15% green (5% at 40 minutes), so the
   hook says "Only two good loops" (`below_quality_bar`).
2. **Shipped for C6:** up to 45 minutes the Worker now **returns all 12 loops it
   generates** (was the 8 nearest the window). The hook judges 36 loops a load
   instead of 28, with no extra call and no extra subrequest. Near the
   founder's home, 20-minute loads with 3 loops go from **32% to 45%**, 15
   minutes 26% to 32%, 30 minutes 94% to 100%; 40 and 60 minutes are unchanged
   or better. London improves too (20 minutes 22% to 25%, 40 minutes 74% to
   79%). The calibration (4/3), `round_trip.points` 4
   and the 45-minute edge are unchanged, so the cache key stays `loops/v4`
   (each cached loop is the same request as before).
3. **Not reliable yet at 20 minutes, and calibration cannot get it there.**
   Even all 64 draws of a start hold 3 distinct loops that pass the bar for
   only 9 of 17 starts at 20 minutes. What would: a lower green bar for short
   walks (a product decision, with C8): 10% gives 72% near home, 5% gives 85%
   (what-if below).
4. **C7:** one load or shuffle is now one rate-limit unit. Replaying Checkpoint
   C's brisk sequence against the real local limiter: **"Busy" 7 of 17 before,
   1 of 17 after.** The hourly limit (30 per install) now means 30 loads or
   shuffles an hour, not about 10.
5. **installHash** is sent on every `/loops` call (weekly-salted SHA-256 of the
   install id, 64 hex).
6. **Worker CPU:** the old 8-of-12 selection trimmed spurs on all 12 loops and
   cost **5 to 8 ms of the free plan's 10 ms** on its own (40 minutes from home:
   p50 9.5 ms cold, 8.3 ms even when every loop came from the cache). It is
   gone (the client judges every loop): **about 2 ms cold, under 1 ms warm.**

## C6: method

`pipeline/spikes/gh-hook-sim.ts` (new) sends the Worker's own GraphHopper body
(`graphHopperLoopBody`) to a local GraphHopper 11.1 on the founder-area graph
(the rig's, port 8995), then replays the app's whole flow over the saved
draws: the Worker's pool and what it returns, then the hook's ranking (core
scoring, quality bar, near-duplicates, via `rankLoops`) and its top-ups while
fewer than 3 pass. 17 starts: the founder's home, 8 within 500 m of it, 8 at 1
to 3 km (fixed pseudo-random offsets, kept in `pipeline/out`); 64 seeds per
start and target; a "load" is a run of consecutive seeds starting at any
offset (as the Worker's seeds run from 0), so each start gives 29 to 49
overlapping loads. "Near" is what a phone's GPS start looks like; the stored
home point is one start and happens to do well.

`gh-calibrate.ts` gained `--starts` and was run on the home start for the
length-only view (`eval --strategy worker`: median 1.07 to 1.08 at 15 to 20
minutes, 3 or more of 16 in the window at every target).

## C6: why loops are missing (draws, m = 0.75, founder area)

| Target | Median / p10 to p90 (trimmed / target) | In window | Of those: under 15% green | Pass per draw | Starts whose 64 draws hold 3 passing loops |
| --: | --- | --: | --: | --: | --: |
| 15 min | 1.29 / 0.81 to 3.31 | 16% | 35% | 11% | 6 of 17 |
| 20 min | 1.28 / 0.86 to 3.19 | 19% | 43% (and 7% out-and-back) | 11% | 9 of 17 |
| 30 min | 1.23 / 0.84 to 3.00 | 22% | 19% | 18% | 11 of 17 |
| 40 min | 1.19 / 0.90 to 2.29 | 29% | 5% | 28% | 11 of 17 |
| 60 min | 1.20 / 0.91 to 2.06 | 28% | 0% | 27% | 12 of 17 |

## C6: options tried (share of loads showing 3 loops; all starts, then near home)

| Option | 15 min | 20 min | 30 min | 40 min | 60 min | Calls per load (20 min) | Verdict |
| --- | --- | --- | --- | --- | --- | --: | --- |
| Before: 12 generated, 8 nearest returned, 2 top-ups | 24% / 26% | 32% / 32% | 60% / 94% | 68% / 100% | 63% / 87% | 2.65 | |
| **After: 12 generated, 12 returned** | **27% / 32%** | **40% / 45%** | **64% / 100%** | **70% / 100%** | 63% / 87% | **2.60** | **Shipped** |
| Ask for 0.60 / 0.65 / 0.70 of the target (before's flow) | 14 / 25 / 19% | 34 / 31 / 27% | 45 / 58 / 69% | 70% (0.70) | | | Noise: rejected |
| Request-level custom model: in_green x2, with or without distance_influence 15 | | near 24% | near 75 to 83% | | | | Worse: rejected (partial sample, 6 to 9 starts) |
| Pool of 14, 8 returned | 25% | 35% | 62% | 69% | | 2.59 | 47 to 49 subrequests: rejected |
| A third top-up (4 calls) | 27% | 40% | 64% | 70% | | 3.31 | Same as shipped, one more call |
| Select by raw length instead of trimmed (CPU) | 24% | 32% | 60% | 68% | 63% | | Identical to before |
| What-if, after + green bar 10% | 37% / 41% | 53% / 72% | 70% / 100% | 70% | 63% | | Founder decision (C8) |
| What-if, after + green bar 5% | 40% / 41% | 63% / 85% | 70% / 100% | 70% | 63% | | Founder decision (C8) |

The "far" starts (1 to 3 km away) stay at 22 to 38% at every length, 60
minutes included: there, `too_similar` and `none_in_window` dominate, not the
green bar; the generator itself runs out of distinct loops.

## C6: London is not hurt

The 8 GH-CAL starts on the London graph (`graph-prod-london`, the services
config), 64 seeds each, same flow. The calibration is unchanged, so lengths
match GH-CAL (median 1.17, 1.17, 1.08, 1.04 and 0.99 at 15, 20, 30, 40 and 60
minutes after trimming).

| Target | Before: loads with 3 | After | First load (seed 0) with 3, before / after |
| --: | --: | --: | --- |
| 15 min | 19% | 21% | 1 / 2 of 8 |
| 20 min | 22% | 25% | 2 / 2 of 8 |
| 30 min | 52% | 58% | 5 / 5 of 8 |
| 40 min | 74% | 79% | 5 / 7 of 8 |
| 60 min | 82% | 82% | 7 / 7 of 8 |

London's short loops are held back the same way: 54 to 67% of the 15 to
20-minute loops in the window are under 15% green.

## C6: latency

Through `wrangler dev` and GraphHopper on this Mac, 8 uncached starts at 20
and 30 minutes: a cold first call **p50 726 ms, p90 851 ms**; a top-up (now 12
fresh loops, was 8 fresh and 4 cached) **p50 734 ms, p90 937 ms**, against
540 to 610 ms for the 8-loop top-ups in Checkpoint C's Worker log. About 150
ms more per top-up; the mean number of calls per 20-minute load falls
slightly (2.65 to 2.60). Phone time to cards was 1.2 to 5.0 s (target p90
under 10 s).

## C7: one load is one rate-limit unit

Design (files: `packages/core/src/api.ts`, `apps/worker/src/loops.ts`,
`limits.ts`, `ratelimit.ts`, `apps/web/src/features/loops/useLoops.ts`):

- `LoopsRequest.requestId`: optional, a lower-case UUID (strict regex), one per
  load or shuffle, shared by its top-ups. `LOOPS_CALLS_PER_REQUEST = 3`.
- Worker: before the limits, `claimFollowUp` runs one atomic D1 statement:
  `UPDATE ... SET count = count + 1 WHERE key = ? AND count < 3 AND expires_at > now RETURNING count`.
  A row means a free follow-up: the per-minute binding and the hourly
  counters are skipped. No row (a new id, a used-up one, an expired one) means
  the call is charged as before, and **only after every limit allowed it**
  does `recordCharged` write the row (count 1, 10 minutes).
- Why it cannot be used to get round the limits: free calls are at most 2 per
  charged call, which is exactly one load; a refused call writes no row, so
  repeating its id is charged again; the key is HMAC(LIMITS_SECRET, IP +
  install hash + id), so an id is useless from another address or install and
  nothing readable is stored; parallel follow-ups race on one atomic
  statement (a test sends 5 at once: exactly 2 are free); D1 errors and a
  missing secret fall on charging. A malformed id is a 400 before any counter.
- No migration (rows live in `limit_counters`, pruned with the rest) and no
  binding change. `wrangler.toml`: **comment only** (the minute limit now
  counts loads).
- Cost: on a charged call with an id, 2 more D1 statements (check and
  record); a follow-up uses 1 and skips 2 counters and the binding. A cold
  short request is 41 subrequests (36 cache and GraphHopper, 5 D1 with the
  prune), counted by a test.

Re-checked limits: the binding's 9 a minute is now 9 loads or shuffles (a
load used to take up to 3); the hourly 30 per install is 30 loads or shuffles
(about 10 before), 120 per IP unchanged. Both stay as they are: at the brisk
pace of Checkpoint C (a load and a shuffle every 10 s) one action in 17 still
waits, which is faster than real use.

Replay (`pipeline/spikes/c7-limit-replay.ts`): 17 actions (10 loads, 7
shuffles; a 20-minute action makes 3 calls, 60-minute 2, 40-minute 1), a try
every 10 s and its shuffle 5 s later, against `wrangler dev` with the real
local rate-limit binding and D1:

| | Calls | "Busy" (first call refused) | Top-up refused |
| --- | --: | --: | --: |
| Before (every call charged) | 25 | **7 of 17** | 1 |
| After (one request id per action) | 31 | **1 of 17** | 0 |

Tests (`apps/worker/test/loops.test.ts`, "request ids"): first call charged
and two top-ups free (binding keys and D1 count); a 4th call charged again; no
id and new ids charged; a refused call earns nothing; 30 loads of 3 calls then
the 31st refused (hourly); scoping by IP and install; parallel follow-ups
capped; 10-minute expiry; malformed ids rejected before any counter; only an
HMAC stored; D1 down and no secret charge every call; the real binding allows
9 loads of 3 calls a minute and refuses the 10th. The log line gains
`charged` (its key set is pinned). Hook tests: one id per load shared by its
top-ups, a new id per shuffle and retry, at most 3 calls per id.

## installHash

`apps/web/src/lib/installHash.ts`: SHA-256 of
`offlead-install-v1:<week>:<installId>` as 64 lower-case hex, where the week
is counted from Monday 00:00 UTC (so the hash changes weekly and weeks cannot
be linked). The raw `Settings.installId` never leaves the device. Memoised per
id and week; if Web Crypto is missing the call goes without a hash rather than
failing. The hook sends it on every `/loops` call. Tests: format accepted by
the schema, equal to Node's SHA-256 of the salted string, stable within a week
and different the next, different per install, never contains the id.

The schema still has it optional (`api.ts` says "then required"). Making it
required is the Orchestrator's call; the spikes and Worker tests send none.

## Worker CPU per POST /loops

`apps/worker/bench/cpu.ts` runs the Worker's own Hono app in Node (V8, as
workerd) against GraphHopper answers recorded from the local server, and
measures process CPU (user + system) per request, including the `waitUntil`
cache writes. Upstream waiting is not CPU. D1 and the HMACs are left out (no
database). 200 runs per case after warming; ms.

| Start, target, pool | Loop points | Before: cold p50 / p90 | Before: warm (all cached) p50 | After: cold p50 / p90 | After: warm p50 |
| --- | --: | --- | --: | --- | --: |
| Home, 20 min, 12 | 130 | 6.8 / 9.5 | 5.2 | 1.8 / 4.2 | 0.5 |
| Home, 40 min, 12 | 211 | 9.5 / 10.4 | 8.3 | 2.0 / 2.9 | 0.9 |
| Home, 60 min, 8 | 308 | 2.0 / 3.1 | 0.9 | 1.9 / 2.8 | 0.8 |
| London, 20 min, 12 | 65 | 5.1 / 9.5 | 3.5 | 2.3 / 5.9 | 0.5 |
| London, 40 min, 12 | 106 | 6.9 / 8.5 | 5.7 | 2.1 / 3.7 | 0.8 |
| London, 60 min, 8 | 137 | 1.6 / 3.5 | 0.7 | 1.7 / 3.0 | 0.7 |

- **Where it went:** a CPU profile of the 40-minute case put about three
  quarters of the non-idle time in core's spur finder (`headingCos`,
  `nearestInRange` in `shape.ts`), called by `selectByLength` on every loop of
  the pool, cache hits included. `OVERSAMPLE_FACTOR = 1` (pool off) measured
  1.5 / 1.7 ms cold at 20 / 40 minutes: the pool itself is cheap, the
  trimming was not.
- **The first request in a fresh process** costs 10 to 50 ms (JIT and module
  set-up); an isolate's first request pays that once. p99 includes GC pauses
  (up to 12 ms after).
- **Recommendation:** keep the free plan and the pool; the Worker now has
  headroom (about 2 ms typical, p90 under 6 ms). Watch `wrangler tail` CPU on
  the deployed Worker at T27; if a real p99 nears 10 ms, `OVERSAMPLE_FACTOR =
  1` (select.ts) turns the pool off, or the paid plan lifts the limit.

## Files

| File | What it is |
| --- | --- |
| `pipeline/spikes/gh-hook-sim.ts` | Sampler (`sample`), length and quality breakdown (`diag`), hook-flow simulator (`sim`). |
| `pipeline/spikes/gh-calibrate.ts` | Gains `--starts` for private starts in `pipeline/out`. |
| `pipeline/spikes/c7-limit-replay.ts` | The brisk-use replay against a local Worker. |
| `apps/worker/bench/cpu.ts` | The CPU bench (run with tsx; not type-checked: Node and Workers types clash). |

Reproduce (GraphHopper on 8995 with the founder-area graph, from `pipeline/`):
`tsx spikes/gh-hook-sim.ts sample --starts out/starts-home.json --jitter 16 --minutes 15,20,30,40,60 --mult 0.75 --seeds 64 --dir out/c6c7/home`,
then `sim --dir out/c6c7/home --minutes 15,20,30,40,60 --configs before:0.75:12:8:2,after:0.75:12:12:2`
and `diag --dir out/c6c7/home`.

## Open issues

- **20 minutes from home is still partial in about half the loads** (45%
  show 3 near home). The fix is a product one: a lower green bar for short
  walks, or different copy for "the green is too far for 20 minutes". Numbers
  above; this belongs with C8 and the founder.
- `installHash` is still optional in the schema.
- `excludeSeeds` is capped at 64. A load now receives up to 36 seeds, so a
  second shuffle of the same goal sends more than 64 and the hook drops the
  lowest; the Worker then offers those seeds again and the hook hides them as
  already shown (one wasted call). Before C6 this happened one call later.
  Raising the cap to 128 (`api.ts`, still under the 2 KB body limit) would
  cover three shuffles.
- Worst-case subrequests: GraphHopper failing on a cold short request with
  the ORS fallback is 12 cache reads, 12 GraphHopper calls, 12 ORS cache
  reads, 4 ORS calls, 4 cache writes and 6 D1 statements with a request id
  (check, record, 2 hourly counters, 2 ORS budget): 50, and 51 on the 2% of
  requests that also prune. The 51st is a deferred cache write or the prune,
  both swallowed on failure. Before C7 this path was 48 to 49. Worth trimming
  at T3b (for example, read the ORS cache only for the 4 seeds it may call).
- CPU was measured in Node, not on Cloudflare; confirm with `wrangler tail`
  once deployed.
