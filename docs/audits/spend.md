# Spend audit (T33)

**Goal:** nothing can run up a bill, by accident or abuse. The founder enabled
R2 on 2026-10-28 and must never be charged for it.

The first pass (R2 part) covered **R2, Workers, D1 and openrouteservice**.
The second pass (T33b, limits) adds **every endpoint's worst case under
abuse**, the **daily D1 write and read budgets**, the **GraphHopper budget**,
the **kill switches** and the **abuse script**: see "Every endpoint under
abuse" below. Pages (now only the static brand site) and Play are still to
do; GitHub Actions is in the summary.

Prices and allowances were checked in Cloudflare's docs on 2026-10-28. Check
them again before launch (T27).

**Update 2026-10-29 (decision 67, no personal data on the server):** every
limit is now global. The per-minute Rate Limiting bindings, the per-address
daily shares (5% of each cap), the ORS and R2 per-IP shares and the
per-install limits are gone; so are `/geocode` (postcodes.io is called by the
app) and `/route-home` (the way home is worked out on the phone), with their
caps. Reports gain a per-park cap of 20 a day. No cap was raised; the caps
that remain sum to **52,400** D1 rows written a day (was 89,600), because no
call writes a per-subject counter any more. One caller can now spend a whole
cap and turn a feature away for everyone until 00:00 UTC: that costs
availability, never money, which is this audit's rule. The tables below are
updated; the 2026-10-28 abuse run further down is kept as history, and the
new run is in `docs/evidence/D67-worker/abuse-run.txt`.

## Summary

| Service             | Allowance (free)                           | Worst case per month under abuse, with these guards         | Guard that caps it                                                                                                               |
| ------------------- | ------------------------------------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| R2 storage          | 10 GB-month                                | **$0** (479 MiB today; at most about 8 GiB at peak)         | Publish guard: only 4 known files (pins, green, access-gb and the counts baseline), size caps, 4 GiB total                       |
| R2 Class A (writes) | 1M ops                                     | **$0** (at most 3,255; about 170 in practice)               | Only a publish writes (the Worker can't); about 34 a GB publish, 105 at the caps                                                 |
| R2 Class B (reads)  | 10M ops                                    | **$0** (at most 93k, 0.93%)                                 | `GET /data`: cache first, then a daily R2 read budget of 3,000 that fails closed                                                 |
| R2 egress           | Free                                       | **$0**                                                      | n/a                                                                                                                              |
| Workers (Free plan) | 100k requests a day                        | **$0**: Workers stops, it doesn't bill                      | Free plan hard limit                                                                                                             |
| D1 (Free plan)      | 5M rows read and 100k written a day; 5 GB  | **$0**: D1 stops, it doesn't bill                           | Free plan hard limit; global daily caps keep all endpoints under 90k writes a day                                                |
| openrouteservice    | Free key, 2,000 directions a day           | **$0**: no payment method, quota refusals only              | Daily budget of 1,800; fails open (20 a minute per isolate)                                                                      |
| GraphHopper host    | Oracle Always Free (London): 4 OCPU, 24 GB | **£0**: quota policy allows only Always Free sizes          | Oracle quota `always-free-only`, budget alert of 1 a month; never upgrade; call budget 450,000 a day                             |
| postcodes.io        | No longer used (2026-10-30)                | **$0**                                                      | Postcodes are looked up on the phone from files built into the Android app (no request at all)                                   |
| Sentry              | Removed (decision 67)                      | **$0**: no SDK, no DSN                                      | Nothing to cap                                                                                                                   |
| GitHub Actions      | GitHub Free (private repo)                 | **$0**: past the free minutes and storage, jobs don't start | Free plan. One `deploy` run failed to start with a billing message on 2026-10-31 (runbook, "A GitHub Actions job doesn't start") |

**These guards depend on four things staying true:**

- The account stays on **Workers Free**.
- **r2.dev public access stays disabled** and **no custom domain** is
  attached to the bucket.
- The Worker is the only reader.
- A publish (`publish-data.ts` from the Mac, or the weekly job, which
  uploads the same way, in parts) is the only writer.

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
     has it `on` since 2026-10-30 ("R2 is live" below); `off` stops every R2
     read.
   - **Allow-list.** It serves only `pins-gb.pmtiles`, `green-gb.pmtiles` and
     `access-gb.pmtiles` (T41), from `pipeline/publish-files.json`. It never lists the bucket.
   - **One closed range per request,** of at most 2 MiB. It never sends a
     whole file.
   - **Cache first.** Each range is cached for 30 days, keyed by the
     object's ETag. The ETag and size are cached for 5 minutes. A repeated
     range is **0 R2 operations**.
   - **One limit.** Each R2 read needs room in the **global daily budget of
     3,000 R2 reads** (T33b lowered it from 20,000: see "Every endpoint
     under abuse"). The per-IP limiter and daily share are gone since
     decision 67 (2026-10-29): a flood stops dog data for the day, at $0.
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
     - pins over 64 MiB, green over 1.5 GiB, the open access land archive over
       8 MiB or the baseline over 1 MiB;
     - a total over 4 GiB.
   - The job uploads exactly three keys (pins, green, open access land), plus
     the baseline.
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
  - Each publish overwrites the same 4 keys, capped at 4 GiB in total.
    During an overwrite both copies count for that day: at most 8 GiB.
  - A failed upload's parts are gone within 1 day (7 without the rule).
  - **Under 10 GB-month, so $0.**
- **Egress:** free.
- **Cost of abuse:** an attacker can spend the daily read budget, and then
  pins and green areas stop loading until 00:00 UTC ("Loops still work"). It
  costs **availability, never money**.

### Notes

- **workers.dev and the Cache API** (review S2).
  - Cloudflare's "How the cache works" page says Cache API operations on
    `*.workers.dev` may have no effect. The first pass read the docs as
    silent, and considered only `/data`.
  - If it does nothing there, it affects more than pins: every loop load
    is a full router fan-out (the loop-candidate cache), every dog-data range is an R2 read. All still capped, so still $0, but the
    caps run out sooner: the 3,000 daily R2 reads would last about 100
    sessions.
  - On day 1, run the runbook's "Day 1: does the cache work on
    `*.workers.dev`?" (a repeated `/loops` answers `"cached": true`; a
    repeated range answers `X-Offlead-Cache: HIT`). If not, move the Worker
    to a custom-domain route before turning `DATA_SERVING` on.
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
  - The global daily caps in `src/limits/` (since decision 67 there are no
    per-minute bindings and no per-IP or per-install limits).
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
  - `orsDailyBudget` of 1,800 a day (the per-IP share of 100 is gone since
    decision 67).
  - The budget **fails open** when its D1 counter can't be read (a D1
    error, D1 out of writes): each isolate may then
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

