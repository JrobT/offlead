# Spend audit (T33)

**Goal:** nothing can run up a bill, by accident or abuse. The founder enabled
R2 on 2026-10-28 and must never be charged for it.

This first pass covers **R2, Workers, D1 and openrouteservice**. Pages, the
GraphHopper host, Sentry and Play are still to do in the rest of T33.

Prices and allowances were checked in Cloudflare's docs on 2026-10-28. Check
them again before launch (T27).

## Summary

| Service             | Allowance (free)                          | Worst case per month under abuse, with these guards | Guard that caps it                                                                |
| ------------------- | ----------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------- |
| R2 storage          | 10 GB-month                               | **$0** (at most about 8 GiB at peak)                | Publish guard: only 3 known files, size caps, 4 GiB total                         |
| R2 Class A (writes) | 1M ops                                    | **$0** (a few thousand at most)                     | Only CI writes; the token covers one bucket; publishing is off                    |
| R2 Class B (reads)  | 10M ops                                   | **$0** (at most 620k)                               | `GET /data`: cache first, then a daily R2 read budget of 20,000 that fails closed |
| R2 egress           | Free                                      | **$0**                                              | n/a                                                                               |
| Workers (Free plan) | 100k requests a day                       | **$0**: Workers stops, it doesn't bill              | Free plan hard limit; per-IP limiters                                             |
| D1 (Free plan)      | 5M rows read and 100k written a day; 5 GB | **$0**: D1 stops, it doesn't bill                   | Free plan hard limit; the data budget uses at most 40k writes a day               |
| openrouteservice    | Free key, 2,000 directions a day          | **$0**: no payment method, quota refusals only      | Daily budget of 1,800, and 100 per IP; fails closed                               |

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
     per-IP daily allowance of 1,000 and of the **global daily budget of
     20,000 R2 reads**.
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
  - At most 20,000 reads a day, × 31 = 620k a month, through the Worker.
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
    capped by the 20k-a-day budget, so it's still $0, but pins would stop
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
    and `DATA_LIMITER` 600 per IP.
  - The D1 hourly and daily limits in `src/limits.ts`.
  - The kill switch for data.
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
  - The data budget writes 2 rows per R2 read, so it uses at most 40k of
    the 100k writes a day.
  - When D1 is out of writes, the ORS budget and the data budget **fail
    closed**: loops and pins stop, nothing is billed.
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
  - The budget fails closed (in `src/limits.ts`).
  - The key lives only in Worker secrets.
- **Worst case: $0.** Loops fall back to "Busy" until the UTC reset.

## Read path design: Worker route versus R2 custom domain

|                       | Worker route `GET /data/:file` + Cache API (chosen)  | R2 custom domain + Cache Rules                 |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| Needs                 | Nothing new: works on `*.workers.dev`                | A domain on Cloudflare (we don't have one yet) |
| Repeated range        | Cache hit: 0 R2 operations, but 1 Worker request     | CDN hit: 0 R2 operations and no Worker request |
| Cache misses          | **Capped**: 20k R2 reads a day, fails closed         | **Not capped**: every miss is a Class B read   |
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

## Founder: set up in the dashboard (step by step)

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
