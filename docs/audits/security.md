# Security audit (T31)

**Date:** 2026-10-28 · **Branch:** `task/T31-security` · **Scope:** the Worker
(`apps/worker`), the web build (`apps/web`), the Android app
(`apps/web/android`), the repo and CI (`.github/workflows`).

All checks ran locally. Nothing touched the real Cloudflare account, R2 or
D1. "Security headers verified on the production URLs" (T31 acceptance)
waits for the first deploy (T27): see the checklist at the end.

## Summary

| Severity | Found | Fixed here | Handed over                |
| -------- | ----- | ---------- | -------------------------- |
| Critical | 0     | 0          | 0                          |
| High     | 0     | 0          | 0                          |
| Medium   | 3     | 2          | 1 (S-3, to T33b, with T24) |
| Low      | 11    | 10         | 1 accepted (L-9)           |

## Update 2026-10-29: decision 67, no personal data on the Worker

The Worker no longer uses any IP address or install hash, and keeps nothing
derived from either (`3e31dbb`, branch `worktree-agent-af61427a72a8848b1`).

- **Loops** are asked for by a ~500 m grid square, never a position, and
  cached per square. **`/geocode` and `/route-home` are gone** (404): the app
  asks postcodes.io itself and finds the way home on the phone. (Since
  2026-10-30 postcodes are looked up on the phone from our own files under
  `/pc/`; postcodes.io is no longer used.)
- **No per-IP or per-install limit anywhere:** `cf-connecting-ip` is never
  read; the per-minute Rate Limiting bindings, the per-address daily shares,
  the per-install limits and the report duplicate guard are removed.
  Migration `0008_no_personal_data.sql` drops `report_guards`,
  `events_seen` and `events_daily.installs_buckets`, and deletes every
  limit counter keyed by an IP, an install hash or a request id.
- **What protects the money now:** the global daily caps and the kill
  switches, unchanged. Abuse can spend a cap and stop that feature for
  everyone until 00:00 UTC (availability), never add to a bill: every
  provider is on a plan that stops rather than bills (`docs/audits/spend.md`).
- **What protects report integrity now:** a per-park daily cap of 20 reports
  from everyone (L-11, fixed), the app's one report per park per day, and
  the client showing a tally only from 3 reports. A determined attacker can
  move one park's tally by at most 20 a day; that is the accepted cost of
  keeping no identifier.

Findings affected: S-1 is superseded (there is no per-IP limit left to
dodge); S-3's per-IP allowance is gone, and the write budgets T33b added
bound it; L-6, L-7 and L-11 are fixed. The text below is the T31 audit as it
was, with status notes.

## Threat model

**What we protect:**

1. **Where users live and walk.** Start points go to the Worker for loops.
   Walks stay on the device (Dexie and the native journal).
2. **The metered keys and the free plans.** The openrouteservice key, the
   GraphHopper token, and the daily allowances of Workers, D1 and R2. Abuse
   should cost availability, never money (`docs/audits/spend.md`).
3. **The integrity of off-lead reports.** Dog owners use them to decide
   where a dog can run. Faked "yes" answers are a safety issue, not just
   noise.
4. **The app itself.** Nobody should be able to run script in its origin,
   frame it, or tamper with the release APK.

**Who might attack:**

- An anonymous internet client calling the Worker directly (there are no
  accounts, so every endpoint is public).
- A hostile web page using its visitors' browsers to call the Worker.
- Someone with a cloud VM or a botnet, rotating addresses and install hashes.
- A malicious app on the same phone.
- A compromised dependency or CI action.

**Trust boundaries:**

- **Browser or WebView → Worker.** Every input is untrusted: Zod on every
  body, Origin and CORS allowlists, per-IP and per-install limits.
  `installHash` and `requestId` are chosen by the client, so they only
  narrow limits and never widen them. The IP limits are the backstop.