> **Since 2026-10-29 (decision 67):** steps 2 to 4 below are gone. A call
> passes the kill switch, then one D1 read checks that the endpoint's
> **global daily cap** has room for its worst case (reports: one statement
> that also counts the park's reports today), then it is charged what it
> wrote. Nothing counts an address or an install. The rest of this section
> and "One address" are the 2026-10-28 design, kept as history.

- **Cheapest refusal first.**
  1. A kill switch (an env var, no D1).
  2. The per-minute Rate Limiting binding (no D1).
  3. One D1 statement: the address's **daily share** of the endpoint's
     global cap, which also checks that the **global daily cap** has room
     for the call's worst case. Either refusal writes nothing.
  4. One D1 batch: the per-install counter, and the global counter for the
     caps charged up front (reports, geocode).
  5. Loops, the way home and events then charge their global counter **the
     rows they really wrote** (review M1); park scores, the rows their query
     read.
- **Every D1 row is under a global cap.** A refused request writes 0 rows
  (measured). An address over its share can't write per-install rows by
  rotating install hashes.
- **One address gets 5% of each cap a day** (`IP_DAILY_SHARE`, review M1),
  counted in the cap's units at each call's worst case, and never less than
  one request. It takes 20 addresses, not 1, to spend a cap and stop an
  endpoint for everyone until 00:00 UTC. See "One address" below.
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
    GraphHopper 600 a minute, `FAIL_OPEN_PER_MINUTE`). Set
    `GRAPHHOPPER_METERED=true` if the host ever bills per request: then the
    GraphHopper budget fails closed again.
  - The other global caps **fail open**: if D1 is down, the app still
    works.
  - Every fail-open logs `{"cause":"limits_unavailable","budget":…}` with
    the error's name only: no message, address or coordinates.

### Per endpoint

"Worst case" is an attacker hitting the global cap every day; since decision
67 one client is enough, since no limit counts a caller. Rows written count
the cron's later delete of each new counter row. They are measured against
the real local D1 in `apps/worker/test/spend.test.ts`. Caps from 2026-10-28
(review M1), per-subject limits removed 2026-10-29 (decision 67).

| Endpoint             | Global daily cap (D1)                                           | Other limit                | Upstream it guards             | Rows written at the cap | Real use                       |
| -------------------- | --------------------------------------------------------------- | -------------------------- | ------------------------------ | ----------------------- | ------------------------------ |
| `POST /loops`        | **30,000 rows written**, its GraphHopper reservations included  | none                       | ORS, GraphHopper               | **30,000**              | 6 rows a load, 12 with top-ups |
| ↳ ORS budget         | **1,800 calls**, fails open                                     | none                       | openrouteservice (2,000 a day) | 1,800 × 1 = **1,800**   | Only the fallback              |
| ↳ GraphHopper budget | **450,000 calls**, fails open unless metered                    | none                       | GraphHopper host               | inside loops            | 30 to 90 a load                |
| `POST /reports`      | **7,600 rows** = 633 reports, charged 12 each up front          | **20 a park a day** (L-11) | none                           | **7,600**               | 1 a walk                       |
| `GET /park-scores`   | **1.2M rows read** (each call counts at least 400): 3,000 calls | none                       | D1 reads                       | 3,000 × 1 = **3,000**   | 1 a loop load                  |
| `POST /events`       | **7,000 rows written**                                          | none                       | none                           | **7,000**               | 1 to 3 rows a batch            |
| `GET /data/:file`    | **3,000 R2 reads**, fails closed                                | none                       | R2 Class B                     | 3,000 × 1 = **3,000**   | Mostly cache hits              |
| **Total**            |                                                                 |                            |                                | **52,400** of 100k      |                                |

- **Under 90k planned.** The remaining 37.6k is margin for races, retries
  and a parks load (see the runbook). `test/spend.test.ts` fails if a cap
  or a measured cost pushes the total past 90k.
