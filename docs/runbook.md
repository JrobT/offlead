# Runbook

What to do when something costs money, or might. Spend limits and allowances:
[`docs/audits/spend.md`](audits/spend.md).

## Kill switch: dog data (R2)

`GET /data/:file` serves the dog-pins, green-area and open-access-land PMTiles from R2. It reads
R2 only when the Worker variable `DATA_SERVING` is exactly `on`.

- With any other value, or none, every request answers `503` **without
  touching R2**. The app hides pins and green shading; loops still work.
- **Dog data is live since 2026-10-30** (owner's OK): `wrangler.toml` sets it
  `on` in `[env.production]` as well as for local development (local R2
  only). The bucket holds `pins-gb.pmtiles`, `green-gb.pmtiles`,
  `access-gb.pmtiles` (since the `dog-data` run of 2026-10-30) and the
  baseline `counts-gb.json` (sizes and the guards:
  [`docs/audits/spend.md`](audits/spend.md), "R2 is live").
- The Android build reads it only when built with `VITE_DATA_BASE`
  (`tasks/play-release.md` §2); without it the app shows no pins and sends no
  data request.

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
- `pins-gb.pmtiles`, `green-gb.pmtiles` and `access-gb.pmtiles` are in the
  bucket (the last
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

The weekly Action publishes on its own (see "Kill switch: the weekly R2
publish"). To refresh sooner, or if the Action is off, run it from this Mac,
logged in with `wrangler login`:

1. Build: `pnpm pipeline:build -- --country gb` (about 10 minutes, no R2).
   It writes `pipeline/out/pins-gb.pmtiles`, `green-gb.pmtiles`,
   `access-gb.pmtiles` (open access land, T41: it downloads Natural England's
   113 MB GeoJSON into `out/downloads/` and reuses it for 30 days; pass
   `--access-geojson <file>` or `--access-zip <file>` to use one you have, and
   `--skip-access` to leave it out, which the publish guard then refuses) and
   `counts.json`.
2. Copy those four files into an empty folder (the guard refuses any other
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
looks postcodes up on the phone from our own files (see "Postcode data") and
finds the way home on the phone.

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
- **SSH.** Key only, from any address (since 2026-10-30: limiting port 22 to
  the Mac's address broke whenever that address changed). Password and
  keyboard-interactive logins are off (`sshd -T`), so only the key
  `~/.ssh/offlead-gh` gets in:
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
  at 03:00 UTC (build the graph, restart, wait healthy, then record it as the
  last good release, or roll back to the last good one and delete the new one).
  The live server and the build do not fit in 24 GB together, so it stops
  GraphHopper for the build and starts it again afterwards, even when the build
  fails; meanwhile loops come from openrouteservice and `/health` answers 502. It
  logs to `/opt/offlead/gh-update.log`. Check that the log's last run says
  `healthy: update done`, look for any line starting `!!!`, and run
  `check-endpoint.sh`. For the code (jar, config, models):
  `git pull && docker compose build && docker compose up -d` (a change to the
  config, models or import also needs a new graph: `./update.sh` instead;
  `services/graphhopper/README.md`, A.6).
- **If a weekly update fails** (a non-zero exit; how a rollback works:
  `services/graphhopper/README.md`, "Rollback: the last good release"). The
  failed container is replaced, so its logs are gone; the log file has the
  build's. What the last lines say:
  - `healthy on the last good release; the update FAILED`: nothing to do at
    once. Loops use the last good graph and next Sunday tries again. If it
    fails twice, run `./update.sh` by hand and watch
    `docker compose logs -f graphhopper` while it starts (usually memory:
    `GH_JAVA_OPTS` against `GH_MEM_LIMIT`).
  - `!!! ... going back to the previous image as well`: the new image could
    not serve, so the server is back on the image from before the update and
    the last good graph. `offlead-graphhopper:11.1` is that old image again,
    and the weekly updates keep using it; the new one is
    `offlead-graphhopper-failed`. Fix the cause, then
    `docker compose build && ./update.sh`.
  - `!!! NOTHING TO ROLL BACK TO` (an unhealthy first graph): fix the cause
    (logs, `.env`), `docker compose up -d --force-recreate graphhopper`, and
    once `/health` answers, record it:
    `docker compose exec -T graphhopper ./entrypoint.sh build-graph --mark-good`.
  - `!!! ROLLBACK REFUSED ... no previous image here`: the server is down on the
    new image and the new graph (loops use openrouteservice). **Never point
    `current` at an older graph by hand** for this image: a graph built by
    other code may not load. Either fix what stops the new image (logs, `.env`),
    `docker compose up -d --force-recreate graphhopper`, then `--mark-good` as
    above; or rebuild the image that last worked (check out its commit in
    `/opt/offlead`, `docker compose build`), then
    `docker compose run --rm graphhopper build-graph --rollback` (now accepted)
    and `docker compose up -d --force-recreate graphhopper`. Keep the cron out
    of the way: run your commands under `flock /tmp/gh-update.lock`, or not on
    a Sunday between 03:00 and about 05:00 UTC.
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
| `GRAPHHOPPER_DAILY_BUDGET` | 450000  | GraphHopper calls (fails open unless `GRAPHHOPPER_METERED`) |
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
  ORS and 600 GraphHopper calls a minute. Neither can bill (the ORS key has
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

Publishing is **on**: the GitHub environment `data-prod` has
`CLOUDFLARE_API_TOKEN`. Without it the `publish` job skips every R2 step and
prints a notice.

**Turn it off again:** go to GitHub → Settings → Environments → `data-prod`,
and delete `CLOUDFLARE_API_TOKEN`.

**Stop all runs:** go to GitHub → Actions → `dog-data` → **⋯** → **Disable
workflow**.

**Turn it on again (founder only), if the token was removed:**

1. Create the token `offlead-ci-data-publish` ("Automatic deploys", step 2).
   A bucket-only R2 token does not work here: the job uploads with
   `apps/worker/scripts/publish-data.ts`, through Wrangler's remote
   bindings.
2. Set it as `CLOUDFLARE_API_TOKEN` in `data-prod` (with
   `CLOUDFLARE_ACCOUNT_ID`; "Automatic deploys", step 3).
3. Run the workflow manually once, on `main`.

**How it uploads:** the same script as "Refresh the dog data" from the Mac:
a dry run (guard and plan) in the log, then the drop check against the
baseline in R2, the tiles (`green-gb.pmtiles`, about 470 MiB, in 16 MiB
parts: the object API and `wrangler r2 object put` stop at 300 MiB), and
the baseline last, each checked by size. The bucket already has its
baseline, so `allow_no_baseline` is no longer needed.

Since T41 a fourth object, `access-gb.pmtiles` (England's open access land,
2.0 MB, cap 8 MiB), is published and served beside the other two tile
files (first published by the `dog-data` run of 2026-10-30). The
weekly job builds it in the same `pnpm pipeline:build` step (so the workflow
needed no change); if Natural England's download is down, that step fails and
nothing is published that week, so run the job again later or build with
`--access-zip`. See "Open access land (T41)" below.

Since T38 `pins-gb.pmtiles` also carries the dog rules (layer `rules`) and the
vet, cafe and bag-dispenser pins: about 8.0 MB (cap 64 MiB). That added no
object: the four are the three tile files and the baseline. Avoid-areas for quiet mode are a local file and are never
uploaded (`pipeline/README.md`).

The publish guard (`pipeline/lib/publish-guard.ts`, caps in
`pipeline/publish-files.json`) fails the run before any R2 call if a file is
unknown or too large.

### Open access land (T41)

The "lead may be required" line on a loop card (England only) comes from
`access-gb.pmtiles`: Natural England's CRoW Act 2000 Access Layer under the
Open Government Licence v3.0 (`docs/audits/open-access-land.md`), built by
`pipeline/lib/access-build.ts` (z11 polygons, `--simplification=2`, no
properties). The phone tests the shown loop's line against the polygons it
reads through `GET /data/access-gb.pmtiles`; nothing about the loop is sent.

- **Refresh:** the layer is "notPlanned" for updates (revised June 2026). Check
  the record's revision date twice a year
  (<https://www.data.gov.uk/dataset/05fa192a-06ba-4b2b-b98c-5b6bec5ff638/crow-act-2000-access-layer2>);
  the weekly build refetches it anyway. On its own:
  `pnpm --filter @offlead/pipeline data:access` (`--zip`, `--geojson`,
  `--region greater-london` for a local test file).
- **The credit** (legal credits and the map's credits panel) says "database
  right 2026": change the year in `apps/web/src/legal/content.ts` when a build
  uses newer data (the build prints the data year from the file's date).
- **Deploy order for the first release:** merge and deploy the Worker first (its
  allow-list is read from `pipeline/publish-files.json`, so it only serves
  `access-gb.pmtiles` after that), then publish the four files, then deploy
  the app. Until the object is in the bucket the app gets a 404 for it, shows
  no line and loops work as before.
- **Reads:** the first loop in a new area reads the archive's header and
  directory and one z11 tile (about 12 km square; 1 to 4 for a loop) from R2;
  after that the range is cached for 30 days like the others, so the daily
  3,000-read budget (spend audit) is the limit and the cost stays $0.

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
3. Weekly: the `dog-data` workflow does it ("Weekly parks refresh (CI)"
   below). By hand only while CI can't: `parks:batches -- --country gb
--since <last completed manifest>`, then `parks:load` as in step 2.
4. If a run fails, re-run the same command: it resumes. Exit 2 means
   today's budget is used up; try again after 00:30 UTC.

### Weekly parks refresh (CI)

The `parks` job of `.github/workflows/dog-data.yml` (Mondays, after the GB
build; decision 56), in the `production` environment with the same token as
the deploys.

- **What it runs:** the build job makes the manifest
  (`pipeline/scripts/parks-ci-prepare.ts`); the `parks` job checks the token
  can read D1 analytics, prints a dry run, then runs the loader with
  `--max-writes 8000`. The loader reads the day's rows written
  (`wrangler d1 info`), keeps 90k for the app and never takes the day past
  60k, as by hand. Exit 2 (budget smaller than one batch) is a warning.
- **Which manifest:** from the loader's state of the last run (artifact
  `parks-state`, kept 90 days):
  - a manifest not finished last week is **finished first** (a week with
    more changes than 8,000 rows carries on the next week);
  - otherwise a **diff** on the last completed manifest (the usual week:
    a few hundred rows, one run; it refuses over 5% deletes);
  - with no state (the first run, or after 90 days without one) a **full
    manifest**. Unchanged parks write 0 rows, but the loader budgets the
    worst case (2 a park), so GB (28.8k parks, 58 batches) takes **8 weekly
    runs**. Nothing is lost meanwhile: D1 already holds every park from the
    first load; new parks arrive in id order and deletes wait for the first
    diff. A manual run of the workflow (Actions → `dog-data` → Run workflow,
    on `main`, no region) carries it on sooner, at most once a day.
- **The state lives only in CI from now on.** Don't load parks by hand as
  well: your `pipeline/out/parks-d1/load-state.json` doesn't know what CI
  loaded. (The upserts are idempotent and the day's limits still hold, so a
  stray manual run wastes writes but can't break the table.)
- **Stop it:** delete `CLOUDFLARE_API_TOKEN` from the `production`
  environment (this also stops deploys), or disable the `dog-data` workflow.
- **The wrangler logs** (they hold the SQL, so park names and positions)
  stay on the runner; the artifacts hold the manifests (OSM names and
  positions, no personal data) and the state.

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
   Then open the Android app at a public landmark (Hyde Park) and check that
   dog pins draw at street zoom.

**If the second answer is still `"cached":false`:** the Cache API does
nothing on this host. Tell the developer, and move the Worker to a route on
a custom domain **before** turning `DATA_SERVING` on (pins would otherwise
spend the 3,000 daily R2 reads in about 100 sessions).

## Deploy

The Worker is on its free `workers.dev` address; the brand site is on
`offlead.uk` (bought 2026-10-31, "Domain" below). Every push to `main` that
passes CI deploys both ("Automatic deploys" below; the tokens were set on
2026-10-30). To deploy by hand (a migration first, a hotfix, or a job that
didn't start), use these steps.

- **Worker:** `https://offlead-worker-production.offlead-worker.workers.dev`
  - `cd apps/worker && npx wrangler deploy --env production`
  - Secrets (already set): `ORS_API_KEY`, `LIMITS_SECRET` (request ids).
    `REPORTS_SECRET` is no longer read (decision 67): delete it with
    `npx wrangler secret delete REPORTS_SECRET --env production`.
  - D1 `offlead` (WEUR): `npx wrangler d1 migrations apply offlead --env production --remote`
    after any new migration (approval first). Applied: 0001 to 0008
    (`0008_no_personal_data.sql`, decision 67, drops `report_guards`,
    `events_seen` and `events_daily.installs_buckets`).
  - **A migration the new Worker needs first** (as 0008 did: deploy, then
    migrate straight away): the automatic deploy refuses while a migration
    is pending, so deploy that one by hand, apply the migration, then
    re-run the `deploy` workflow.
- **Brand site (Pages, classic project `offlead`):** `https://offlead.uk` (the project's own address `https://offlead.pages.dev` keeps working)
  - `scripts/build-site-release.sh` (builds the brand site, checks
    `dist-site/index.html`, `dist-site/privacy/`, `dist-site/terms/`,
    `dist-site/_redirects`, `dist-site/_headers`, and `dist-site/sw.js`).
    By hand: `pnpm --filter @offlead/web build:site`.
  - From a folder with no `wrangler.toml`:
    `<repo>/apps/worker/node_modules/.bin/wrangler pages deploy <repo>/apps/web/dist-site --project-name offlead --branch main --commit-dirty=true`
  - `_redirects` routes `/privacy/` and `/terms/` to their HTML; `_headers`
    sets caching and the CSP (no `script-src` for the Worker; the site is
    static HTML). `sw.js` is a self-removing service worker (the old PWA one;
    leave it in place for at least 90 days).
  - Preview: `pnpm --filter @offlead/web preview:site` (serves `dist-site`
    on port 5176 with `vite preview --config vite.brand.config.ts`).
  - Never pass `--force` again (it was only for creating the classic project).
  - **Things on the page that change by hand** (DESIGN §10, decision 81), all in
    `apps/web/brand/src/config.ts`: `PLAY_LIVE` and `PLAY_BADGE_SRC` when the
    listing goes live, and `UNLOCK_PRICE` whenever the Unlock's price changes in
    Play Console (the pricing section shows it as text).
  - **The hero's map** (Clapham Common: the baked mask, the paths and the three
    loops) is made once by the bake script in `pipeline/` (V4) and committed;
    re-run it only to change the park or the loops. The footer's OpenStreetMap
    credit stays whenever the map is on the page.
- Rollback: `npx wrangler rollback --env production` (Worker); Pages →
  Deployments → a previous one → Rollback.
  - **After 0008, never roll the Worker back past the decision-67 version:**
    an older Worker writes the tables 0008 dropped, so every report and event
    would fail with `500`. Roll forward, or turn reports and events off with
    their kill switches.

## Automatic deploys

`.github/workflows/deploy.yml` deploys after CI passes on `main` (decision 56).
If a run fails in seconds with no steps, see "A GitHub Actions job doesn't
start" below and deploy by hand ("Deploy" above).

- **When:** CI finished with success for a **push** to `main` of this repo.
  Pull requests and forks never deploy. Also by hand: Actions → `deploy` →
  Run workflow on `main` (deploys main's tip; check its CI is green first).
- **Only main's tip.** The job first asks GitHub for main's tip (with its own
  read-only token) and skips with a notice when CI ran on an older commit,
  such as a re-run of an old CI run: it never deploys an older commit over a
  newer one. The newer commit's own CI run deploys it.
- **What, in order:** check out the commit CI tested (main's tip); build the
  brand site (`scripts/build-site-release.sh`); **stop if a D1 migration is
  pending** (migrations stay manual, with approval: "Deploy" above);
  `wrangler deploy --env production`; `wrangler pages deploy` from a folder
  with no `wrangler.toml` (deploying `apps/web/dist-site`); then smoke
  checks: the Worker's `/health`, and `https://offlead.pages.dev/privacy/`
  and `/terms/` returning 200 (`PAGES_URL`).
  - **Open:** the smoke checks test only `offlead.pages.dev`. Add the same
    checks for `https://offlead.uk/` (the address Play and shared links use).
    Until then, check it by hand after a deploy.
- **One at a time:** a newer deploy waits for the running one.
- **Without the token** the job skips with a notice; it never fails for that.
- **Pause deploys** (an incident, a manual rollback, a dashboard change):
  `gh workflow disable deploy.yml --repo JrobT/offlead`; turn them back on
  with `gh workflow enable`. After a manual rollback, disable first, or the
  next push deploys again.
- **Dashboard changes don't survive a push.** `wrangler deploy` sets the
  Worker's variables from `wrangler.toml`, so a kill switch set only in the
  dashboard is undone by the next green push. Put the change in
  `wrangler.toml` on `main` too, or pause deploys first.

### GitHub Free: environments without a branch rule (decided 2026-10-30)

The repo is private on GitHub Free. Environments and their secrets work
there: `production` and `data-prod` were created and `CLOUDFLARE_ACCOUNT_ID`
set in both on 2026-10-30. What Free lacks is the "main only" deployment
branch rule (and wait timers), so a workflow on another branch that names
the environment could read its secrets. Accepted, because only the owner can
push to this repo; GitHub Pro ($4 a month) is not needed. If anyone else
ever gets write access, add the branch rule (Pro) or make the repo public
first. Never use repository-level secrets for the tokens.

No required reviewers: deploys are meant to run unattended, and GitHub
offers reviewers only on public repos at these plans.

### A GitHub Actions job doesn't start (billing message)

**Symptom:** a run fails in a few seconds with no steps, and the annotation
says "The job was not started because recent account payments have failed
or your spending limit needs to be increased". Seen on the `deploy` run of
2026-10-31 22:44 UTC (once; not a standing problem).

**What stops:** every workflow on the account, while it lasts. Check the
scheduled ones too:
`r2-usage` (daily 06:41 UTC), `dog-data` (Mondays 04:17 UTC) and the weekly
secret scan (Mondays 05:00 UTC). GitHub's cron can start hours late, so a
missing run is not proof on its own:

```sh
for wf in r2-usage.yml dog-data.yml secret-scan-weekly.yml ci.yml; do
  gh run list --workflow "$wf" --repo JrobT/offlead --limit 2
done
```

**Meanwhile, by hand:**

- Deploys: "Deploy" above.
- R2 use (instead of `r2-usage`): Cloudflare dashboard, R2 → **Overview**,
  for operations and storage this month. The Cloudflare budget emails
  ($0.01, $1, $10) still arrive.
- Dog data: "Refresh the dog data (from the Mac)" above. The parks refresh
  can wait: D1 already holds every park, and a load from the Mac doesn't
  know CI's state ("Weekly parks refresh (CI)").
- Secret scan: run gitleaks over the full history on the Mac before you
  push, if it is installed.

**The fix (owner):** GitHub → Settings → **Billing and plans**: check the
payment method, and the Actions spending limit or budget. Then re-run the
failed `deploy` (Actions → `deploy` → Run workflow on `main`) and check the
next scheduled runs start.

### 1. Create the environments (GitHub Pro only)

Not done: GitHub Free has no "main only" deployment branch policy for a
private repo ("GitHub Free" above). The environments exist without it. Run this
only if the repo moves to Pro or becomes public.

```sh
for env in production data-prod; do
  gh api -X PUT "repos/JrobT/offlead/environments/$env" \
    -F 'deployment_branch_policy[protected_branches]=false' \
    -F 'deployment_branch_policy[custom_branch_policies]=true'
  gh api -X POST "repos/JrobT/offlead/environments/$env/deployment-branch-policies" \
    -f name=main -f type=branch
done
gh api repos/JrobT/offlead/environments --jq '.environments[] | [.name, .deployment_branch_policy.custom_branch_policies] | @tsv'
```

### 2. Create the tokens (the owner, in the Cloudflare dashboard)

One **account-owned** token per job, so a leaked token can do only that
job. For each:

1. Select the account, then **Manage Account** → **Account API Tokens** →
   **Create Token** → **Create Custom Token** → **Get started**.
2. **Token name** as below. Under **Permissions**, add one row per line of
   the table: the first box **Account**, then the permission, then the
   level.
3. Leave **Client IP Address Filtering** empty (GitHub's runners have no
   fixed address).
4. **TTL:** start today, end **one year from today**. The three tokens made
   on 2026-10-30 (deploy, analytics, data publish) **expire on 2027-10-30**;
   the reminder is for **2027-10-23**: create a new token, set the secret
   again (step 3), then delete the old token.
5. **Continue to summary** → **Create Token** → **Copy**. Set it straight
   away (step 3); Cloudflare shows it only once.

**`offlead-ci-production`** → environment `production`, secret
`CLOUDFLARE_API_TOKEN`. Used by `deploy.yml` and by the parks refresh in
`dog-data.yml`.

| Permission        | Level | Why                                                                                                                   |
| ----------------- | ----- | --------------------------------------------------------------------------------------------------------------------- |
| Workers Scripts   | Edit  | `wrangler deploy` (the script, its cron and its workers.dev route)                                                    |
| Cloudflare Pages  | Edit  | `wrangler pages deploy`                                                                                               |
| D1                | Edit  | `wrangler d1 migrations list` (runs queries: it creates `d1_migrations` if missing) and the parks loader's upserts    |
| Account Analytics | Read  | the day's rows written (`wrangler d1 info`, and the job's own check: without it wrangler reports 0 and the job stops) |

No R2 permission: the deploy never calls R2 (the Worker's bucket binding is
kept from the current version).

**`offlead-ci-analytics`** → environment `data-prod`, secret
`CLOUDFLARE_ANALYTICS_TOKEN`. Used by `r2-usage.yml` (daily R2 use check).

| Permission        | Level | Why                                     |
| ----------------- | ----- | --------------------------------------- |
| Account Analytics | Read  | month-to-date R2 operations and storage |

**`offlead-ci-data-publish`** → environment `data-prod`, secret
`CLOUDFLARE_API_TOKEN`. **Set: publishing is on** ("Kill switch: the weekly
R2 publish"). Delete it to turn the publish off.

| Permission      | Level | Why                                                                                                                                          |
| --------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers Scripts | Edit  | `apps/worker/scripts/publish-data.ts` uploads through a Worker R2 binding (Wrangler's remote bindings: a temporary preview Worker), in parts |

- It needs no R2 permission: the uploads go through the binding. If the
  first run is refused on the bucket, add **Workers R2 Storage: Edit**.
- **The cost:** Workers Scripts Edit could also deploy over the
  production Worker. The narrower route is the S3 API with an R2 token
  (R2 → **Manage API tokens** → **Object Read & Write**, `offlead-data`
  only), which `aws s3 cp` can use for large files. A bucket-scoped R2
  token does **not** work with Wrangler: Cloudflare supports those
  permissions on the S3 API only, and `wrangler r2 object` uses the REST
  API.

**`CLOUDFLARE_ACCOUNT_ID`** in both environments: Workers & Pages →
**Overview** shows **Account ID** on the right (or `npx wrangler whoami`).

### 3. Set the secrets (values from the clipboard, never on screen)

Copy each value in the dashboard, then run its line:

```sh
pbpaste | gh secret set CLOUDFLARE_API_TOKEN --env production --repo JrobT/offlead        # offlead-ci-production
pbpaste | gh secret set CLOUDFLARE_ACCOUNT_ID --env production --repo JrobT/offlead
pbpaste | gh secret set CLOUDFLARE_ANALYTICS_TOKEN --env data-prod --repo JrobT/offlead   # offlead-ci-analytics
pbpaste | gh secret set CLOUDFLARE_ACCOUNT_ID --env data-prod --repo JrobT/offlead
pbpaste | gh secret set CLOUDFLARE_API_TOKEN --env data-prod --repo JrobT/offlead        # offlead-ci-data-publish (publishing on)
pbcopy </dev/null   # clear the clipboard
gh secret list --env production --repo JrobT/offlead
gh secret list --env data-prod --repo JrobT/offlead
```

### 4. Check

```sh
gh workflow run deploy.yml --ref main --repo JrobT/offlead
gh run watch --repo JrobT/offlead "$(gh run list --workflow deploy.yml --repo JrobT/offlead --limit 1 --json databaseId --jq '.[0].databaseId')"
```

The run should end with both smoke checks `ok`. The parks refresh first
runs on the next Monday's `dog-data` run (or run that workflow on `main`).

## Other workflows

`deploy.yml`, `dog-data.yml` and `r2-usage.yml` are described above. The
other three need no secrets of ours:

- **`ci.yml` (CI):** on every pull request and every push to `main`; a newer
  run on the same pull-request branch cancels the older one (runs on `main`
  are never cancelled: a newer one waits). Four jobs: lint, format,
  typecheck and unit tests (20 minutes at most); Playwright e2e in Chromium
  (three shards, `--shard=1/3` to `3/3`, each on its own `ubuntu-24.04` runner,
  30 minutes at most; as one job it took up to 28 m 48 s; each
  uploads `playwright-report-N` and `test-results-N`, kept 7 days, as a
  failing run's can reach 500 MB; the share-card goldens are rendered on the
  same image by `update-share-goldens.yml`); gitleaks over the pushed
  commits (10 minutes); and `pnpm audit --audit-level=moderate` (10
  minutes). A green CI on `main` is what starts `deploy`.
- **`secret-scan-weekly.yml`:** gitleaks over every commit on every branch,
  Mondays 05:00 UTC, or by hand (Actions → Run workflow). `.gitleaksignore`
  applies.
- **`update-share-goldens.yml`:** by hand only. It renders the share-card
  golden images on Ubuntu (as CI compares them there) and uploads them as
  the `share-goldens` artifact. It pushes nothing: download the artifact,
  replace `apps/web/e2e/share-goldens/*.png` and commit them. Run it after a
  deliberate change to the card design.

## Postcode data

A typed postcode never leaves the phone. The files ship inside the Android
app: it reads the file for the postcode's area (the letters: `SW`, `EH`,
`BT`), `/pc/<release>/<AREA>.json` from its own built-in copy, and looks the
postcode up in it (`apps/web/src/features/walk/startPointApi.ts`; the file
format is `packages/core/src/postcodes.ts`). The brand site serves only the BT file under `/pc/` (the ODbL share, below);
any other `https://offlead.uk/pc/...` answers with the HTML page.

**Build** (before every Android build; about 10 s and a 15 MB
download, cached in `pipeline/out/downloads/` by md5):

```sh
pnpm --filter @offlead/pipeline postcodes:build
```

It writes `apps/web/public/pc/<release>/` (git-ignored): one file per area,
121 in all, about 16 MB (6 MB gzipped; the largest, `B`, about 380 KB, 140 KB
gzipped), plus `index.json`. Vite copies them into `dist/pc/`, which
`cap sync` puts in the Android app, and
`vite.postcodes.ts` tells the app the release and which areas exist. A
production `vite build` refuses to run without them (`OFFLEAD_LOCAL_BUILD=1`
builds and the dev server run without them; the lookup then answers "couldn't
look that up"). The release name is the Code-Point version plus a hash of the
files, so a release's files never change. The build fails if there are
fewer than 1.6 million postcodes or 121 areas, if a file is over Pages' 25 MiB
limit, or if three public landmarks (Buckingham Palace, 10 Downing Street,
central Edinburgh) come out in the wrong place. The per-area sizes are in
`pipeline/out/postcodes-report.txt`.

**Sources and licences.**

- Great Britain: **OS Code-Point Open**, from the OS Downloads API (no key or
  account), under the **Open Government Licence v3.0**. Attribution, in the
  terms ("Open data we use", `apps/web/src/legal/content.ts`): "Contains OS
  data © Crown copyright and database right 2026. Contains Royal Mail data ©
  Royal Mail copyright and database right 2026. Contains National Statistics
  data © Crown copyright and database right 2026." The year follows the
  release's `Doc/licence.txt`: update the terms when it changes.
- Northern Ireland: Code-Point Open has no BT postcodes, and the full NI
  lists are not open (ONSPD's NI rows need a Land and Property Services
  licence for commercial use; LPS's Central Postcode Directory is sold; OS's
  NI postcode units are for PSGA members). So BT postcodes are found by
  their **sector** ("BT7 1"), or their district when the sector is missing:
  the median of OpenStreetMap's tagged addresses, under the **Open Database
  Licence** ("© OpenStreetMap contributors", in the terms). The BT file
  is public at `/pc/<release>/BT.json`, which is how we share the
  derived database under the ODbL. It is a committed copy in
  `apps/web/brand/public/pc/<release>/BT.json` (7 KB, so a static file in the
  brand build beats R2), linked from the terms ("Open data we use",
  `apps/web/src/legal/content.ts`). The deploy smoke check fetches it, and
  `pipeline/lib/btShare.test.ts` fails when it no longer matches
  `bt-sectors.json`. After refreshing the sectors, copy the new
  `apps/web/public/pc/<release>/BT.json` over it (one release folder only; the
  old URL may stop working, which is fine because the link is in the terms)
  and update the link in the terms.

  The input is the committed
  `pipeline/data/bt-sectors.json` (219 sectors, 80 districts from 13,057
  addresses, OSM of 2026-10-28). Refresh it now and then (sectors rarely
  change), which downloads the 420 MB Ireland extract and needs `osmium`:
  `pnpm --filter @offlead/pipeline postcodes:bt`, then commit the file.

- The Channel Islands and the Isle of Man have no open postcode data: the
  app says it can't look those up and suggests the walker's location.

**Refresh:** OS updates Code-Point Open quarterly (February, May, August,
November). Every build fetches the current release, so the next Android
release picks it up (walkers get it with the app update); nothing to do by
hand except the attribution year.

## Domain (offlead.uk)

Bought on Cloudflare Domains on 2026-10-31, so its DNS zone is already in the
account. Steps 1 to 4 are done; the open items below are not.

1. ~~Attach `offlead.uk` and `www.offlead.uk` to the Pages project
   `offlead`.~~ Done: both are CNAMEs to `offlead.pages.dev`, and each serves
   the site itself.
   - Done (owner, 2026-11-01): a Cloudflare redirect rule sends `www.offlead.uk`
     to the apex with a 301 (`https://www.offlead.uk/privacy/` goes to
     `https://offlead.uk/privacy/`), so search engines and links see one
     address. The deploy smoke check tests it.
2. ~~Check `https://offlead.uk/`, `/privacy/` and `/terms/` answer 200, and
   that `https://offlead.pages.dev/` still does.~~ Done.
3. ~~Ship builds with `SITE_URL = 'https://offlead.uk'`~~ Done:
   `apps/web/site.config.ts` has it; shared loop links, canonical tags and
   the sitemap use it.
4. In Play Console set the privacy policy URL to `https://offlead.uk/privacy/`
   and the website to `https://offlead.uk/`.
5. Later: the Worker's `ALLOWED_ORIGINS` still lists `offlead.pages.dev` for the
   retired web app; drop it once the old PWA's self-removing service worker has
   been live for 90 days. GraphHopper's hostname can move to a subdomain
   (`services/graphhopper/README.md`); nothing else needs the domain.
6. The contact address `propaapps@gmail.com` is on the Play listing and in the privacy policy
   (decision 73), and **not on the website's pages or footer** (decision 81). A
   `hello@offlead.uk` alias through Cloudflare Email Routing is possible later
   but would change the privacy policy and the listing, so it is not planned.
7. **Google Search Console** (2026-11-19): `offlead.uk` is a Domain property for
   `propaapps@gmail.com`, verified by a TXT record on the apex
   (`google-site-verification=CmcUht2gt29yWvkKGhA0GfXiqtraA7Gcuvi_3JWAfMo`, added with
   `cf dns records create`, comment "Google Search Console domain verification"). **Don't
   delete that record**: the property stays verified only while it's there. The sitemap
   `https://offlead.uk/sitemap.xml` was submitted the same day.
