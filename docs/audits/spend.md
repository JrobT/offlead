# Spend audit (T33)

**Goal:** nothing can run up a bill, by accident or abuse. The founder enabled
R2 on 2026-10-28 and must never be charged for it.

The first pass (R2 part) covered **R2, Workers, D1 and openrouteservice**.
The second pass (T33b, limits) adds **every endpoint's worst case under
abuse**, the **daily D1 write and read budgets**, the **GraphHopper budget**,
the **kill switches** and the **abuse script**: see "Every endpoint under
abuse" below. Pages and Play are still to do.

Prices and allowances were checked in Cloudflare's docs on 2026-10-28. Check
them again before launch (T27).

## Summary

| Service             | Allowance (free)                          | Worst case per month under abuse, with these guards | Guard that caps it                                                                |
| ------------------- | ----------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------- |
| R2 storage          | 10 GB-month                               | **$0** (at most about 8 GiB at peak)                | Publish guard: only 3 known files, size caps, 4 GiB total                         |
| R2 Class A (writes) | 1M ops                                    | **$0** (a few thousand at most)                     | Only CI writes; the token covers one bucket; publishing is off                    |
| R2 Class B (reads)  | 10M ops                                   | **$0** (at most 93k)                                | `GET /data`: cache first, then a daily R2 read budget of 3,000 that fails closed  |
| R2 egress           | Free                                      | **$0**                                              | n/a                                                                               |
| Workers (Free plan) | 100k requests a day                       | **$0**: Workers stops, it doesn't bill              | Free plan hard limit; per-IP limiters                                             |
| D1 (Free plan)      | 5M rows read and 100k written a day; 5 GB | **$0**: D1 stops, it doesn't bill                   | Free plan hard limit; global daily caps keep all endpoints under 87k writes a day |
| openrouteservice    | Free key, 2,000 directions a day          | **$0**: no payment method, quota refusals only      | Daily budget of 1,800, and 100 per IP; fails open (20 a minute per isolate)       |
| GraphHopper host    | Not chosen yet                            | **Depends on the host** (see below); calls capped   | Daily budget of 30,000 calls; fails open unless `GRAPHHOPPER_METERED=true`        |
| postcodes.io        | Free, no key, fair use                    | **$0**                                              | 30-day cache; 600 misses a day, 60 per IP                                         |
| Sentry              | Off until there is a DSN                  | **$0** while off                                    | No DSN, no events; quota and spike protection before adding one                   |

**These guards depend on four things staying true:**

- The account stays on **Workers Free**.
- **r2.dev public access stays disabled** and **no custom domain** is
  attached to the bucket.
- The Worker is the only reader.
- CI is the only writer.

Each of these is a dashboard setting, and steps 1 to 3 below check them.

## R2

### Allowance and what happens past it