- **Worker → upstreams** (GraphHopper, openrouteservice, postcodes.io).
  Base URLs must be https (or localhost); overrides are ignored in
  production; keys go only in headers. Upstream bodies are parsed with Zod
  and never echoed.
- **Worker → D1, R2 and the Cache API.** Every query uses `bind()`. R2 is
  read-only through an allow-list. Cache keys hold no raw postcodes.
- **Page → native code** (Capacitor plugins). File names and walk ids match
  `SAFE_NAME`, so there is no path traversal. The journal lives in
  app-private storage.
- **CI → R2.** The only writer, gated by the `data-prod` environment and the
  publish guard. It's off until the founder approves it.
- **CI → Workers, Pages and D1** (2026-10-30). `deploy.yml` and the
  weekly parks refresh, in the `production` environment, after CI passes
  on `main` (see "2026-10-30" under the CI changes).

## Findings

### [MEDIUM] S-1 Per-IP limits could be dodged with IPv6 addresses (fixed, then superseded)

> **2026-10-29:** superseded by decision 67. The Worker has no per-IP limit
> and never reads `cf-connecting-ip` (`clientIp` and `ipv6Prefix64` are
> gone). Reports are bounded per park instead (L-11).

- **Location:** `apps/worker/src/guards.ts` `clientIp`. It feeds every
  per-IP limit (`ratelimit.ts`, `limits.ts`) and the
  `offlead_reports_one_per_ip_per_day` index (`reports.ts`).
- **Description:** The subject was the full `cf-connecting-ip`. An ISP
  subscriber or a cloud VM normally gets a whole IPv6 /64, which is 2^64
  addresses.
- **Impact:** One host could send a fresh install hash from a fresh address
  each time. That gave it unlimited off-lead reports for any park (faked
  "off-lead OK"), and reset the per-minute limiter and the per-IP ORS and
  R2 daily shares.
- **Proof of concept:** Repeat `POST /reports
{"parkId":"osm:r…","answer":"yes","installHash":<random 64 hex>}` from
  `2001:db8:1:2::1`, `::2`, `::3` and so on. Before the fix, every request
  got 201.
- **Fix:** `clientIp` returns the IPv4 address, or the IPv6 /64 as
  `a:b:c:d::/64` (an IPv4-mapped address becomes its IPv4 address).
  `ipv6Prefix64` parses every IPv6 spelling.
- **Tests:** `apps/worker/test/security.test.ts`.
  - Three reports from one /64 get 409; one from another /64 gets 201.
  - The limiter key is shared across a /64.
  - Parser cases.
  - Negative control: with the old `clientIp` the two behaviour tests
    fail.
- **Residual risk:** An attacker with a /48 still has 65,536 /64s. Reports
  are capped per install and per /64, and the client shows a park's tally
  only from 3 reports. A per-park daily cap is a possible later step (see
  L-11).

### [MEDIUM] W-1 No CSP or security headers on the web app (fixed)

- **Location:** `apps/web` had no `_headers` file for Pages.
- **Description:** No Content-Security-Policy, HSTS, `nosniff`,
  frame-ancestors or Permissions-Policy.
- **Impact:** Any injected script would run without limits: a compromised
  dependency, a hostile map style, or a future XSS. It could read
  IndexedDB, which holds the walk history, and send it anywhere. The app
  could also be framed for clickjacking.
