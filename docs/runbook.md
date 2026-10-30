# Runbook

What to do when something costs money, or might. Spend limits and allowances:
[`docs/audits/spend.md`](audits/spend.md).

## Kill switch: dog data (R2)

`GET /data/:file` serves the dog-pins and green-area PMTiles from R2. It reads
R2 only when the Worker variable `DATA_SERVING` is exactly `on`.

- With any other value, or none, every request answers `503` **without
  touching R2**. The app hides pins and green shading; loops still work.
- **Dog data is live since 2026-10-30** (owner's OK): `wrangler.toml` sets it
  `on` in `[env.production]` as well as for local development (local R2
  only). The bucket holds `pins-gb.pmtiles`, `green-gb.pmtiles` and the
  baseline `counts-gb.json` (sizes and the guards:
  [`docs/audits/spend.md`](audits/spend.md), "R2 is live").
- The web app reads it only when built with `VITE_DATA_BASE` (see "Deploy"
  below); without it the app shows no pins and sends no data request.

### Turn data off (fast, from the dashboard)

1. Go to Workers & Pages → `offlead-worker-production` → **Settings** →
   **Variables and Secrets**.
2. Edit `DATA_SERVING`, set it to `off`, and select **Deploy**. It takes
   effect within seconds.
3. Check it:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Range: bytes=0-1' \
     https://<worker-host>/data/pins-gb.pmtiles
   ```

   The answer should be `503`.

4. Set `DATA_SERVING = "off"` in `[env.production.vars]` in
   `apps/worker/wrangler.toml` as well. Otherwise the next
   `wrangler deploy --env production` turns it back on.

**If the dashboard isn't reachable:** change `wrangler.toml` as in step 4,
then run `pnpm --filter @offlead/worker exec wrangler deploy --env production`.

**Belt and braces:** removing the `DATA` R2 binding from the Worker (same
Settings page, **Bindings**) also answers `503`. Then no code path can reach
the bucket.

### Turn data back on

**Before you start, all of these must be true:**

- The dashboard steps in `docs/audits/spend.md` still hold: Workers on Free,
  r2.dev disabled, no custom domain, lifecycle rules, budget alerts
  (`cf alerting policies list` shows $0.01, $1 and $10).
- `pins-gb.pmtiles` and `green-gb.pmtiles` are in the bucket (the last
  `publish-data.ts` run printed each one's size and ETag).
- Whatever turned it off (a bill, an alert, the r2-usage job) is understood.

**Then:**

1. Set `DATA_SERVING = "on"` under `[env.production.vars]` and deploy.
2. Make the same request twice and check the `X-Offlead-Cache` header. The
   first answer should be `MISS` and the second `HIT`:

   ```sh
   for i in 1 2; do
     curl -s -D - -o /dev/null -H 'Range: bytes=0-16383' -H 'Origin: https://offlead.pages.dev' \
       https://<worker-host>/data/pins-gb.pmtiles | grep -iE '^(HTTP|x-offlead-cache|content-range)'
   done
   ```

   If the second is still `MISS`, the Cache API isn't working on this host.
   It still costs $0 (the daily R2 read budget caps it), but tell the
   developer.

### Refresh the dog data (from the Mac)

The weekly Action can't publish yet (see "Kill switch: the weekly R2
publish"), so a refresh is a manual run from this Mac, logged in with
`wrangler login`:

1. Build: `pnpm pipeline:build -- --country gb` (about 10 minutes, no R2).
   It writes `pipeline/out/pins-gb.pmtiles`, `green-gb.pmtiles` and
   `counts.json`.
2. Copy those three files into an empty folder (the guard refuses any other
   `*.pmtiles` next to them), then a dry run. It runs the publish guard and
   prints the uploads and their Class A operations; it calls nothing:

   ```sh
   node apps/worker/scripts/publish-data.ts --dir <folder> --dry-run
   ```

3. The real run. It checks the counts against the baseline in the bucket
   (more than a 20% drop in any category stops it), uploads the tiles, then
   the baseline, and checks each object's size:

   ```sh
   node apps/worker/scripts/publish-data.ts --dir <folder> --i-understand-this-writes-to-production
   ```

   - It never lists the bucket and never deletes an object. Files over
     16 MiB go up in parts (Cloudflare's object API, and so
     `wrangler r2 object put`, stops at 300 MiB; green is about 470 MiB).
   - A GB publish is about 34 Class A operations. The Worker sees the new
     ETag within 5 minutes; cached ranges of the old build are simply never
     asked for again.
   - `--allow-no-baseline` is only for a bucket with no `counts-gb.json`
     (the first publish, 2026-10-30).

### Tune the data limits without a code change

These Worker variables can be set the same way as `DATA_SERVING`:

- `DATA_R2_DAILY_BUDGET`: R2 reads a day for all callers. The default is
  3000, and it fails closed. There is no per-address share any more
  (decision 67): a flood stops dog data for the day, and costs nothing.

This variable can only **lower** the limit. The Worker ignores a value
above the default, because the defaults are sized together (see "Daily
caps" below). If `DATA_R2_DAILY_IP_SHARE` is still set in the dashboard,
delete it: it is ignored.

## Kill switches: routing, reports, events

One Worker variable per feature. Each is **on** unless set to `off` (`OFF`,
`false`, `0` and `no` also count as off). When off, the routes answer `503`
with `Retry-After: 3600` before reading the request: no D1 row, no upstream
call.

| Variable          | Turns off                                        | What the app does                                        |
| ----------------- | ------------------------------------------------ | -------------------------------------------------------- |
| `ROUTING_SERVING` | `POST /loops` (openrouteservice and GraphHopper) | "Busy" on loops; the way home is worked out on the phone |
| `REPORTS_SERVING` | `POST /reports` and `GET /park-scores`           | No off-lead question; cards keep their estimates         |
| `EVENTS_SERVING`  | `POST /events`                                   | Keeps its counters and retries an hour later             |

The Worker has no `/geocode` or `/route-home` any more (decision 67): the app
asks postcodes.io itself and finds the way home on the phone.

`wrangler.toml` sets all three to `on`, locally and in `[env.production]`.

### Turn a feature off (fast, from the dashboard)

1. Go to Workers & Pages → `offlead-worker-production` → **Settings** →
   **Variables and Secrets**.
2. Edit the variable (for example `ROUTING_SERVING`), set it to `off`, and
   select **Deploy**. It takes effect within seconds.
3. Check it. The answer should be `503`:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' \
     -d '{}' https://<worker-host>/loops
   ```

4. Set the same value under `[env.production.vars]` in
   `apps/worker/wrangler.toml`. Otherwise the next deploy turns it back on.

**Turn it on again:** set the variable back to `on` (in the dashboard and in
`wrangler.toml`), and deploy.

**When to use which:**

- A bill or an alert from the **GraphHopper host** (Oracle: see "GraphHopper
  on Oracle") or **openrouteservice**: turn routing off.
- **D1 writes running out** (Workers & Pages → D1 → `offlead` → Metrics):
  turn events off first, then reports. Loops keep working.
- **Everything at once:** turn all four off (with `DATA_SERVING`).

## GraphHopper on Oracle

The router behind `POST /loops` (decision 45) runs on **Oracle Cloud
Infrastructure, Always Free, UK London (`uk-london-1`)**: one Ampere A1 VM
(4 OCPU, 24 GB, 100 GB disk, Ubuntu 22.04), in the tenancy `ProperApps`. The
compose file is `services/graphhopper/deploy/docker-compose.yml` (GraphHopper
and Caddy). Why Oracle, the guardrails and the hostname: decision 69,
`services/graphhopper/README.md`, and [`docs/audits/spend.md`](audits/spend.md).
Never write the server's IP, its sslip.io name, the token or the owner's email
in a tracked file; use `<ip>.sslip.io` as the pattern.

- **Hostname.** `<ip>.sslip.io` (a free name that resolves to the server's IP)
  until there is a domain. It is the Worker secret `GRAPHHOPPER_URL`; the token
  is the Worker secret `GRAPHHOPPER_TOKEN` and `GRAPHHOPPER_TOKEN` in the VM's
  `deploy/.env`.
- **SSH.** From the owner's Mac only (the firewall allows port 22 from that one
  address; if the Mac's address changes, update the rule in the VCN security
  list), with the key `~/.ssh/offlead-gh`:
  `ssh -i ~/.ssh/offlead-gh ubuntu@<ip>`. The repo is in `/opt/offlead`; the
  compose file is in `/opt/offlead/services/graphhopper/deploy`.
- **Health check.** `curl -s https://<host>/health` answers `OK`. If it
  doesn't, the Worker is already using openrouteservice. On the VM:
  `docker compose ps` and `docker compose logs --tail 50 graphhopper` (the logs
  hold no coordinates).
- **Privacy and token check** (after any deploy, update or token change):
  `services/graphhopper/check-endpoint.sh https://<host> "$GRAPHHOPPER_TOKEN"`.
  It must see `401` without the token, `404` for other paths and `200` for a
  round trip with it.
- **Weekly update.** A cron line on the VM runs `deploy/update.sh` on Sundays
  at 03:00 UTC (build the graph, restart, wait healthy, roll back if not). The
  live server and the build do not fit in 24 GB together, so it stops
  GraphHopper for the build and starts it again afterwards, even when the build
  fails; meanwhile loops come from openrouteservice and `/health` answers 502. It
  logs to `/opt/offlead/gh-update.log`. Check that the log's last run says it
  finished, and run `check-endpoint.sh`. For the code (jar, config, models):
  `git pull && docker compose build && docker compose up -d`.
- **Token rotation.** `openssl rand -hex 32` (hex only). Put the new value in
  `deploy/.env` on the VM, run `docker compose up -d caddy`, then
  `wrangler secret put GRAPHHOPPER_TOKEN` (from `apps/worker`). Do the two
  steps one right after the other: between them the proxy answers `401` and the
  Worker falls back to openrouteservice. Then run `check-endpoint.sh`.
- **If the instance is reclaimed or gone.** Oracle may reclaim an idle Always
  Free instance (the JVM's pre-touched 6 GB heap is there to keep it from
  looking idle). Loops keep working through openrouteservice, within its daily
  budget, but with plainer routes. To restore: create a new Always Free A1 VM
  in the same tenancy (the quota allows exactly one of this size, so remove the
  old one first), install Docker, clone the repo, copy `deploy.env.example` to
  `.env`, set `GH_DOMAIN` (the new IP's sslip.io name), a new token and the
  memory values (the example's suit 24 GB), then `docker compose build`,
  `./update.sh` (the first graph, with the build's memory limit),
  `docker compose up -d`, `check-endpoint.sh`, and update both
  Worker secrets (`GRAPHHOPPER_URL`, `GRAPHHOPPER_TOKEN`). If Oracle has no
  capacity ("out of capacity"), try again later or another availability
  domain; a small paid VPS is the alternative (README, "B"), a decision for
  the owner because it costs money.
- **If Oracle emails a charge alert** (the budget `offlead-any-spend` fires at
  the first penny of actual or forecast spend):
  1. Turn routing off (`ROUTING_SERVING=off`, above) if you can't tell the
     cause quickly. Loops then say "busy"; nothing bills.
  2. In the Oracle console open Billing, then Cost Analysis, and see which
     resource is charged. Check Compute: only one A1 instance, within 4 OCPU
     and 24 GB, and Block Storage within 200 GB in total (boot volumes count),
     and nothing in another region.
  3. Check Governance, then Quotas, still has `always-free-only`, and the
     budget is still there.
  4. Delete anything that isn't the one A1 VM and its volumes. Never upgrade
     to resolve it.
- **Never press "Upgrade to Pay As You Go".** The 30-day trial turns into
  Always Free by itself. Upgrading is the one thing that makes billing
  possible, and nothing here needs it.

## Daily caps

The Worker counts each endpoint's work per UTC day in D1, for all callers,
and turns it away (`429`, or `503` for the router and data budgets) until
00:00 UTC once a cap is spent. The caps are sized together so that, even
when every cap is spent on the same day, D1 stays under its free 100k rows
written a day. Details: [`docs/audits/spend.md`](audits/spend.md), "Every
endpoint under abuse".

| Variable                   | Default | Counts                                                      |
| -------------------------- | ------- | ----------------------------------------------------------- |
| `LOOPS_DAILY_ROWS`         | 30000   | D1 rows written by loop loads (2,500 to 5,000 loads)        |
| `ORS_DAILY_BUDGET`         | 1800    | openrouteservice calls (fails open)                         |
| `GRAPHHOPPER_DAILY_BUDGET` | 30000   | GraphHopper calls (fails open unless `GRAPHHOPPER_METERED`) |
| `REPORTS_DAILY_WRITES`     | 7600    | D1 rows for reports (633 reports at 12 rows)                |
| `EVENTS_DAILY_WRITES`      | 7000    | D1 rows written by usage tallies                            |
| `PARK_SCORES_DAILY_ROWS`   | 1200000 | D1 rows read for walkers' scores (3,000 calls)              |
| `DATA_R2_DAILY_BUDGET`     | 3000    | R2 reads for dog data (fails closed)                        |

**The arithmetic** (`dailyWriteBudget` in `apps/worker/src/limits/budgets.ts`,
checked by `test/spend.test.ts`): loops 30,000 + ORS 1,800 (1 row a
reservation) + reports 7,600 + events 7,000 + park scores 3,000 (1 row a
call) + dog data 3,000 (1 row a read) = **52,400** rows a day at most, under
the 90,000 plan and D1's free 100,000. A load writes 6 rows (the global
counter, its router reservation and its request id), 12 with its two
top-ups; a report at most 12 (the park's day count, the global counter, the
report and its purge, and a park's first totals row).

- **Every cap is global** (decision 67): nothing counts a person, an install
  or an address, so one caller can spend a cap and turn everyone away until
  00:00 UTC. That costs availability, never money.
- **Each park takes at most 20 reports a UTC day** from everyone (security
  audit L-11); the 21st gets `409 conflict` ("This park has had enough
  reports for today"), logged with `"refusedBy":"park"`, and the app counts
  the park as reported today. The app itself sends one report per park per
  day. A spent global reports cap is still `429` with `Retry-After`.
- **Only digits count.** A value such as `1,000`, `1e4` or `1.5k` is ignored
  (the default stays) and logged as `"cause":"bad_cap_setting"` with the
  variable's name. Check `wrangler tail` after changing one.
- **The cron logs yesterday's use of every cap** at 03:23 UTC
  (`"route":"cron cap-usage"`), and a `"cause":"cap_over_half"` line for
  each cap at 50% or more. Logs aren't kept, so read them with
  `wrangler tail` (it shows the next run). A cap that keeps passing half is
  the sign to raise it (a code change and the spend audit) or to look for
  an attacker.
- **Gone variables:** `LOOPS_DAILY_BUDGET`, `ROUTE_HOME_DAILY_BUDGET`,
  `ROUTE_HOME_DAILY_ROWS`, `GEOCODE_DAILY_BUDGET`, `ORS_DAILY_IP_SHARE`,
  `DATA_R2_DAILY_IP_SHARE`, `POSTCODES_URL` and `GRAPHHOPPER_ROUTE_PROFILE`.
  If any is still set in the dashboard, delete it; the Worker ignores it.
- **Lower them, never raise them.** The Worker ignores a value above the
  default. Raising a cap is a code change in `apps/worker/src/limits/`
  and an update of the spend audit; `test/spend.test.ts` fails if the total
  passes 90k rows a day.
- **The GraphHopper host** is Oracle Always Free, a fixed-price host (decision
  69): leave `GRAPHHOPPER_METERED` unset. If it ever moves to a metered host,
  set `GRAPHHOPPER_DAILY_BUDGET` to the monthly free requests divided by 31,
  **and** `GRAPHHOPPER_METERED` to `true`. Then the GraphHopper budget fails
  closed when D1 can't be read.

## When D1 can't be written (out of writes, or an incident)

D1's free plan allows 100k rows written a day. Past it, every write fails
until 00:00 UTC; nothing is billed. Check Workers & Pages → D1 → `offlead`
→ **Metrics**, and `wrangler tail` for `"cause":"limits_unavailable"`.

What still works (review M2, 2026-10-28):

- **Loops keep working.** The openrouteservice and
  GraphHopper budgets fail open: each Worker isolate then allows up to 20
  ORS and 240 GraphHopper calls a minute. Neither can bill (the ORS key has
  no payment method; GraphHopper is fixed-price or not chosen). If
  `GRAPHHOPPER_METERED` is `true`, GraphHopper stops and loops use ORS.
- **Dog data stops** (`503`): its R2 read budget fails closed, because R2
  can bill.
- **Reports and usage counters fail** (`500`); the app keeps them for later.
- The other daily caps (loops, park scores) fail open.

Nothing to do but wait for 00:00 UTC, unless the cause is a load you are
running (below), which you should stop.

### Loading parks (or any bulk D1 write)

The Worker's daily caps are sized to use at most **90,000** of D1's 100k
rows written a day, so a bulk load gets **at most 10,000 rows a day** on a
day of full traffic. Each park costs 2 rows written (the row and its primary
key) when the loader's upsert inserts it, once migration 0007 has dropped
`parks_position` (3 before; measured in `apps/worker/test/migrations.test.ts`
and `parks-load.test.ts`). A park that has not changed writes nothing. Apply 0007 before the load.

- Load at most **4,000 parks a day** (8,000 rows, `--max-writes 8000`) while
  the app is live. The loader's default is 10,000 rows (5,000 parks): the
  whole margin, with nothing left for races, so use it only on a quiet day.
  The loader also reads the day's rows written first and never takes the day
  past 60,000. Or
- on a load day, lower the caps first with the Worker variables (for
  example `EVENTS_DAILY_WRITES=0` frees 7,000 rows, `REPORTS_DAILY_WRITES=0`
  7,600), and set them back afterwards. A cap set to `0` turns that
  endpoint away with `429` all day.
- If D1 runs out anyway, routing keeps working (above); reports, events and
  dog data come back at 00:00 UTC.
- **After the last chunk,** run 0007's backfill once more, so walkers'
  reports on parks that weren't loaded when 0006 ran show again (approval
  first; it writes only rows that change):

  ```sh
  npx wrangler d1 execute offlead --env production --remote --command "UPDATE park_scores SET lat = (SELECT p.lat FROM parks p WHERE p.park_id = park_scores.park_id), lng = (SELECT p.lng FROM parks p WHERE p.park_id = park_scores.park_id) WHERE (lat IS NULL OR lng IS NULL) AND EXISTS (SELECT 1 FROM parks p WHERE p.park_id = park_scores.park_id)"
  ```

  Each such park also heals with its next report.

## Abuse test (local only)

```sh
node apps/worker/scripts/abuse.ts            # http://127.0.0.1:8793
node apps/worker/scripts/abuse.ts --url http://127.0.0.1:8788 --inspector-port 9238
```

It starts its own `wrangler dev --local` on that port, with a stub
openrouteservice, and attacks every endpoint as one plain client: no limit
counts a caller any more (decision 67), so that is the worst case. With the
global caps lowered it checks, in order:

- `/geocode` (GET and POST) and `/route-home` answer 404;
- a second load of the same grid square comes from the cache, with no ORS
  call;
- `/loops` over fresh squares: served until the ORS budget, then 503
  ("busy"), then 429 until 00:00 UTC once the loops rows cap is spent;
- `/reports`: 20 on one park, then 429 (the per-park daily cap, L-11) while
  another park is still served, then 429 for every park at the write budget;
- `/events`, `/park-scores` and `/data` cache misses at their budgets (`/data`
  answers 503, "resting");
- a load and its two top-ups cost 12 rows with `LIMITS_SECRET`; without it
  every call is charged as a load, and loops are still served;
- every kill switch off: 503 with `Retry-After: 3600` and no upstream call.

It then reads the local D1 and checks that every counter is a global one, a
park's day or a request id (none keyed by a caller), prints a table, stops
the Worker (by process group; both ports are checked free), and exits 0 when
every limit held. The last run is in
`docs/evidence/D67-worker/abuse-run.txt`. It refuses any URL that isn't
`http://localhost`, `127.0.0.1` or `[::1]`, and never touches the
Cloudflare account. Stop any other server on that port first.

## Kill switch: the weekly R2 publish

Publishing is **off** while the GitHub environment `data-prod` has no
`CLOUDFLARE_API_TOKEN`. The `publish` job then skips every R2 step and prints
a notice.

**Turn it off again:** go to GitHub → Settings → Environments → `data-prod`,
and delete `CLOUDFLARE_API_TOKEN`.

**Stop all runs:** go to GitHub → Actions → `dog-data` → **⋯** → **Disable
workflow**.

**Turn it on (founder only, after approving):**

1. Create a Cloudflare API token with **R2 Object Read & Write on
   `offlead-data` only**.
2. Add the token, as `CLOUDFLARE_API_TOKEN`, and `CLOUDFLARE_ACCOUNT_ID` as
   environment secrets of `data-prod`.
3. Run the workflow manually once.

**It can't upload the green file yet.** Its upload step uses `wrangler r2
object put`, which stops at 300 MiB, and `green-gb.pmtiles` is about
470 MiB, so the job would fail after uploading pins. Before turning it on,
change that step to upload in parts: either the S3 API (`aws s3 cp` with the
R2 token's S3 access key, which splits large files itself), or
`apps/worker/scripts/publish-data.ts` (that needs a token that can also run
Wrangler's remote bindings, so more than R2). Until then, refresh from the
Mac ("Refresh the dog data" above). The bucket already has its baseline, so
`allow_no_baseline` is no longer needed.

The publish guard (`pipeline/publish-guard.ts`, caps in
`pipeline/publish-files.json`) fails the run before any R2 call if a file is
unknown or too large.

## If a bill or an alert arrives

Alerts come from two places: Cloudflare's budget emails ($0.01, $1 and $10,
the day after money is spent), and GitHub's email when the daily `r2-usage`
job fails (any R2 measure at half its free allowance, long before money is
spent; its run summary has the table).

1. Turn data off (above), and turn the publish off (above). If the bill is
   from openrouteservice or the GraphHopper host, turn routing off too.
2. Go to Manage Account → **Billing** → **Billable Usage** and see which
   product it is. Then go to R2 → **Overview** for the operation counts.
3. Check the bucket settings:
   - **Public Development URL** should still be **Disabled**.
   - There should be no **Custom Domains**.
4. Check Workers & Pages → **Plans** still says **Free**.
5. Look at the Worker's logs for `"route":"GET /data"` lines. They give the
   status and `r2Reads` per request; there are no IPs in them.

## Load parks into the production D1

`POST /reports` only accepts parks in the `parks` table. Load it with the
budgeted loader, never with `d1 execute --file` (an import blocks D1 while it
runs). The full reasoning is in `docs/evidence/PARKS/README.md`.

1. `pnpm --filter @offlead/pipeline parks:batches -- --country gb`. It prints
   the manifest path.
2. `pnpm --filter @offlead/pipeline parks:load -- --manifest <path>
--remote --i-understand-this-writes-to-production --dry-run`, then the same
   command without `--dry-run`.
   - Run it once a day until it says "load complete" (GB: about 6 days).
   - It reads the day's rows written first. It applies at most 10k a run and
     never takes the day past 60k.
3. Weekly: run `parks:batches -- --country gb --since <last completed
manifest>`, then `parks:load` as in step 2.
4. If a run fails, re-run the same command: it resumes. Exit 2 means
   today's budget is used up; try again after 00:30 UTC.

## Day 1: does the cache work on `*.workers.dev`? (review S2)

**Checked 2026-10-29 for loops:** the same square and bucket sent twice
answered `"cached": false`, then `"cached": true`. The cache works on
`*.workers.dev`. Dog data was turned on on 2026-10-30: run step 2 the day
after that deploy (and after any move to a new host).

Cloudflare's "How the cache works" page says Cache API calls on
`*.workers.dev` may have no effect. If so, every loop load is a full router
fan-out and every dog-data range an R2 read: still $0, but the daily caps
run out sooner. Check once, the
day after a deploy:

1. **Loops.** Send the same request twice (the grid square of a public
   landmark, Westminster, not anyone's home). The second answer should say
   `"cached": true`:

   ```sh
   BODY='{"cell":{"x":-17,"y":11444},"targetMeters":3000,"count":2}'
   for i in 1 2; do
     curl -s -X POST -H 'Content-Type: application/json' -H 'Origin: https://offlead.pages.dev' \
       -d "$BODY" https://<worker-host>/loops | grep -o '"cached":[a-z]*'
   done
   ```

2. **Dog data.** The `X-Offlead-Cache` check in "Turn data back on" above
   (the pins header, the same range for everyone): `MISS`, then `HIT`.
   Then open the web app at a public landmark (Hyde Park) and check that dog
   pins draw at street zoom.

**If the second answer is still `"cached":false`:** the Cache API does
nothing on this host. Tell the developer, and move the Worker to a route on
a custom domain **before** turning `DATA_SERVING` on (pins would otherwise
spend the 3,000 daily R2 reads in about 100 sessions).

## Deploy (free Cloudflare addresses, until a domain is bought)

- **Worker:** `https://offlead-worker-production.offlead-worker.workers.dev`
  - `cd apps/worker && npx wrangler deploy --env production`
  - Secrets (already set): `ORS_API_KEY`, `LIMITS_SECRET` (request ids).
    `REPORTS_SECRET` is no longer read (decision 67): delete it with
    `npx wrangler secret delete REPORTS_SECRET --env production`.
  - D1 `offlead` (WEUR): `npx wrangler d1 migrations apply offlead --env production --remote`
    after any new migration (approval first). Applied: 0001 to 0007.
  - Pending: `0008_no_personal_data.sql` (decision 67) drops `report_guards`,
    `events_seen` and `events_daily.installs_buckets`, and deletes every
    limit counter keyed by an IP, an install hash or a request id. **Deploy
    the decision-67 Worker first, then apply 0008 straight away:** the old
    Worker writes both dropped tables on every report and event. The new
    Worker needs app builds that send a grid square (`cell`) to `/loops`;
    an older build's `start` gets `400`.
- **Web (Pages, classic project `offlead`):** `https://offlead.pages.dev`
  - `cd apps/web && VITE_API_BASE=https://offlead-worker-production.offlead-worker.workers.dev VITE_DATA_BASE=https://offlead-worker-production.offlead-worker.workers.dev/data npx vite build`
  - `VITE_DATA_BASE` turns on dog pins and green areas in the app (since
    2026-10-30). Leave it out and the app shows "Dog spots aren't mapped
    here yet" and sends no data request, whatever `DATA_SERVING` says.
  - From a folder with no `wrangler.toml`:
    `<repo>/apps/worker/node_modules/.bin/wrangler pages deploy <repo>/apps/web/dist --project-name offlead --branch main`
  - Never pass `--force` again (it was only for creating the classic project).
- Rollback: `npx wrangler rollback --env production` (Worker); Pages →
  Deployments → a previous one → Rollback.
  - **After 0008, never roll the Worker back past the decision-67 version:**
    an older Worker writes the tables 0008 dropped, so every report and event
    would fail with `500`. Roll forward, or turn reports and events off with
    their kill switches.