Source: [R2 pricing](https://developers.cloudflare.com/r2/pricing/).

|                                                                    | Free each month | Past the free amount (Standard storage) |
| ------------------------------------------------------------------ | --------------- | --------------------------------------- |
| Storage                                                            | 10 GB-month     | $0.015 per GB-month                     |
| Class A (PutObject, ListObjects, CopyObject, every multipart step) | 1M              | $4.50 per million                       |
| Class B (GetObject, HeadObject, HeadBucket)                        | 10M             | $0.36 per million                       |
| Delete, and aborting a multipart upload                            | Free            | Free                                    |
| Egress, including through the Workers API and r2.dev               | Free            | Free                                    |

- **Past the free amount, R2 bills; it never stops.** R2 has no spend cap.
  [Budget alerts](https://developers.cloudflare.com/billing/manage/budget-alerts/)
  only send an email: they "do not cap your usage". Usage rounds up to the
  next unit, so 10,000,001 operations bill as 11M.
- **The free tier only covers Standard storage.** Never move objects to
  Infrequent Access: it has no free tier, and each transition is a Class A
  operation.
- **Reads through a Worker binding are R2 operations.** `get` is a
  GetObject (Class B) and `head` is a HeadObject (Class B). The
  [consistency notes](https://developers.cloudflare.com/r2/reference/consistency/)
  say the cache does not sit in front of bindings: "the cache does not affect
  access via Worker API bindings", so every `get` is billed. That is why
  `GET /data` checks the
  [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)
  first, and only a miss reaches R2.
- **A custom domain's CDN cache avoids R2 reads on hits.**
  [How charges accrue](https://developers.cloudflare.com/billing/understand/how-charges-accrue/)
  says every cache hit avoids "Workers execution, and R2 operations". Misses
  are still Class B reads, and nothing caps how many there are.
- **r2.dev is not for production.** It is rate-limited and can't be cached
  ([public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/)),
  so every request is a Class B read. Keep it disabled.

### Guards

1. **Read path: `GET /data/:file`** (in `apps/worker/src/data.ts`). This is
   the only way the app reads R2.
   - **Kill switch.** It serves only when `DATA_SERVING` is `on`. Production
     ships with `off`.
   - **Allow-list.** It serves only `pins-gb.pmtiles` and `green-gb.pmtiles`,
     from `pipeline/publish-files.json`. It never lists the bucket.
   - **One closed range per request,** of at most 2 MiB. It never sends a
     whole file.
   - **Cache first.** Each range is cached for 30 days, keyed by the
     object's ETag. The ETag and size are cached for 5 minutes. A repeated
     range is **0 R2 operations**.
   - **Limits, cheapest first.** Every request passes a per-IP limiter of
     600 a minute, which uses no D1. Each R2 read then needs a share of the
     per-IP daily allowance of 300 and of the **global daily budget of
     3,000 R2 reads**. (T33b lowered both, from 1,000 and 20,000: see
     "Every endpoint under abuse".)
     - The global budget **fails closed**. If D1 is down, data is off.
     - Cached ranges are still served when the budget is spent.
   - **Every refusal happens before any R2 call.** Tests check this by
     counting the R2 calls.
2. **Weekly publish (`.github/workflows/dog-data.yml`).**
   - It stays **off** until the founder approves: there is no
     `CLOUDFLARE_API_TOKEN`.
   - Once it's on, `pipeline/publish-guard.ts` runs before any R2 call. It
     fails the job on:
     - any file that isn't listed;
     - a missing or empty file;
     - pins over 64 MiB, green over 1.5 GiB or the baseline over 1 MiB;
     - a total over 4 GiB.
   - The job uploads exactly two keys, plus the baseline.
3. **Lifecycle rules**, which the founder runs (step 4 below). Unfinished
   multipart uploads are aborted after 1 day; the default is 7. Anything under
   `builds/` (future versioned builds) is deleted after 35 days.

### Worst case under abuse

- **Class B:**
  - At most 3,000 reads a day, × 31 = 93k a month, through the Worker.
  - About 5 a month from the CI baseline read.
  - A handful from dashboard browsing.
  - Total: **under 10M, so $0**. This holds even if the Cache API did
    nothing and even on Workers Paid.
- **Class A:** about 4 publishes a month, each a few hundred multipart
  steps at most, plus manual runs. **Under 1M, so $0.**
- **Storage:**
  - Each publish overwrites the same 3 keys, capped at 4 GiB in total.
    During an overwrite both copies count for that day: at most 8 GiB.
  - A failed upload's parts are gone within 1 day (7 without the rule).
  - **Under 10 GB-month, so $0.**
- **Egress:** free.
- **Cost of abuse:** an attacker can spend the daily read budget, and then
  pins and green areas stop loading until 00:00 UTC ("Loops still work"). It
  costs **availability, never money**.

### Notes

- **workers.dev and the Cache API.**
  - Cloudflare's docs say the Cache API works for Workers on custom domains.
    They don't say whether it works on `*.workers.dev`.
  - If it does nothing there, every range is an R2 read. That is still
    capped by the 3k-a-day budget, so it's still $0, but pins would stop
    earlier on busy days.
  - After the first deploy, check that a repeated range answers
    `X-Offlead-Cache: HIT`.
- **Data requests count toward Workers' 100k requests a day.**
  - A map pan reads tens of ranges.
  - The browser keeps each range for a day (`max-age=86400`), and the
    `pmtiles` client caches directories in memory.
  - If the daily request count gets tight, move the pins file to Workers
    Static Assets, or use a custom domain with a cache rule (see "Read path
    design" below).

## Workers

- **Free plan** ([limits](https://developers.cloudflare.com/workers/platform/limits/),
  [pricing](https://developers.cloudflare.com/workers/platform/pricing/)):
  - 100,000 requests a day, reset at 00:00 UTC.
  - 10 ms CPU per request.
  - 50 subrequests and 50 Cache API calls per request.
  - Cached objects up to 512 MB.
- **Past the limit, it stops; it never bills.** Requests get **error
  1027** until the reset (on a zone route, "fail open" skips the Worker
  instead). There is no charge.
- **Workers Paid would remove the stop:** $5 a month, with 10M requests
  included and then $0.30 per million. Under a distributed attack the bill
  would have no ceiling. **Stay on Free.**
- **Guards:**
  - Per-minute Rate Limiting bindings: `LOOPS_LIMITER` 9, `API_LIMITER` 20
    (and 20 more for `/park-scores`, under its own key) and `DATA_LIMITER`
    600 per IP.
  - The D1 hourly and daily limits and the global daily caps in
    `src/limits.ts`.
  - A kill switch per costly feature.
- **Worst case: $0.** The app is unavailable until 00:00 UTC.
- **Workers Caching is not used.** Its cache hits are billed at the request
  rate, and it doesn't store 206 responses
  ([limitations](https://developers.cloudflare.com/workers/cache/limitations/)).

## D1

- **Free plan** ([pricing](https://developers.cloudflare.com/d1/platform/pricing/),
  [limits](https://developers.cloudflare.com/d1/platform/limits/)):
  - 5M rows read and 100k rows written a day.
  - 5 GB in total, and 500 MB per database.
- **Past the limit,** queries return errors until 00:00 UTC. **There is no
  billing on Free.**
- **Guards:**
  - Counter rows expire, and the daily cron deletes them.
  - Reports are deleted after 90 days.
  - Every endpoint's counters and rows are under a global daily cap, sized
    so all of them together stay under 90k rows written a day (see "Every
    endpoint under abuse").
  - The R2 part assumed 2 rows per R2 read. A new per-IP counter is really
    3 rows, plus 1 when it is deleted, so 20,000 reads a day could have used
    all 100k. T33b lowered the budget to 3,000 (at most 15k rows).
  - When D1 is out of writes (or down), only the R2 data budget **fails
    closed**: pins stop, nothing is billed. The ORS and GraphHopper budgets
    **fail open** (review M2, 2026-10-28): neither router can bill, so a D1
    outage must not stop routing for the day. See "Fail modes" below.
- **Worst case: $0.**

## openrouteservice (fallback router)

- **Allowance.**
  - Free Standard key: 2,000 directions a day and 40 a minute. These
    figures are from the T03 setup and the key's dashboard; recheck them at
    T27.
  - No payment method is on file, so past the quota the API refuses
    requests (429 or 403). There is nothing to bill.
- **Guards:**
  - `orsDailyBudget` of 1,800 a day.
  - `orsDailyIpShare` of 100 per IP per day.
  - The budget **fails open** when its D1 counter can't be read (a D1
    error, D1 out of writes, or no `LIMITS_SECRET`): each isolate may then
    make 20 ORS calls a minute. ORS itself refuses past 2,000 a day, at $0.
    It used to fail closed, which protected no money and turned any D1 write
    failure into "routing is busy" until 00:00 UTC (review M2).
  - The key lives only in Worker secrets.
- **Worst case: $0.** Loops fall back to "Busy" until the UTC reset.

## Every endpoint under abuse (T33b)

The Worker sits on two free allowances that every route shares:
**Workers' 100k requests a day** and **D1's 100k rows written (and 5M read)
a day**. Both stop rather than bill, so abuse can cost availability, never
money. The aim of the limits is narrower: **one endpoint's abuse must not
take the others down.** Before T33b, only the ORS and R2 budgets had a
global cap; a distributed attacker (fresh addresses and install hashes)
could make `/loops`, `/reports`, `/events` or `/data` write D1 counter rows
until D1 ran out, which would then fail the ORS and data budgets closed for
everyone.

### How the limits work now

- **Cheapest refusal first.**
  1. A kill switch (an env var, no D1).
  2. The per-minute Rate Limiting binding (no D1).
  3. One D1 statement: the per-IP counter, which also checks that the
     endpoint's **global daily cap** has room. Either refusal writes nothing.
  4. One D1 batch: the global counter and the per-install counter.
- **Every D1 row is under a global cap.** A refused request writes 0 rows
  (measured). An address over its limit can't write per-install rows by
  rotating install hashes.
- **Caps can only be lowered** by a Worker variable. Raising one needs a
  code change and this audit.
- **IPv6 counts by /64** (T31 S-1). One subscriber can't rotate addresses.
- **Fail modes** (when a D1 counter can't be read: a D1 error, D1 out of
  its 100k writes, or no `LIMITS_SECRET`):
  - **Only the R2 read budget fails closed.** R2 is the one service here
    that can bill, so if D1 is down, pins are off.
  - **The ORS and GraphHopper budgets fail open** (review M2). Neither can
    bill: the ORS key has no payment method, and the GraphHopper host is
    fixed-price or not chosen. Each isolate then caps its own calls (ORS 20,
    GraphHopper 240 a minute, `FAIL_OPEN_PER_MINUTE`). Set
    `GRAPHHOPPER_METERED=true` if the host ever bills per request: then the
    GraphHopper budget fails closed again.
  - The fairness counters (per IP, per install, the other global caps)
    **fail open**: if D1 is down, the app still works.
  - Every fail-open logs `{"cause":"limits_unavailable","budget":…}` with
    the error's name only: no message, address or coordinates.

### Per endpoint

"Worst case" is a distributed attacker hitting the global cap every day.
Rows written count the cron's later delete of each new counter row. They
are measured against the real local D1 in `apps/worker/test/spend.test.ts`.

| Endpoint             | Per-minute (binding, per IP)                | Per IP / per install (D1) | Global daily cap (D1)                                | Upstream it guards             | Rows written at the cap            | Realistic use                     |
| -------------------- | ------------------------------------------- | ------------------------- | ---------------------------------------------------- | ------------------------------ | ---------------------------------- | --------------------------------- |
| `POST /loops`        | 9 loads (`LOOPS_LIMITER`), also per install | 120 / 30 loads an hour    | **1,500 loads** (a load = up to 3 calls)             | ORS, GraphHopper               | 1,500 × 15 = **22,500**            | 6 to 20 loads a day per walker    |
| ↳ ORS budget         |                                             | 100 calls a day per IP    | **1,800 calls**, fails closed                        | openrouteservice (2,000 a day) | 1,800 × 5 = **9,000**              | Only the fallback                 |
| ↳ GraphHopper budget |                                             |                           | **30,000 calls**, fails closed                       | GraphHopper host               | 5,100 reservations × 1 = **5,100** | About 15 a load                   |
| `POST /route-home`   | 20 (`API_LIMITER`, shared)                  | 60 an hour per IP         | **600 calls**                                        | ORS, GraphHopper               | 600 × 5 = **3,000**                | A few a walk                      |
| `POST /reports`      | 20 (shared), also per install               | 20 a day / 20 a day (F14) | **7,600 rows** = 400 reports                         | none                           | **7,600**                          | 1 a walk                          |
| `GET /park-scores`   | 20 (own key in `API_LIMITER`)               | 300 a day per IP          | **1.2M rows read** (each call counts at least 1,000) | D1 reads                       | 1,200 calls × 6 = **7,200**        | 1 a loop load                     |
| `POST /events`       | 20 (shared), also per install               | 1,000 / 200 events a day  | **15,000 rows** (9 a call + 5 an event)              | none                           | **15,000**                         | About 30 events a day per install |
| `POST /geocode`      | 20 (shared); the deprecated GET the same    | 60 misses a day per IP    | **600 misses** (hits are free)                       | postcodes.io                   | 600 × 5 = **3,000**                | 1 a day per walker                |
| `GET /data/:file`    | 600 (`DATA_LIMITER`)                        | 300 R2 reads a day per IP | **3,000 R2 reads**, fails closed                     | R2 Class B                     | 3,000 × 5 = **15,000**             | Mostly cache hits                 |
| **Total**            |                                             |                           |                                                      |                                | **87,400** of 100k                 |                                   |

- **Under 90k planned.** The remaining 12.6k is margin for races and
  retries. `test/spend.test.ts` fails if a cap or a measured cost pushes the
  total past 90k.
- **Events and reports have their own write budgets** (T31 S-3). Each call
  is charged its worst case up front: 19 rows for a report; 9 rows plus 5 an
  event for events.
  - Since `task/worker-privacy-fixes` (`422596d`) a report writes a guard
    row (2, and 1 more when the cron deletes it, PRIV-02) and a park's
    first totals row has a position index (3, was 2): 19, was 17. The
    reports budget went from 6,800 to 7,600 rows to keep 400 reports a day.
  - The cron now deletes each day's `events_seen` rows (PRIV-11), 1 more
    row per event: 5, was 4. The events budget stays 15,000 rows.
  - Telemetry can use at most 15% of D1's writes, whatever labels or install
    hashes an attacker makes up.
  - `/events` now stores only the labels the app sends. Anything else is
    counted under `other`.
- **The ORS and GraphHopper reservations** are bounded by the calls that
  make them: a charged load makes at most 3 (its call and 2 follow-ups), and
  a route-home call makes 1.
- **Hitting a cap answers 429 until 00:00 UTC.** The app shows "Busy",
  hides walkers' scores or pins, or keeps its events for later. The other
  endpoints keep working.
- **The caps are sized for launch.** At worst-case charging they cover
  about 150 walkers' loads (10 each), about 75 installs' events and 400
  reports a day. Past that, the endpoint rests until 00:00 UTC. To grow,
  raise the defaults in `src/limits.ts` and redo this table: the total must
  stay under 90k. The first to move are the data budget (if pins are moved
  off the Worker) and the loops cap.

### The daily request budget (Workers Free, 100k)

- **A walker's day is about 120 requests**: 10 loads, 10 park-scores, 5
  event batches, 1 geocode, 1 route-home, 1 report, and about 100 data
  ranges. Data ranges are most of it.
- **So 100k requests is roughly 800 walkers a day.** If that gets tight,
  move pins to static assets or a custom domain cache rule (see "Read path
  design").
- **Abuse can use up the 100k.** It is the one allowance a distributed
  attacker can exhaust: every request counts, refused or not.
  - Then the whole API answers error 1027 until 00:00 UTC. Nothing is billed
    on Free.
  - No code in the Worker can prevent this. At T27, with a custom domain, a
    WAF rate-limiting rule (Free plan: one rule) blocks before the Worker
    runs, and blocked requests are not Worker requests.

### The D1 read budget (5M rows a day)

- **Counters** read 1 to 2 rows per statement. At most about 2M a day,
  even at 100k requests.
- **`/events`** recounts install buckets per label. With the label
  allow-list, that is under about 0.5M a day at the write budget.
- **`/park-scores`** has its own budget of **1.2M rows read a day**. Each
  call counts the rows its query actually read, and at least 1,000.
- **Total: about 3.7M at worst,** under 5M.

**Fixed (`422596d`): the park-scores query no longer reads the `parks`
latitude band.** It used to range-scan `parks` by latitude across the
country and join `park_scores`.

- **Now** each scored park carries its point in `park_scores` (copied from
  `parks` with its first report), and the query range-scans
  `park_scores (lat, lng)`. It reads only parks that **have reports**, in
  the box's latitude band, however many parks are loaded.
- **Measured** (`reports.test.ts`): 20k synthetic parks over a 0.11° band,
  600 of them scored, a loop-sized box: **219 rows** read. The old query
  read **7,534** for the same box and data (11,078 in the first T33
  measurement, with a different box).
- **So the 1,000-row minimum charge now dominates:** the 1.2M budget is
  1,200 calls a day (one per loop load) whatever parks are loaded, where
  London's 68k parks would have cut it to about 60. The worst case is
  unchanged: 1.2M rows a day, and the D1 read total stays about 3.7M.
- **`MAX_BBOX_SPAN_DEGREES` stays 1.** The app asks for up to a 40 km
  radius (0.72°), and a wide box now costs only the scored parks in its
  band.
- **Needs D1 migration `0006_park_scores_position.sql`**, which the founder
  must approve before it is applied to the real D1. Apply it after 0005.

### Per-request subrequests (Workers Free: 50)

- **A cold `/loops` call with a request id** now makes 5 D1 round trips:
  - the follow-up check;
  - the gated IP counter;
  - the global and install batch;
  - the request-id record;
  - the GraphHopper budget.
- **That is the same count as before T33b.** The prune on the request path
  is gone (the daily cron prunes), and a batch is one round trip.
- **Worst case is unchanged at 50 or 51:** GraphHopper failing and the ORS
  fallback.
- **This counting is conservative.** Cloudflare's limits page also lists a
  separate 1,000 for "subrequests to internal services" (D1, KV, R2). If D1
  counts there, the Worker has plenty of headroom.

## GraphHopper host: what the choice changes

- **The calls are already capped.** `GRAPHHOPPER_DAILY_BUDGET` defaults to
  30,000 a day and can only be lowered. It fails open on a D1 error unless
  `GRAPHHOPPER_METERED=true`. That is at most 930k
  requests a month. Each loop load uses about 12 to 36.
- **What it costs depends on the host.** The two candidates are in
  `services/graphhopper/README.md` (T3b).
  - **Oracle Always Free (ARM):**
    - £0, with 10 TB of outbound traffic a month. At about 10 KB a
      response, the 930k-a-month cap is about 9 GB, far under that.
    - The risk is the account, not the requests. Oracle needs a card, and
      upgrading to pay-as-you-go (the usual fix for idle reclaim) means
      anything outside Always Free is billed.
    - If upgraded: create nothing outside Always Free, and set an Oracle
      budget alert at £1.
  - **A small VPS:**
    - About €9 to 11 a month, whatever the traffic. **That is a charge to
      the founder.** The budget doesn't change it; it is a decision to make
      knowingly.
    - The plan's included traffic (usually TBs) is far above the cap.
  - **A metered or serverless host** (per request, CPU-second or GB, with no
    hard stop):
    - The budget **is** the cap. Set `GRAPHHOPPER_DAILY_BUDGET` to the
      monthly free requests ÷ 31, and `GRAPHHOPPER_METERED=true` so the
      budget fails closed when D1 can't be read.
    - Turn on the host's own spend cap.
    - Avoid any host that bills with no way to stop.
- **If the host can't stop billing,** keep it behind the kill switch
  (`ROUTING_SERVING=off` stops all routing at once) and a budget alert at
  $0.01.
- **When D1 is down,** the GraphHopper budget fails open (240 calls a
  minute per isolate) unless `GRAPHHOPPER_METERED=true`, in which case it
  fails closed and loops fall back to ORS (which fails open), then the
  cache.

## Sentry

- **Off until there is a DSN.** With no DSN the client sends nothing (T24),
  so it is $0.
- **Before adding a DSN:**
  - Use the free Developer plan, which stops at its quota rather than
    billing.
  - Keep spike protection on.
  - Set a rate limit on the DSN's client key.
  - Never add a payment method.

## Kill switches

One Worker variable per costly feature. When off, the route answers `503`
with `Retry-After: 3600` **before** it reads the body: no D1 row, no
rate-limit count, no upstream call. The runbook has the steps.

| Variable          | Routes                              | Default                                           |
| ----------------- | ----------------------------------- | ------------------------------------------------- |
| `ROUTING_SERVING` | `POST /loops`, `POST /route-home`   | on (off only when set to `off`)                   |
| `REPORTS_SERVING` | `POST /reports`, `GET /park-scores` | on                                                |
| `EVENTS_SERVING`  | `POST /events`                      | on                                                |
| `DATA_SERVING`    | `GET /data/:file`                   | **off** in production (on only when exactly `on`) |

## Abuse script

- **Run it with** `node apps/worker/scripts/abuse.ts`. It defaults to
  `--url http://127.0.0.1:8793` and refuses any URL that isn't http on
  localhost.
- **It starts its own `wrangler dev --local`:**
  - a throwaway state directory;
  - stub upstreams on 127.0.0.1;
  - no Cloudflare credentials;
  - caps lowered with `--var`, so each cap is reached in seconds.
- **Then it hammers every endpoint:**
  - from one address;
  - as one install;
  - as a distributed attacker with a fresh address and install hash each
    time.
- **Then it restarts with every kill switch off,** and checks the local
  D1's global counters against the upstream calls the stubs saw.

Run on 2026-10-28 (exit 0), again after the `task/worker-privacy-fixes`
changes (POST /geocode, 19-row reports, 5-row events):

| Scenario                                                     | Sent | OK  | 429 (minute) | 429 (cap) | 503 | First refusal |
| ------------------------------------------------------------ | ---- | --- | ------------ | --------- | --- | ------------- |
| `/loops`, 1 address, 12 loads in a minute                    | 12   | 9   | 3            | 0         | 0   | 10            |
| `POST /geocode`, 1 address, 25 in a minute (20 answered 404) | 25   | 0   | 5            | 0         | 0   | 21            |
| `GET /geocode` (deprecated), 1 address, 25 in a minute       | 25   | 0   | 5            | 0         | 0   | 21            |
| `/park-scores`, 1 address, 25 in a minute                    | 25   | 20  | 5            | 0         | 0   | 21            |
| `/data`, 1 address, 620 cached ranges                        | 620  | 600 | 20           | 0         | 0   | 601           |
| `/loops`, 1 address, ORS share 16 calls                      | 8    | 5   | 0            | 3         | 0   | 6             |
| `/events`, 1 install from 6 addresses                        | 6    | 4   | 0            | 2         | 0   | 5             |
| `/loops`, distributed, cap 30 loads                          | 30   | 13  | 0            | 17        | 0   | 14            |
| `/route-home`, distributed, cap 15                           | 25   | 15  | 0            | 10        | 0   | 16            |
| `/reports`, distributed, 190 rows                            | 15   | 10  | 0            | 5         | 0   | 11            |
| `/events`, distributed, made-up labels, 2,400 rows           | 10   | 3   | 0            | 7         | 0   | 4             |
| `/park-scores`, distributed, 30k rows                        | 15   | 10  | 0            | 5         | 0   | 11            |
| `POST /geocode` misses, distributed, cap 10 (9 answered 404) | 15   | 0   | 0            | 6         | 0   | 10            |
| `/data` cache misses, distributed, 30 R2 reads               | 40   | 28  | 0            | 0         | 12  | 29            |
| Every kill switch off                                        | 6    | 0   | 0            | 0         | 6   | 1             |

**Checks after the run:**

- **openrouteservice:** 78 upstream calls. That is at most the budget of
  100, and equal to the D1 counter.
- **postcodes.io:** 10 calls, equal to the cap.
- **Global counters:** each at or under its cap. Loops 30 of 30, route-home
  15 of 15, report rows 190 of 190, event rows 2,331 of 2,400, park-score
  rows 30,000 of 30,000, R2 reads 30 of 30.
- **Kill switches:** no upstream call with every switch off.
- **Clean-up:** wrangler stopped, and port 8793 was free afterwards.

**Not shown by the script:**

- **The D1 per-IP limit for reports** (20 a day) coincides with the shared
  per-minute binding (20), so the binding refuses first. A test covers it:
  a refused address writes 0 rows.
- **The GraphHopper budget** is covered by tests: a spent budget falls back
  to ORS and never calls GraphHopper.

## Read path design: Worker route versus R2 custom domain

|                       | Worker route `GET /data/:file` + Cache API (chosen)  | R2 custom domain + Cache Rules                 |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| Needs                 | Nothing new: works on `*.workers.dev`                | A domain on Cloudflare (we don't have one yet) |
| Repeated range        | Cache hit: 0 R2 operations, but 1 Worker request     | CDN hit: 0 R2 operations and no Worker request |
| Cache misses          | **Capped**: 3k R2 reads a day, fails closed          | **Not capped**: every miss is a Class B read   |
| Allow-list            | In code, from `publish-files.json`                   | WAF rules (only a few on the Free plan)        |
| Per-IP limits         | Limiter binding and D1 counters                      | One rate-limiting rule on the Free plan        |
| Kill switch           | `DATA_SERVING=off` (a deploy), or remove the binding | Disable the domain in the dashboard            |
| Overwrite consistency | Keyed by ETag; changes within 5 minutes              | Stale until the TTL expires or a purge         |
| Tests                 | Local R2 and Cache API in `vitest-pool-workers`      | Can't be tested locally                        |

**Chosen: the Worker route.**

- It is the only option that can guarantee **$0** by itself (a hard
  daily read budget).
- It needs no domain, and it can be tested locally.
- Its cost is Worker requests on the free 100k a day: availability, not
  money.

Revisit at T27. If a domain exists and requests get tight, the cheapest hybrid
is a custom domain with a cache rule for the pins file only, behind a WAF rule
that allows only that path.

## Done on 2026-10-28 (owner approved)

- Workers is on the **Free** plan; the only subscription is "R2 Paid"
  (pay-as-you-go after the free allowance).
- R2 bucket `offlead-data` created in WEUR, empty; the r2.dev public URL is
  disabled; no custom domains; lifecycle rules `abort-stale-uploads` (1 day)
  and `delete-old-builds` (`builds/`, 35 days) added.
- Budget alerts (`billing_budget_alert`) at **$0.01** and **$1**, emailed to
  the account address, plus Cloudflare's default $10 alert.
- Still to do when publishing is approved: a CI token scoped to
  `offlead-data` (step 3), and the optional R2 usage notification (step 6).

## Owner: set up in the dashboard (step by step)

**Do these before turning on publishing or `DATA_SERVING`.**

1. **Check the Workers plan is Free.**
   1. Go to Workers & Pages → **Plans**. It should say **Free**.
   2. If it says Paid, ask before going further: the Free plan's hard stop
      is part of the guarantee.
2. **Lock down the bucket's public access.**
   1. Go to R2 → `offlead-data` → **Settings**.
   2. Under **Public Development URL**, make sure it is **Disabled**. If it
      isn't, select **Disable** and type `disallow`.
   3. Under **Custom Domains**, there should be **none**.
3. **Scope the CI token.**
   1. Go to My Profile → API Tokens.
   2. Give the CI token **R2 Object Read & Write on `offlead-data` only**.
   3. Keep it unset until you approve publishing (see `docs/runbook.md`).
4. **Add the lifecycle rules.** Run these in a terminal at
   `/Users/truteordare/code/offlead`; these commands act on the real bucket:

   ```sh
   pnpm --filter @offlead/worker exec wrangler r2 bucket lifecycle add offlead-data abort-stale-uploads "" --abort-multipart-days 1
   pnpm --filter @offlead/worker exec wrangler r2 bucket lifecycle add offlead-data delete-old-builds builds/ --expire-days 35
   pnpm --filter @offlead/worker exec wrangler r2 bucket lifecycle list offlead-data
   ```

   - The first rule only aborts **unfinished** uploads; it never deletes a
     finished file.
   - **Never add an `--expire-days` rule without a prefix:** it would delete
     the live PMTiles.

5. **Budget alerts** (account-wide, in dollars; they **notify** but never
   cap):
   1. Go to Manage Account → **Billing** → **Billable Usage** → **Create
      budget alert**.
   2. Name: `Offlead any spend`. Threshold: **$0.01**. Email: yours.
      Select **Save**.
   3. Add a second alert: `Offlead $1`, threshold **$1**.
   4. Cloudflare may already have made a default **$10** alert. Keep it, or
      lower it to $1.
   5. These alerts fire the day after the spend happens. Usage is processed
      daily.
6. **Usage notifications** (optional, if your account offers them): go to
   Notifications → **Add** → **Usage Based Billing**, pick **R2**, and set a
   threshold of 1,000,000 Class B operations.
7. **Check usage once a week** for the first month.
   1. Go to R2 → **Overview**. Storage, Class A and Class B should be far
      under 10 GB, 1M and 10M.
   2. Go to Manage Account → **Billing** → **Billable Usage**. It should
      show $0.00.