- **Fix:** `apps/web/src/security/securityHeaders.ts`, wired as a Vite
  plugin in `vite.config.ts`. It writes `dist/_headers` after the bundle
  exists, so the inline theme script is hashed exactly as shipped.

  The policy:

  ```
  default-src 'self'; script-src 'self' 'sha256-<theme script>';
  style-src 'self' 'sha256-<React Aria pressable style>';
  img-src 'self' data: blob:; font-src 'self';
  connect-src 'self' https://tiles.openfreemap.org <VITE_API_BASE origin>;
  worker-src 'self'; manifest-src 'self'; media-src 'self'; object-src 'none';
  frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';
  upgrade-insecure-requests   (only when every origin is https)
  ```

  It also sets HSTS (1 year, subdomains), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Cross-Origin-Opener-Policy: same-origin`, and a Permissions-Policy that
  allows only `geolocation=(self)`.

  - **Origins:**
    - OpenFreeMap is the only remote host the styles fetch (TileJSON,
      tiles, glyphs). A test checks every URL in `style-*.json` against
      it.
    - Fonts are self-hosted.
    - MapLibre's worker is a bundled file.
    - There are no third-party scripts.
    - The Protomaps fallback is not configured in production. When it is,
      add its origin to `MAP_ORIGINS`.
  - **Sentry:** removed (decision 67), so no ingest origin is allowed.
    No postcode service is allowed either: since 2026-10-30 the app looks
    postcodes up in our own area files (`/pc/<release>/<AREA>.json`, same
    origin, cached for a year by `_headers`).
  - **React Aria** injects one `<style>`. `inlineStyles.test.tsx` renders
    it and fails if a React Aria upgrade changes its hash.

- **Tests:** `securityHeaders.test.ts` (14 tests) and
  `inlineStyles.test.tsx`.
- **Checked in a browser:** with `wrangler pages dev` serving `dist` and its
  `_headers` (local, port 8791), the first run showed one violation: React
  Aria's style. After the fix there were no CSP errors on the home screen,
  Stats, and the dev Map (basemap, glyphs, MapLibre worker, route), Share,
  Loops, UI and OffRoute pages.

### [MEDIUM] S-3 Shared D1 write allowance can be exhausted (handed to T33b, with T24)

> **Status:** fixed by T33b's global write budgets (events 7,000 and reports
> 7,600 rows a day) and T24's `dim` allow-list. Since decision 67 there is no
> per-IP allowance and no `events_seen`: an event costs at most 2 rows (a new
> tally row), and every write is inside a global budget that sums to 52,400
> rows a day (`dailyWriteBudget`).

- **Location:** `apps/worker/src/limits.ts` (T33b) and
  `apps/worker/src/events.ts` (T24). Not edited here.
- **Description:** On the Free plan, D1 allows 100k rows written a day,
  shared by every route.
  - **Events:** each event with a distinct `dim` costs about 3 row writes
    (`events_seen`, the `events_daily` upsert, the bucket update).
  - **Allowance:** 1,000 events per IP a day, so about 3,000 writes per
    address. `dim` is free-form within `isAllowedDim`, so an attacker
    picks fresh values.
  - **Other routes:** charged `/loops` calls also write 2 or 3 counter
    rows.
- **Impact:** About 30 IPv4 addresses (or /64s since S-1) could use up the
  day's D1 writes. Then:
  - The ORS budget and the R2 data budget fail closed: ORS-only loops and
    dog data are off until 00:00 UTC.
  - Reports and events fail.
  - Loops through GraphHopper keep working, because the hourly counters
    fail open.
  - It costs availability, not money (D1 Free stops, it doesn't bill).
- **Recommendation:**
  - **T33b:** a global daily write budget per non-essential scope
    (events, reports), for example events ≤ 15k writes a day. Telemetry
    must never starve the ORS and data budgets. Also consider counting
    events per request rather than per event.
  - **T24:** an allow-list of `dim` values per event name in core. That
    bounds the number of `events_daily` and `events_seen` rows.

### Low findings

| ID   | Finding                                                                                                                                                                                                    | Status / recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L-1  | Worker responses had no `nosniff`, HSTS, frame or CSP headers (the API returns JSON or bytes).                                                                                                             | **Fixed:** `hono/secure-headers` in `index.ts`, on every response including 4xx, 5xx and CORS preflights. Tested in `security.test.ts`. CSP `default-src 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`. CORP `same-origin` only affects no-cors loads; the app's CORS fetches are unaffected.                                                                                                                                                   |
| L-2  | Release APK built without R8 (`minifyEnabled false`).                                                                                                                                                      | **Fixed:** `minifyEnabled true`, `shrinkResources true`, `proguard-android-optimize.txt`. **Before Play upload (T27), smoke-test a signed release build on the A15** (compile-only here).                                                                                                                                                                                                                                                                         |
| L-3  | `pnpm audit`: uuid < 11.1.1 (GHSA-w5hq-g745-h8pq, moderate) via `@capacitor/cli > xcode`. Dev-only CLI; xcode never passes a buffer.                                                                       | **Fixed:** override `uuid@<11.1.1: 11.1.1` (released 2026-04-29, past the 3-day rule); `cap` still runs. `pnpm audit`: no known vulnerabilities.                                                                                                                                                                                                                                                                                                                  |
| L-4  | gitleaks over the full history: 3 hits, all fake secrets in Worker test fixtures.                                                                                                                          | **Fixed:** `.gitleaksignore` lists their fingerprints; the current lines are marked `gitleaks:allow`. Re-run: no leaks (history and working tree).                                                                                                                                                                                                                                                                                                                |
| L-5  | The CI gitleaks job scans only the pushed commits (12 on the last `main` run), never the whole history.                                                                                                    | Done: weekly full-history scan (C-3).                                                                                                                                                                                                                                                                                                                                                                                                                             |
| L-6  | Production `ALLOWED_ORIGINS` includes `capacitor://localhost` (iOS only; release 1 is Android) and `https://localhost` (needed by the Android WebView). Origin isn't authentication, so the risk is small. | **Fixed (`3e31dbb`, branch `worktree-agent-af61427a72a8848b1`):** `[env.production]` `ALLOWED_ORIGINS` is now `https://offlead.pages.dev,https://localhost`. Add `capacitor://localhost` back only for an iOS build.                                                                                                                                                                                                                                              |
| L-7  | `GET /geocode?q=<postcode>` puts the postcode in the URL. The Worker never logs it, but Workers Logs or Logpush would record the URL if turned on.                                                         | **Fixed (`422596d`, branch `task/worker-privacy-fixes`):** the app sends `POST /geocode {q}`, and the cache key is `HMAC(LIMITS_SECRET, postcode)` (PRIV-03, PRIV-12). `GET /geocode` still answers, marked `Deprecation: true`, for one release of older builds: remove it then. Keep `[observability]` off until it is gone. **2026-10-29: resolved by removal** (decision 67): the Worker has no `/geocode` (GET or POST); the app asks postcodes.io directly. |
| L-8  | The FileProvider shares `cache-path path="."`, the whole cache dir, which includes the WebView's HTTP cache. It's not exported, so only URIs the app grants are readable.                                  | **Fixed (the `GPX:` commit, branch `worktree-agent-ad4ca4a607011289e`):** `file_paths.xml` is now `<cache-path name="share" path="share/" />`. `ShareFilesPlugin` already wrote only to `cache/share/`, and the GPX export uses the same call, so share images and GPX files both go there; the rest of the cache (the WebView's HTTP cache) is no longer reachable through the provider. "Delete all data" empties `cache/share` too (PRIV-04).                  |
| L-9  | The Android WebView has no CSP. Capacitor injects its bridge as an inline script, so a meta CSP would block it.                                                                                            | Accepted: the app loads only bundled files from `https://localhost`, opens external links in the browser, and has mixed content and file access off. Revisit if remote content is ever loaded.                                                                                                                                                                                                                                                                    |
| L-10 | A build without `VITE_API_BASE` falls back to `http://localhost:8787`, and then the CSP has no https Worker origin.                                                                                        | **Fixed:** a production `vite build` now fails if `VITE_API_BASE` is missing or not https, and, once `_headers` is written, if its CSP `connect-src` lacks the Worker's origin (`apps/web/src/security/buildChecks.ts`, wired in `vite.config.ts`, tested in `buildChecks.test.ts`). Resolved in the commit "Strict shape on at 50% road; production build checks the Worker origin". Builds for a local Worker (the device rig) set `OFFLEAD_LOCAL_BUILD=1`.     |
| L-11 | Off-lead reports have no per-park daily cap. A distributed attacker (many /64s or IPv4s) could still push one park's tally.                                                                                | **Fixed (`3e31dbb`, branch `worktree-agent-af61427a72a8848b1`):** each park takes at most 20 reports a UTC day from everyone (`LIMITS.reportsPerParkPerDay`, a `reports-park:<day>:<park>` counter gated on the global reports cap in one statement); the 21st gets 429 and writes nothing (409 `conflict` since the decision 67 review, so the app stops asking instead of showing an error). Tests: `test/reports.test.ts`, `test/spend.test.ts`.               |

**Also fixed on `task/worker-privacy-fixes` (`422596d`), not a T31 finding:**
a wrong or rotated `GRAPHHOPPER_TOKEN` (401 or 403 from the proxy) now opens
the GraphHopper breaker for 5 minutes and aborts the rest of the fan-out, so
loops and walks home go straight to openrouteservice instead of spending 6
to 12 doomed calls per load. Changing the secret deploys a new Worker version,
whose isolates start with the breaker closed.

## What was checked and is fine

**Worker:**

- **Validation:** every body goes through Zod (`readBody`), with
  `requireJson` and `bodyLimit`.
  - `GET` query parameters are parsed strictly: the bbox tuple and span.
  - `/data/:file` uses an allow-list, one closed range of at most 2 MiB,
    and a kill switch. Every refusal happens before any R2 call.
- **D1:** all 13 statements in `src/` are constants with `bind()`. There is
  no string interpolation.
- **Error leaks:** `onError` and every catch return a generic body and log
  only `err.name`. Zod messages describe the constraint, never the value.
  A test throws a D1 error carrying SQL text and checks that the 500 body
  is generic.
- **CORS:** the allowlist is reflected, with `Vary: Origin`. There are no
  credentials. Foreign Origins get 403 on every route.
- **Secrets:** the ORS key, GraphHopper token and `LIMITS_SECRET` are
  Wrangler secrets, never `[vars]` (`REPORTS_SECRET` is no longer used
  since decision 67). `.dev.vars` is
  git-ignored; the example file holds only local placeholders.
  - Upstream URLs must be https or localhost and can't carry credentials.
  - Overrides are off in production.
- **`installHash`:** gone (decision 67). An old build may still send one;
  Zod strips it and nothing reads or stores it.
- **`requestId`:** a random UUID per load, stored only as
  HMAC(`LIMITS_SECRET`, id) for 10 minutes. It gets at most 2 free
  follow-ups, and only after a charged call passed the daily cap. ORS
  calls are still reserved per call. It identifies a load, never a person.

**Web:**

- **Secrets:** gitleaks over `dist`: no leaks. No keys or tokens in the
  bundle; the only `VITE_` values are the API base and the dev-page flag.
- **Third-party code:** none; fonts are self-hosted.
- **DOM sinks:** no `dangerouslySetInnerHTML`, `eval` or `new Function` in
  app code.

**Android:**

- **Merged release manifest:**
  - Only `MainActivity` (launcher) is exported, plus androidx
    `ProfileInstallReceiver`, which is guarded by
    `android.permission.DUMP`.
  - The FileProvider, `InitializationProvider`, `WalkRecorderService` and
    `GoogleApiActivity` are not exported.
  - `ACCESS_BACKGROUND_LOCATION` is stripped.
  - There is no `debuggable` flag, `usesCleartextTraffic` or
    `networkSecurityConfig`.
- **Cleartext:** allowed only in the debug source set, for localhost and
  127.0.0.1 (the device rig).
- **Backups:** `allowBackup="false"`, and both the
  `fullBackupContent` and `dataExtractionRules` files exclude every
  domain, for cloud backup and device transfer alike.
- **WebView** (Capacitor 8.5.3 `Bridge`):
  - Mixed content is off unless configured, and it isn't.
  - File access is left at the default, which is off from API 30.
  - Web contents debugging follows the build's `debuggable` flag.
  - `capacitor.config.ts` sets no `server.url` and no `cleartext`.
- **Journal:** under `getFilesDir()/journal` (app-private, owner-only).
  - Walk ids are checked against `SAFE_NAME`, so there's no traversal.
  - Debug-only exports go to external storage; release exports stay
    private.
  - Coordinates are logged only in debug builds.
- **R8:**
  - Capacitor's consumer rules keep every `Plugin` subclass, so
    `OffleadNativePlugin` and `WalkRecorderPlugin` are kept whole.
    `MessageHandler.postMessage` (`@JavascriptInterface`) is in
    `seeds.txt`.
  - `assembleRelease` passes, and the native unit tests pass.

**Repo:**

- `.gitignore` covers `.dev.vars`, `.env*`, keystores and
  `local.properties`. None of them are tracked.
- The phone-serial history rewrite is done: the commit is no longer in any
  ref, and a serial-pattern scan of every commit found nothing.

## Recommended CI changes (C-1 to C-4 applied; the rest ask-first)

- **C-1 DONE (CI hardening commit on branch `worktree-agent-a1d76b7a32db7f256`). Pin actions to full commit SHAs**, with the tag in a comment, for
  example `actions/checkout@<sha> # v7`. Do this for `actions/checkout`,
  `pnpm/action-setup`, `actions/setup-node`, `actions/cache`,
  `actions/upload-artifact`, `actions/download-artifact` and
  `gitleaks/gitleaks-action`, in all three workflows. Add Dependabot or
  Renovate for `github-actions`, so the pins get updated. (Dependabot/Renovate for `github-actions` is not set up yet.)
- **C-2 DONE** `persist-credentials: false` on every `actions/checkout`. No job
  pushes.
- **C-3 DONE (`secret-scan-weekly.yml`, Mondays 05:00 UTC plus manual run). Full-history secret scan.** Add a weekly `schedule` and a
  `workflow_dispatch` job that runs gitleaks over the whole history (CLI
  `gitleaks git --log-opts=--all`, or the action on a schedule event). The
  `.gitleaksignore` from this task keeps it green.
- **C-4 DONE (`moderate`; local `pnpm audit --audit-level=moderate` found nothing).** Raise `pnpm audit --audit-level=high` to `moderate`, now that the
  tree is clean, or at least run `moderate` as a non-blocking report.
- **C-5 Permissions:**
  - Already least-privilege: `contents: read` at the top of all three
    workflows, and the publish job repeats it.
  - Keep `data-prod` with required reviewers and a `main`-only branch rule
    before the token is added.
  - Inputs reach shell steps only through `env:`, which is correct; keep it
    that way.
- **C-6** Turn on GitHub secret scanning with push protection, and
  Dependabot alerts, in the repo settings. These are founder settings.

### 2026-10-30: `deploy.yml` and the weekly parks refresh, against C-1 to C-5

New: `.github/workflows/deploy.yml`; in `dog-data.yml` the `parks-base` and
`parks` jobs and the publish step moved to `publish-data.ts`.
`actionlint` 1.7.12 (with shellcheck) passes on every workflow.

- **C-1:** every action pinned to the same full SHAs as the other
  workflows, with the tag in a comment. No new action.
- **C-2:** `persist-credentials: false` on every checkout. No job pushes.
- **C-3, C-4:** unchanged (no new dependency).
- **C-5:** `contents: read` at the top and on each job.
  - `parks-base` adds **`actions: read`**, the only wider grant: it lists
    `dog-data` runs on `main` and downloads last week's `parks-state`
    artifact with `gh`. It checks out nothing and runs no project code,
    and has no Cloudflare secret. The build job, which runs third-party
    code (pnpm packages, tippecanoe), gets the artifact through
    `download-artifact` within the run instead, so it needs no grant.
  - `deploy.yml` runs on `workflow_run` only when CI **succeeded** for a
    **push** to `main` of **this** repository (`head_repository` checked: a
    fork's PR from a branch named `main` also reports `head_branch ==
main`), or by hand on `main`. It checks out `workflow_run.head_sha`, the
    commit CI tested; `workflow_run` always runs the workflow file from the
    default branch, so a PR can't change what runs with the token.
  - Inputs and event fields reach shell steps only through `env:`.
  - Cloudflare secrets are set in `env:` of the steps that call Cloudflare
    only: the web build and `pnpm install` run without them.
  - Tokens are per job (runbook, "Automatic deploys"): `production`
    (Workers Scripts, Pages, D1 Edit; Account Analytics Read), `data-prod`
    (Account Analytics Read for `r2-usage`; Workers Scripts Edit for the
    publish, only once approved).
- **Open (owner):** environment secrets and `main`-only branch rules need
  GitHub Pro for a private repo; the account is on Free. Until then the
  environments can't hold the tokens (runbook, "Automatic deploys").
- **Open (follow-up):** the publish token needs Workers Scripts Edit for
  Wrangler's remote bindings, which could also deploy over the production
  Worker. The S3 API with a bucket-only R2 token would be narrower.
- **Found:** `wrangler d1 info` (4.152.0) reports `rows_written_24h: 0`
  when the analytics query returns GraphQL errors (it ignores them), so a
  token without Account Analytics Read would make the parks loader think
  the day was empty. The `parks` job runs the same query first and stops
  unless it returns no errors and exactly one account (fail closed). A
  manual load uses the owner's `wrangler login`, whose analytics access
  was not checked here, and the loader itself still trusts the figure: a
  follow-up for the loader (`docs/evidence/lessons.md`).

## Shared files touched

| File                                             | Owner  | Change                                                                                                                                 |
| ------------------------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/worker/src/guards.ts` (`clientIp`)         | shared | /64 keying. It changes the subject that `limits.ts` and `ratelimit.ts` (T33b) and `reports.ts` (T16) receive; their code is untouched. |
| `apps/worker/src/index.ts`                       | shared | `secureHeaders` middleware.                                                                                                            |
| `apps/worker/test/helpers.ts`                    | shared | Two `gitleaks:allow` comments.                                                                                                         |
| `apps/web/android/app/build.gradle`              | shared | Release R8. The manifest (shared with T18) was not edited.                                                                             |
| `apps/web/vite.config.ts`, `apps/web/index.html` | shared | Headers plugin; comment only in `index.html`.                                                                                          |
| `pnpm-workspace.yaml`, `pnpm-lock.yaml`          | shared | uuid override.                                                                                                                         |

Not edited: `limits.ts`, `ratelimit.ts`, `events.ts`, `reports.ts`, the share
code, the FileProvider and the manifest.

## Production checklist (T27)

1. Build Pages with `VITE_API_BASE=https://<worker>` (`VITE_SENTRY_DSN` is gone with Sentry, decision 67). The build itself now refuses a missing or non-https
   `VITE_API_BASE` and a `_headers` whose `connect-src` lacks the Worker
   origin (L-10); still check that `dist/_headers` has no `localhost`.
2. Run `curl -sI https://<pages-host>/` and check for CSP, HSTS, `nosniff`,
   `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy`. Open the
   app and check the console for CSP violations: the map, a loop, the
   summary, share.
3. Run `curl -sI https://<worker>/health` and check for `nosniff`,
   `X-Frame-Options: DENY` and `content-security-policy: default-src 'none'`.
4. Smoke-test a signed, R8-minified release APK on the A15: start a walk,
   screen off, finish, share.
5. ~~Drop `capacitor://localhost` from production `ALLOWED_ORIGINS` (L-6).~~
   Done in `wrangler.toml` (decision 67 branch); deploys with the Worker.