- **Loops and events are charged the rows they write** (review M1). Each
  call first needs room for its worst case (a load: 12 rows with both
  top-ups; events: 1 + 3 an event), then the global counter is charged what
  it wrote.
  - Measured: a load is **6 rows** (the global counter, its router
    reservation and its request id), and 12 with both follow-ups (3 each).
    So 30,000 rows serve **2,500 to 5,000 loads**, the same for walkers and
    attackers.
  - Follow-ups (the same request id) are free of the cap's check but are
    charged their 3 rows when they happen.
- **Reports are charged their worst case up front:** 12 rows (the park's
  day count 3 + 1 delete, the global counter 1, the report 3 + 1 purge, a
  park's first totals row 3), so 7,600 rows are 633 reports a day. A park's
  count and the global cap are checked in one statement: a refusal writes
  nothing.
- **GraphHopper reservations are inside the loops cap** (1 row per call).
  ORS reservations are bounded by the ORS budget: each reserves at least
  one call, and writes 1 row.
- **Park scores last as long as loops** (review S4): 3,000 calls at the
  400-row minimum, one per loop load; a call writes 1 row (the global
  counter, charged after the query).
- **Telemetry goes first:** events have the smallest budget, 7,000 rows,
  whatever labels an attacker makes up. `/events` stores only the labels
  the app sends; anything else is counted under `other`.
- **Hitting a cap answers 429 until 00:00 UTC.** The app shows "Busy",
  hides walkers' scores or pins, or keeps its events for later. The other
  endpoints keep working.
- **To grow,** raise the defaults in `src/limits/` and redo this table:
  the total must stay under 90k. The first to move are the data budget (if
  pins are moved off the Worker) and events.

### One address (review M1)

> **Superseded by decision 67 (2026-10-29):** no limit counts an address or
> an install any more, so there are no shares. One client can spend a cap,
> and that costs availability for the day, never money. Kept as history.

The table above is the distributed attacker. Before 2026-10-28 the audit
analysed only that case, and one address could do almost as much:

- **Before:** the per-IP limit of `/loops` was hourly (120 an hour, 2,880 a
  day) against a global cap of 1,500 loads, and install hashes are chosen
  by the client. One IPv4 address sending 2 loads a minute with random
  install hashes spent the cap in about 12.5 hours, and every `/loops` call
  in the world got 429 until midnight. `/route-home` fell the same way in
  10 hours; park scores, events and data fell to 3 to 10 addresses.
- **Now:** every global cap has a daily share per address of 5%
  (`IP_DAILY_SHARE`), counted in the cap's own units at each call's worst
  case. One address rotating install hashes is refused at its share (429
  until 00:00 UTC) while every other address carries on. It takes 20
  addresses to spend any cap. Tested for every capped endpoint in
  `test/limits.test.ts`, and shown by the abuse script.
- **GraphHopper** has no per-address counter (it would add rows to every
  call): one address's loads are capped by its loops share (75 loads, at
  most 36 GraphHopper calls each) and its way-home share (25), so about 9%
  of the 30,000 budget at most (`test/spend.test.ts`).
- **Carrier-grade NAT** shares one IPv4 address between many phones. 75
  loads a day per address is about 7 walkers' days; IPv6 counts by /64, so
  each subscriber has their own.
- **Alert:** the daily cron logs yesterday's use of every global cap, and a
  `cap_over_half` line for each at 50% or more (`wrangler tail`; the logs
  aren't persisted). A cap that keeps reaching half is the sign to raise it
  or to look for an attacker.

### Loading parks (operator writes, not an endpoint)

- The `parks` table is filled by `pipeline/scripts/load-parks.ts`: the
  first load by hand, then weekly by the `parks` job of `dog-data.yml`
  (`--max-writes 8000`, once a week; runbook, "Weekly parks refresh (CI)").
  It is not an endpoint, so it is not in the table above. D1 Free stops
  rather than bills, so its worst case is still $0.
- Each run reads the day's rows written (`wrangler d1 info`) and writes at
  most **10k worst case**.
- It refuses to take the day past **60k**, and it keeps 90k free for the app
  by default.
- GB is about 25.9k parks, 77.7k rows written in all, over about 9 days.
  Details are in `docs/evidence/PARKS/README.md`.

### The daily request budget (Workers Free, 100k)

- **A walker's day is about 120 requests**: 10 loads, 10 park-scores, 5
  event batches, 1 report, and about 100 data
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
  call counts the rows its query actually read, and at least 400 (1,000
  before review S4).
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
- **So the minimum charge dominates:** the 1.2M budget is 3,000 calls a
  day at the 400-row minimum (one per loop load, as many as the loops cap
  serves), whatever parks are loaded. It was 1,200 at a 1,000-row minimum,
  so scores stopped before loops did (review S4). The worst case is
  unchanged: 1.2M rows a day, and the D1 read total stays about 3.7M.
- **`MAX_BBOX_SPAN_DEGREES` stays 1.** The app asks for up to a 40 km
  radius (0.72°), and a wide box now costs only the scored parks in its
  band.
- **Needs D1 migration `0006_park_scores_position.sql`**, which the founder
  must approve before it is applied to the real D1. Apply it after 0005.

### Per-request subrequests (Workers Free: 50)

- **A cold `/loops` call with a request id** now makes 5 D1 round trips:
  - the follow-up check;
  - the address's share, gated on the global cap;
  - the install counter;
  - the request-id record with the global charge, in one batch;
  - the GraphHopper budget.
- A follow-up makes 3: the check, its deferred charge and its router
  budget.
- **That is the same count as before T33b.** The prune on the request path
  is gone (the daily cron prunes), and a batch is one round trip.
- **This counting is conservative.** Cloudflare's limits page also lists a
  separate 1,000 for "subrequests to internal services" (D1, KV, R2). If D1
  counts there, the Worker has plenty of headroom.
- **Since MORE-LOOPS (2026-10-30)** a GraphHopper call asks for 30 loops.
  The Cache API's `match` and `put` share the 50 with `fetch` (limits page,
  checked 2026-10-30), so GraphHopper loops are cached in **blocks of 30
  seeds**, one entry per router, grid square, distance bucket and block:
  a cold load is 1 block read, 30 GraphHopper calls, 1 block write and 4 D1
  round trips = **36**.
