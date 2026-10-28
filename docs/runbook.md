# Runbook

What to do when something costs money, or might. Spend limits and allowances:
[`docs/audits/spend.md`](audits/spend.md).

## Kill switch: dog data (R2)

`GET /data/:file` serves the dog-pins and green-area PMTiles from R2. It reads
R2 only when the Worker variable `DATA_SERVING` is exactly `on`.

- With any other value, or none, every request answers `503` **without
  touching R2**. The app hides pins and green shading; loops still work.
- `wrangler.toml` sets it `on` for local development (local R2 only) and
  `off` in `[env.production]`.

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

### Turn data on (founder only, after approving)

**Before you start, all of these must be true:**

- The dashboard steps 1 to 5 in `docs/audits/spend.md` are done: Workers on
  Free, r2.dev disabled, a token scoped to the bucket, lifecycle rules, and
  budget alerts.
- `pins-gb.pmtiles` and `green-gb.pmtiles` are in the bucket, uploaded by
  the weekly job.

**Then:**

1. Set `DATA_SERVING = "on"` under `[env.production.vars]` and deploy.
2. Make the same request twice and check the `X-Offlead-Cache` header. The
   first answer should be `MISS` and the second `HIT`:

   ```sh
   curl -s -D - -o /dev/null -H 'Range: bytes=0-16383' \
     https://<worker-host>/data/pins-gb.pmtiles | grep -i x-offlead-cache
   ```

   If the second is still `MISS`, the Cache API isn't working on this host.
   It still costs $0 (the daily R2 read budget caps it), but tell the
   developer.

### Tune the data limits without a code change

These Worker variables can be set the same way as `DATA_SERVING`:

- `DATA_R2_DAILY_BUDGET`: R2 reads a day for all callers. The default is
  20000, and it fails closed.
- `DATA_R2_DAILY_IP_SHARE`: R2 reads a day per IP. The default is 1000.

**Lower them, never raise them** past 300000 a day (that would be 9.3M a
month, at the 10M free limit). Above 50000 a day, D1's 100k free writes a
day run out first.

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
3. Run the workflow manually with `allow_no_baseline: true` once.

The publish guard (`pipeline/publish-guard.ts`, caps in
`pipeline/publish-files.json`) fails the run before any R2 call if a file is
unknown or too large.

## If a bill or an alert arrives

1. Turn data off (above), and turn the publish off (above).
2. Go to Manage Account → **Billing** → **Billable Usage** and see which
   product it is. Then go to R2 → **Overview** for the operation counts.
3. Check the bucket settings:
   - **Public Development URL** should still be **Disabled**.
   - There should be no **Custom Domains**.
4. Check Workers & Pages → **Plans** still says **Free**.
5. Look at the Worker's logs for `"route":"GET /data"` lines. They give the
   status and `r2Reads` per request; there are no IPs in them.