- The budget is fixed in `select.ts`: 50, less 5 for D1 (the request id's
  check, the cap's read, the record, the GraphHopper and ORS reservations),
  less 12 for a full ORS fallback (4 seeds: a cache read, a call and a write
  each) = **33 for GraphHopper**: blocks read and written plus one call a
  seed. A pool across two blocks drops to 29 calls (`fitGraphHopperSeeds`).
- **Worst case 48 to 49:** GraphHopper failing across two blocks (2 reads,
  29 calls, up to 2 writes) and the full ORS fallback (12) and D1 (at most 5).
  `test/loops.test.ts` counts it.
- **Six connections at once:** a Worker may wait on the headers of 6
  fetches at a time; the rest queue. 30 GraphHopper calls are 5 waves of
  10 to 30 ms each on the server, well inside GraphHopper's 3 s share.

## GraphHopper host: Oracle Always Free (chosen 2026-10-29, decision 69)

The host is Oracle Cloud Infrastructure, tenancy `ProperApps`, region UK
London (`uk-london-1`): one Ampere A1 VM (4 OCPU, 24 GB, 100 GB boot volume).
It costs £0 as long as the account stays inside Always Free. Three guardrails
make going outside it hard to do by accident:

| Guardrail                            | What it does                                                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quota policy `always-free-only`      | Caps the whole tenancy at 4 A1 OCPU, 24 GB A1 memory and 200 GB block storage, and **zero of every other compute shape**. Oracle refuses anything bigger or of another shape, so nobody can create a paid VM by mistake               |
| Budget `offlead-any-spend`           | A budget of 1 a month that emails the account owner at the first penny of actual **or forecast** spend. The email is the signal to act (runbook, "GraphHopper on Oracle")                                                             |
| **Never "Upgrade to Pay As You Go"** | The account is in Oracle's 30-day trial. At its end it becomes Always Free by itself, with the Always Free resources kept. Upgrading is the one step that makes billing possible, and is not needed. Nothing in this repo asks for it |

**Trial end.** The trial ends 30 days after sign-up. Trial credit lapses; the
Always Free VM and its boot volume stay. Expect a notice by email. Before it
ends, check (Governance, Quotas and Billing) that the quota policy and the
budget are still there and that the VM is an Always Free A1 shape. If Oracle
offers to upgrade, decline.

**Idle reclaim.** Oracle may reclaim an Always Free instance that stays idle
(its rule at the time of writing: 95th-percentile CPU, network and, on A1,
memory use all under 20% for 7 days). The JVM keeps a pre-touched heap of
about 6 GB resident, which is more than 20% of the VM's 24 GB, so the instance
does not count as idle. If it is reclaimed anyway, the Worker falls back to
openrouteservice (which has its own free cap) and the service is rebuilt from
the repo. Reclaim stops the service; it never bills.

**Traffic.** The call budget (`GRAPHHOPPER_DAILY_BUDGET`, 450,000 a day
since MORE-LOOPS, at most 14M a month at about 10 KB a response, about
140 GB) is far under Oracle's 10 TB of free outbound traffic a month. It is
sized so that the loops cap stops loads first (15,000 charged calls of 30).
Server time: 450k round trips at 10 to 30 ms is 1.3 to 3.8 core-hours of
the box's 96 a day. `GRAPHHOPPER_METERED` stays unset: the host is
fixed-price (£0).

**If an Oracle email reports a charge:** turn routing off at once
(`ROUTING_SERVING=off`, runbook), then follow the runbook's "GraphHopper on
Oracle" steps. Never respond by upgrading.

### What the choice changes (the options that were weighed)

- **The calls are already capped.** `GRAPHHOPPER_DAILY_BUDGET` defaults to
  450,000 a day (30,000 before MORE-LOOPS) and can only be lowered. It fails
  open on a D1 error unless `GRAPHHOPPER_METERED=true`. That is at most 14M
  requests a month. Each loop load uses 30 to 90.
- **What it costs depends on the host.** Oracle Always Free was chosen
  (above); the other candidates are kept here as the record, and are in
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
- **When D1 is down,** the GraphHopper budget fails open (600 calls a
  minute per isolate) unless `GRAPHHOPPER_METERED=true`, in which case it
  fails closed and loops fall back to ORS (which fails open), then the
  cache.

## Sentry

- **Removed (decision 67).** The app has no crash reporting and no Sentry SDK,
  DSN or ingest host, so it costs $0 and there is no quota to guard. The
  `properapps/offlead` project was deleted by the owner on 2026-10-30.

## Kill switches

One Worker variable per costly feature. When off, the route answers `503`
with `Retry-After: 3600` **before** it reads the body: no D1 row, no
upstream call. The runbook has the steps.

| Variable          | Routes                              | Default                                                       |
| ----------------- | ----------------------------------- | ------------------------------------------------------------- |
| `ROUTING_SERVING` | `POST /loops`                       | on (off only when set to `off`)                               |
| `REPORTS_SERVING` | `POST /reports`, `GET /park-scores` | on                                                            |
| `EVENTS_SERVING`  | `POST /events`                      | on                                                            |
| `DATA_SERVING`    | `GET /data/:file`                   | on in production since 2026-10-30 (on only when exactly `on`) |

## Abuse script

**2026-10-29 (decision 67):** the script now attacks as one plain client (no
address or install rotation: nothing counts a caller), checks that
`/geocode` and `/route-home` answer 404, the per-park report cap, and that no
D1 counter is keyed by a caller. Run on the D67 branch, exit 0; the output is
`docs/evidence/D67-worker/abuse-run.txt`. Lowered caps: loops 120 rows, ORS
15 calls, reports 300 rows, events 60 rows, park scores 12,000 rows read,
R2 30 reads.

| Scenario                                                | Sent | OK  | 404 | 429 | 503 |
| ------------------------------------------------------- | ---- | --- | --- | --- | --- |
| `/geocode` (GET, POST) and `/route-home`                | 3    | 0   | 3   | 0   | 0   |
| `/loops`, the same square twice (second from the cache) | 2    | 2   | 0   | 0   | 0   |
| `/loops`, fresh squares                                 | 30   | 4   | 0   | 13  | 13  |
| `/reports`, 21 on one park                              | 21   | 20  | 0   | 1   | 0   |
| `/reports`, other parks, to the write budget            | 10   | 4   | 0   | 6   | 0   |
| `/events`, made-up labels                               | 40   | 28  | 0   | 12  | 0   |
| `/park-scores`                                          | 35   | 30  | 0   | 5   | 0   |
| `/data`, 50 reads of one range                          | 50   | 50  | 0   | 0   | 0   |
| `/data` cache misses                                    | 40   | 28  | 0   | 0   | 12  |
| `/loops` without `LIMITS_SECRET`                        | 8    | 8   | 0   | 0   | 0   |
| `/loops`, a load and 2 top-ups, with and without secret | 6    | 6   | 0   | 0   | 0   |
| Every kill switch off                                   | 5    | 0   | 0   | 0   | 5   |

Every counter stayed at or under its cap, and every D1 key was a global
counter, a park's day count or a request id.

**The 2026-10-28 run, before decision 67 (history):**

- **Run it with** `node apps/worker/scripts/abuse.ts`. It defaults to
  `--url http://127.0.0.1:8793` and refuses any URL that isn't http on
  localhost.
- **It starts its own `wrangler dev --local`:**
  - throwaway state directories;
  - stub upstreams on 127.0.0.1;
  - no Cloudflare credentials.
- **Then it hammers every endpoint, in four runs of the Worker:**
  - bursts from one address, at the production caps (the per-minute
    bindings);
  - on a fresh state with the caps lowered with `--var`: one address
    rotating install hashes against its daily share of each cap (review
    M1), then a distributed attacker with a fresh address and install hash
    each time;
  - with no `LIMITS_SECRET`, so the ORS budget can't be read: loops must
    still be served, up to the per-isolate cap (review M2);
  - with every kill switch off.
- **Then it checks** the local D1's global counters and each address's
  largest share against the caps, and the upstream calls the stubs saw.

Run on 2026-10-28 after the review fixes (`fix/worker-review`), exit 0.
Lowered caps: loops 2,000 rows, route-home 300 rows, ORS 400 calls and 10
per address, reports 190 rows, events 600 rows, park scores 12,000 rows
read, geocode 10, R2 30 reads.

| Scenario                                                     | Sent | OK  | 429 (minute) | 429 (day) | 503 | First refusal |
| ------------------------------------------------------------ | ---- | --- | ------------ | --------- | --- | ------------- |
| `/loops`, 1 address, 12 loads in a minute                    | 12   | 9   | 3            | 0         | 0   | 10            |
| `POST /geocode`, 1 address, 25 in a minute (20 answered 404) | 25   | 0   | 5            | 0         | 0   | 21            |
| `GET /geocode` (deprecated), 1 address, 25 in a minute       | 25   | 0   | 5            | 0         | 0   | 21            |
| `/park-scores`, 1 address, 25 in a minute                    | 25   | 20  | 5            | 0         | 0   | 21            |
| `/data`, 1 address, 620 cached ranges                        | 620  | 600 | 20           | 0         | 0   | 601           |
| `/loops`, 1 address, ORS share 10 calls (3 a load)           | 8    | 3   | 0            | 5         | 0   | 4             |
| `/loops`, 1 address rotating install hashes (share 5 loads)  | 8    | 5   | 0            | 3         | 0   | 6             |
| `/route-home`, 1 address (share 2 calls)                     | 5    | 2   | 0            | 3         | 0   | 3             |
| `/reports`, 1 address rotating install hashes (share 1)      | 3    | 1   | 0            | 2         | 0   | 2             |
| `/events`, 1 address rotating install hashes (share 2 calls) | 5    | 2   | 0            | 3         | 0   | 3             |
| `/park-scores`, 1 address (share 1 call)                     | 3    | 1   | 0            | 2         | 0   | 2             |
| `POST /geocode` misses, 1 address (share 1)                  | 3    | 0   | 0            | 2         | 0   | 2             |
| `/data` cache misses, 1 address (share 2 R2 reads)           | 3    | 1   | 0            | 2         | 0   | 2             |
| `/loops`, distributed, cap 2,000 rows                        | 200  | 133 | 0            | 67        | 0   | 134           |
| `/route-home`, distributed, cap 300 rows                     | 60   | 47  | 0            | 13        | 0   | 48            |
| `/reports`, distributed, 190 rows                            | 15   | 8   | 0            | 7         | 0   | 9             |
| `/events`, distributed, made-up labels, 600 rows             | 80   | 43  | 0            | 37        | 0   | 44            |
| `/park-scores`, distributed, 12,000 rows read                | 35   | 28  | 0            | 7         | 0   | 29            |
| `POST /geocode` misses, distributed, cap 10 (8 answered 404) | 15   | 0   | 0            | 7         | 0   | 9             |
| `/data` cache misses, distributed, 30 R2 reads               | 40   | 27  | 0            | 0         | 13  | 28            |
| `/loops`, ORS budget unreadable (no `LIMITS_SECRET`)         | 22   | 20  | 0            | 0         | 2   | 21            |
| Every kill switch off                                        | 6    | 0   | 0            | 0         | 6   | 1             |

In every "1 address" row, a call from another address right after was
served.

**Checks after the run:**

- **openrouteservice:** 198 upstream calls, under the budget of 400, and
  equal to the D1 counter.
- **postcodes.io:** 10 calls, equal to the cap.
- **Global counters:** each at or under its cap. Loops 1,992 of 2,000 rows,
  route-home 297 of 300, report rows 190 of 190, event rows 597 of 600,
  park-score rows 12,000 of 12,000, R2 reads 30 of 30.
- **Shares:** the largest any address used was at or under its share for
  every cap (loops 100 of 100 rows, route-home 12 of 15, reports 19 of 19,
  events 28 of 30, park scores 400 of 600, geocode 1 of 1, R2 2 of 2).
- **Fail open:** with the ORS budget unreadable, 20 loads were served (20
  ORS calls), then "busy" for the rest of the minute.
- **Kill switches:** no upstream call with every switch off.
- **Clean-up:** wrangler stopped, and port 8793 was free afterwards.

**Not shown by the script:**

- **The per-install limits** of reports (20 a day) and events (200 a day)
  are covered by tests: one address's share now refuses first.
- **The GraphHopper budget** is covered by tests: a spent budget falls back
  to ORS and never calls GraphHopper; with D1 down it fails open, or closed
  when `GRAPHHOPPER_METERED=true`.

## R2 is live (2026-10-30)

The owner's instruction: "Dog data on R2 — ensure there's also a
budget/blocker/reminder email in place before it would cost money." Every
guard below was checked **before** the first write.

**Reminder emails (two kinds):**

- **Budget alerts** (`cf alerting policies list`, 2026-10-30): three
  `billing_budget_alert` policies, enabled, emailing the account address:
  "Offlead any spend" at **$0.01**, "Offlead $1" at **$1**, and Cloudflare's
  default at **$10**. They fire the day after money is spent.
- **Usage alerts before any money:** Cloudflare's per-product usage
  notifications (`billing_usage_alert`) need a paid plan. Instead,
  `.github/workflows/r2-usage.yml` runs daily at 06:41 UTC, reads the
  month-to-date Class A and Class B operations and the peak day's storage
  for the whole account from Cloudflare's GraphQL analytics
  (`pipeline/lib/r2-usage.ts`), and **fails at 50% of any free allowance**
  (500k Class A, 5M Class B, 5 GB), so GitHub emails the owner. An action
  type it doesn't know counts as Class A. It skips with a notice until
  `data-prod` has `CLOUDFLARE_ANALYTICS_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
  Run locally on 2026-10-30 before the upload: Class A 7, Class B 18,
  storage 0 for October.

**Blocker (in the app):**

- `GET /data` reads R2 only on a cache miss, and only with room in the
  global `data-r2` budget of **3,000 reads a UTC day**, which fails closed
  (D1 down means data off). A dashboard value can only lower it.
- The Worker only ever calls `head` and `get` on the bucket (`src/data.ts`
  is the one place that touches `env.DATA`; `test/data.test.ts` records
  every R2 call). It never lists, writes or deletes.
- Kill switch `DATA_SERVING=off` (runbook).

**Bucket hygiene** (wrangler, 2026-10-30): r2.dev public access disabled; no
custom domains; lifecycle rules `abort-stale-uploads` (1 day),
`delete-old-builds` (`builds/`, 35 days) and Cloudflare's default 7-day
multipart abort. No rule expires the live files. Workers is on Free: the
account's only subscription is "R2 Paid" (`cf accounts subscriptions get`).

**What was uploaded** (2026-10-30, from the Mac with
`apps/worker/scripts/publish-data.ts`: the publish guard, then the drop check
with no baseline allowed once, then the uploads; ETags match the local
files' MD5s):

| Key                | Bytes       | How                    | Class A |
| ------------------ | ----------- | ---------------------- | ------- |
| `pins-gb.pmtiles`  | 6,444,708   | one put                | 1       |
| `green-gb.pmtiles` | 492,182,182 | 30 parts of 16 MiB     | 32      |
| `counts-gb.json`   | 506         | one put (the baseline) | 1       |
| **Total**          | 498,627,396 | (475.5 MiB, 0.50 GB)   | **34**  |

Built 2026-10-28 from OSM of 2026-10-27 and OS Open Greenspace 2026-04.
**T38 (published by the `dog-data` run of 2026-10-30, 19:43 UTC; its log shows
`pins-gb.pmtiles` at 8,003,798 bytes):** the same extract with vets, dog cafes, bag
dispensers and the `rules` layer builds `pins-gb.pmtiles` at 7,998,554 bytes
(+1,553,846, 12% of its 64 MiB cap), `green-gb.pmtiles` at 492,182,213 (31
bytes more: its description) and `counts-gb.json` at 698: 500,181,465 bytes in
all (477.0 MiB), the same three puts and 34 Class A operations, and no new
object. Details: `docs/evidence/T38/README.md`.
**T41 (published by the same run: `access-gb.pmtiles`, 2,019,757 bytes, 35
Class A in all): open access land.** `access-gb.pmtiles` is a fourth
object, England's CRoW access land (Natural England, OGL v3.0): measured
**2,019,789 bytes (1.93 MiB)** from the 2026-10 layer (42,054 features, a 113 MB
download), 994 z11 tiles, the largest 23 KB. Its cap is **8 MiB** (four times
the measured size; `publish-files.json`). One put, 1 Class A. With it the
publish is 502,201,254 bytes in all (478.9 MiB, 0.50 GB) and 35 Class A, against
the 4 GiB total cap, the 10 GB-month free storage and the 1M free Class A.
Class B: no new daily limit. The archive is read through the same
`GET /data/:file` route, so its misses count against the same 3,000-reads-a-day
budget (a first loop in an area is a header, a directory and 1 to 4 tiles,
about 6 reads, then cached for 30 days), and the worst case in the table below
is unchanged. Details: `docs/evidence/T41/README.md`.

Cloudflare's object API (and `wrangler r2 object put`) stops at 300 MiB, so
the green file goes up in parts through a Worker binding (Wrangler's remote
bindings).

**Worst case a month, at the caps** (R2's free tier is 10 GB-month, 1M
Class A, 10M Class B; the r2-usage job alerts at half):

| Measure | Worst case                                                                                     | Share of free | Under the 50% alert?                                                  |
| ------- | ---------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------- |
| Class B | 3,000 a day x 31 = 93,000 from the Worker, plus 5 a publish (baseline read, 4 size checks)     | 0.93%         | Yes, by 54x                                                           |
| Class A | 0 from the Worker; 105 a publish at the size caps (34 today); even daily, 31 x 105 = 3,255     | 0.33%         | Yes, by 150x                                                          |
| Storage | 4 GiB cap (4.29 GB) held all month: 4.3 GB-month; up to 8.6 GB for the minutes of an overwrite | 43%           | Yes; the job's peak-day test (5 GB) would flag such a day, on purpose |

So the caps can't reach the free tier, and none needed lowering. Today's
real numbers are far smaller: 0.5 GB stored, about 34 Class A a publish.

## Read path design: Worker route versus R2 custom domain

|                       | Worker route `GET /data/:file` + Cache API (chosen)  | R2 custom domain + Cache Rules                          |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| Needs                 | Nothing new: works on `*.workers.dev`                | A domain on Cloudflare (`offlead.uk`, since 2026-10-31) |
| Repeated range        | Cache hit: 0 R2 operations, but 1 Worker request     | CDN hit: 0 R2 operations and no Worker request          |
| Cache misses          | **Capped**: 3k R2 reads a day, fails closed          | **Not capped**: every miss is a Class B read            |
| Allow-list            | In code, from `publish-files.json`                   | WAF rules (only a few on the Free plan)                 |
| Per-IP limits         | None since decision 67 (a global daily budget only)  | One rate-limiting rule on the Free plan                 |
| Kill switch           | `DATA_SERVING=off` (a deploy), or remove the binding | Disable the domain in the dashboard                     |
| Overwrite consistency | Keyed by ETag; changes within 5 minutes              | Stale until the TTL expires or a purge                  |
| Tests                 | Local R2 and Cache API in `vitest-pool-workers`      | Can't be tested locally                                 |

**Chosen: the Worker route.**

- It is the only option that can guarantee **$0** by itself (a hard
  daily read budget).
- It needs no domain, and it can be tested locally.
- Its cost is Worker requests on the free 100k a day: availability, not
  money.

Revisit if requests get tight: the domain now exists (`offlead.uk`), and the cheapest hybrid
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
- ~~Still to do for the weekly publish: a CI token (step 3), and an upload
  step that works over 300 MiB.~~ Done 2026-10-30: the token
  `offlead-ci-data-publish` is set and the job uploads in parts (runbook,
  "Kill switch: the weekly R2 publish"). The R2 usage notification (step 6)
  needs a paid plan: the `r2-usage` job replaces it (2026-10-30).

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
3. **Scope the CI tokens.** One account-owned token per job, with the exact
   permissions in `docs/runbook.md`, "Automatic deploys" (step 2). The
   publish token (`offlead-ci-data-publish`) is set: publishing is on, and
   deleting it turns the publish off. All three tokens (deploy, analytics,
   data publish) **expire on 2027-10-30**; renew them from 2027-10-23. (A bucket-only "Object Read & Write" R2 token, the plan
   here before, can't be used: Cloudflare allows those permissions on the
   S3 API only, and the job uploads with Wrangler.)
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
6. **Usage notifications:** Cloudflare's per-product "Usage Based Billing"
   notifications need a paid plan, so this account can't have them. The
   daily `r2-usage` GitHub job does the same job instead ("R2 is live"
   below): give `data-prod` a `CLOUDFLARE_ANALYTICS_TOKEN` (an account
   token with **Account Analytics: Read** only) and `CLOUDFLARE_ACCOUNT_ID`.
7. **Check usage once a week** for the first month.
   1. Go to R2 → **Overview**. Storage, Class A and Class B should be far
      under 10 GB, 1M and 10M.
   2. Go to Manage Account → **Billing** → **Billable Usage**. It should
      show $0.00.

## openrouteservice terms (checked 2026-10-30)

Checked for decision 66 (the commercial-terms question, moved to post-release).
Read: HeiGIT's [Terms of Service](https://account.heigit.org/info/tos) and
[Plans](https://account.heigit.org/info/plans) (both on the current account
site; the old `openrouteservice.org/terms-of-service/` and `/plans/` pages now
return 404), plus the ask.openrouteservice.org announcements on the move to
`api.heigit.org`. **Not checked:** the account FAQ and the dashboard, which
may say more. Nothing here is legal advice.

**Verdict: allowed as it is used today (free Standard plan, fallback only),
with one required fix: add the ORS attribution line.**

1. **Free plan, free consumer app.** Allowed on what is published.
   - Plans: the Standard plan is "Free to use for everyone" at 0 €, with
     Directions V2 at **2,000 a day and 40 a minute**. This matches the limits
     in this file.
   - No "no commercial use" clause appears on the Plans page or in the Terms
     now. The Collaborative plan (10,000 a day) is for "humanitarian,
     academic, governmental, or not-for-profit" users; Offlead doesn't need it.
   - Older sources (a forum thread, third-party plan listings, an old
     "Commercial use not allowed" line on the plans page) conflict with this.
     The current pages are the authority, and they can change at any moment:
     "We reserve the right to modify these Terms at any time".
   - Usage rules we must keep: no use that could "damage or overburden" the
     service; one account per person; and "Transmit personal data (apart from
     the data required by the HeiGIT account management)" is prohibited. We
     send only a 500 m grid-square centre and a rounded length, never a
     person's position, from Cloudflare's address (privacy policy says the
     same), so this holds.
2. **Caching (24 h per square, shared between users).** The Terms are
   **silent**: no clause allows or forbids storing results. The only related
   text is that results "are licensed under CC-BY-SA 4.0", a licence that
   permits copying and sharing with attribution. A 24 h shared cache also
   cuts load on ORS. Low risk. No clause needs to be quoted against it.
3. **Attribution (required, not shown today).**
   - ORS: "© openrouteservice by HeiGIT | Data from OpenStreetMap", "displayed
     in the map image itself or elsewhere", in the app or site.
   - OSM/ODbL: "© OpenStreetMap contributors" with a link to the
     [copyright page](https://www.openstreetmap.org/copyright), also required
     by the Terms (they pass the OSMF Terms of Use through).
   - **Today:** `apps/web/src/features/loops/MapCredits.tsx` lists only
     OpenStreetMap contributors, OpenFreeMap and OpenMapTiles. The landing
     page footer is the same. The privacy policy
     (`apps/web/src/legal/content.ts`, lines 197, 229, 245) names
     openrouteservice/HeiGIT as a processor, which is **not** attribution.
     So **OSM is covered; ORS attribution is missing.**
4. **If Offlead earns money.** The published Terms and Plans don't change at
   that point: nothing separates commercial from non-commercial use. But the
   Standard plan is limited ("Restrictions apply") and is offered without
   support or a service level; HeiGIT may change the terms at any time, and
   older sources say commercial users should contact enquiry@openrouteservice.org.
   Before income, re-read the Terms and Plans, and ask HeiGIT in writing
   whether fallback use in a monetised app is fine on Standard. Keep the
   fallback optional: GraphHopper stays primary, and the app already works
   when ORS is refused ("busy").
5. **Anything else.**
   - **CC-BY-SA 4.0 on results** (share-alike). Route lines we cache and
     return are, in their terms, ShareAlike material. We don't publish a route
     dataset, and attribution is the practical duty; but do not offer the
     cached ORS loops as a bulk download or API, and note this in any future
     data-licence review.
   - **Key sharing:** not mentioned in the Terms; the key is only in Worker
     secrets, one account, which fits "one single account".
   - **Server-side use:** not restricted.
   - **Repeated limit hits** can lead to a block or account removal; the
     1,800-a-day budget and per-minute fail-open cap (above) already keep us
     under 2,000 and 40.
   - **Safety disclaimer:** ORS says not to use it as the sole source for
     "crucial" routing; a dog-walk loop is not that, and the app's terms
     should keep their usual "routes may be wrong" wording.
   - **URL:** `api.openrouteservice.org` was deprecated on 2026-04-28 and cut
     to 10% quota on 2026-08-27; the forum gives shutoff dates of 2026-09-28
     and later 2026-11-02 to 06. We already use `api.heigit.org`, so nothing
     to do. The comment in `apps/worker/src/router/ors.ts` says November 2026;
     it is close enough.

**Required action (code, not done here):**

- Add `© openrouteservice by HeiGIT` (link to https://openrouteservice.org) to
  the `CREDITS` list in `MapCredits.tsx`, with a test update in
  `MapCredits.test.tsx` and the e2e specs that read the credits. Simplest:
  show it always. If it should show only for routes that came from ORS, the
  loops response must carry the router id (it does not today).
- Optional: the same line in the landing page footer
  (`apps/web/landing/index.html`) and a sentence in the legal credits text
  (`content.ts`, around line 331).
- Re-check these two pages before release and before any income (T27).
