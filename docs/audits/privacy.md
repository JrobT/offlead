# Privacy and UK GDPR audit (T30)

**Goal:** know every piece of personal data Offlead touches, where it goes and
for how long, and list what must change before launch.

**Scope:** this first pass is the **data inventory and the gap list**. It was
written from the code on `main` at `2172335` (2026-10-28), read in full:

- the Dexie schema and every write;
- `lib/platform/*` and the Android manifest, backup rules and Java sources;
- every Worker route, migration and helper;
- `installHash`;
- the share and export paths;
- the pipeline outputs.

No application code was changed. Guard tests were added (see §6).

**Not legal advice.** Items marked **Founder** or **Lawyer** need a decision
from a person. Everything else is engineering.

**Status of parallel work.** Sentry and the client event emitter (T24), and
the `/privacy` and `/terms` pages (T27), have since landed, and the app-side
fixes below were made on top of them. Rive (T25) was still a requirement when this was written. Instagram direct
sharing (T18) has since been dropped (SPEC decision 49).

---

## 0. Decision 67 (2026-10-29): read this first

Decision 67 removed personal data from the operator's own server. Sections 1
to 8 below describe the code as it was audited on 2026-10-28 and are kept as
history; where they disagree with this section, **this section and
[`dpia.md`](dpia.md) are current**. The policy (`apps/web/src/legal/content.ts`)
and the Play Data safety answers (`docs/play-release.md` §6) were rewritten to
match on the same day.

**What leaves the phone now:**

| What                                                                                                                                                                                                            | To                                                                        | Identifier?             | Kept                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------- |
| ~500 m grid square (`packages/core/src/grid.ts`), distance bucket (`targetBucket`), seeds, a per-search random number, the loop options on (T39: up to four flags, `lit`, `paved`, `hot`, `quiet`; no position) | Worker; the square's centre (and the options' model rules) to the routers | None                    | Loops cached per square, bucket and options        |
| Park-scores box: the square's centre ± the bucket, snapped outwards to 0.01° (~1 km); never the position                                                                                                        | Worker                                                                    | None                    | Not stored                                         |
| Dog-data PMTiles ranges for loop scoring: the square, the bucket and the Worker's loops; never the position (the map's dog-spot layer follows the map view)                                                     | Worker → R2                                                               | None                    | Not stored                                         |
| Off-lead answer: park id + yes / no / unsure                                                                                                                                                                    | Worker → D1                                                               | None (no hash, no IP)   | Answer 90 days, per-park totals kept               |
| Usage event: name + small band                                                                                                                                                                                  | Worker → D1 daily tallies                                                 | None                    | 13 months, deleted by the daily cron (decision 52) |
| Postcode (typed): stays on the phone. Only its area letters (`SW`) reach our Pages site, as a request for `/pc/<release>/SW.json` (none on Android)                                                             | Nobody (Pages sees the area)                                              | Pages sees the IP       | Not stored                                         |
| Map tiles and fonts                                                                                                                                                                                             | `tiles.openfreemap.org` directly                                          | OpenFreeMap sees the IP | Its logs: no IPs by default, 7 days                |
| Every request's IP address                                                                                                                                                                                      | Cloudflare (our processor)                                                | The IP itself           | Cloudflare's terms; our code never reads it        |

**Gone:** the install id and weekly `installHash` (the web app clears the old
id from the settings row on first load); per-address and per-install rate
limits and their `limit_counters` keys (global daily caps and kill switches
stay); `report_guards` and every HMAC of an IP or install; `/geocode` and its
cache; `/route-home` ("Find a way home" is worked out on the phone from the
loop on screen); Sentry, in the web app and the Android native SDK and
Gradle plugin (decision 53 is superseded). Nothing in the app sends crash
reports.

**Effect on the findings:** see the Status column in §1. PRIV-02, 03, 07, 11
and 12 are resolved or made obsolete by 67; PRIV-01 no longer applies
(Sentry removed). Still open: PRIV-14 (share-card time). PRIV-08's GraphHopper host
is closed by decision 69 (Oracle Cloud, London; below). New, from the DPIA: the typed postcode and IP reaching
postcodes.io (DPIA R3, closed 2026-10-30, below) and the GPX export carrying the full track (R6).

**Postcodes on the phone (2026-10-30, DPIA §10).** postcodes.io is no longer
used, so it is off the processor and recipient lists, the CSP and the policy.
The app fetches one file per postcode area (`/pc/<release>/SW.json`) from our
own Pages site, or reads the copy built into the Android app, and finds the
postcode in it on the phone. The data is OS Code-Point Open (Open Government
Licence) for Great Britain and sector positions from OpenStreetMap (ODbL) for
Northern Ireland, built by `pipeline/postcodes.ts` (runbook, "Postcode data").
Our side can see at most the area letters, which is coarser than the square a
loop request already sends; no third party sees anything.

**Open access land (T41, 2026-10-30).** England's open access land
(Natural England's CRoW Act 2000 Access Layer, Open Government Licence v3.0,
`docs/audits/open-access-land.md`) is a fourth PMTiles file, `access-gb.pmtiles`,
read through `GET /data/:file` like the pins. The phone tests the shown loop's
line against the polygons it reads; the loop never leaves the phone for this.
What the Worker and Cloudflare can see is a range of the file (the tile
addresses cover about 12 km round the loop), the same kind of request the pins
and green files already get, and the Worker logs the file name only. The
season (1 March to 31 July) comes from the phone's own date. The loop's line is
tested on the phone and is not stored. The data is public and has no user data
in it.

**GraphHopper on Oracle Cloud (decision 69, 2026-10-29).** Routes now come
from our own GraphHopper server, hosted by Oracle Cloud Infrastructure (Always
Free, region UK London) behind Caddy with a bearer token, with openrouteservice
as the fallback. Until there is a domain its HTTPS name is a free
`<ip>.sslip.io` hostname that only Cloudflare's Worker resolves. What it
receives is unchanged in kind: the square's centre and the rounded walk
length, from the Worker, never a walker's position or an IP. It keeps no
logs (no Caddy access log, GraphHopper loggers at WARN), and the owner alone
administers it, by SSH from one address. The DPIA was re-run
([`dpia.md`](dpia.md) §9): no new risk for walkers. The ICO position of
decision 68 is unchanged (see the last section).

**Personal data the operator still processes:** IP addresses, processed by
Cloudflare as processor (its DPA v6.4 names the customer as controller and
lists IPs in logs as personal data); the contact mailbox; the closed test's
tester list and feedback. This is why the ICO fee is still due (see "ICO
data protection fee self-assessment" at the end).

---

## 1. Summary

Offlead is privacy-friendly by design:

- walks never leave the device;
- the Worker never logs coordinates, and tests prove it per route;
- install ids are hashed weekly;
- report ids and IPs are HMACed per day;
- nothing is backed up off the phone.

The gaps are mostly about **claims and edges**, not the core design:

| Id      | Severity | Gap (short)                                                                                            | Status                                                                                                                          |
| ------- | -------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| PRIV-01 | High     | Sentry's default SDK setup would leak coordinates, URLs, IPs and screenshots                           | **Removed by decision 67**: Sentry is out of the app; the project was deleted 2026-10-30                                        |
| PRIV-02 | High     | Reports are pseudonymous for 90 days (HMAC of IP and install), but SPEC and the policy say "anonymous" | **Superseded by 67**: no guards, HMACs or IP use; the phone stops repeat answers                                                |
| PRIV-03 | Medium   | The postcode and the start-centred box travel in GET query strings                                     | **67**: `/geocode` removed (phone → postcodes.io). Box from the square's centre ± the bucket, on a 0.01° grid                   |
| PRIV-04 | Medium   | "Delete all data" leaves the offline tile cache, the WebView HTTP cache and `files/exports`            | Fixed: web layer `521c145`, WebView cache and exports `2d8fa6b`                                                                 |
| PRIV-05 | Medium   | Loops are never purged (SPEC: 7 days). Each one stores the exact start point                           | Fixed (`2fbe331`)                                                                                                               |
| PRIV-06 | Medium   | Usage counters (T24) need a PECR route: consent, or the 2025 statistics exemption with an opt-out      | Fixed (`76161b2`). PECR Sch. A1 para. 5 in force 5 Feb 2026; counters now carry no id (67)                                      |
| PRIV-07 | Medium   | `/route-home` sends the exact start (often home) to openrouteservice. The client sends the exact start | **Resolved by 67**: way home on the phone; routers get only a square centre                                                     |
| PRIV-08 | Medium   | Data regions and processor terms are not fixed yet: D1, Sentry, the GraphHopper host                   | D1 WEUR done; Sentry gone (67); Cloudflare DPA v6.4 checked. GraphHopper host: Oracle Cloud, London (69, `dpia.md` §9)          |
| PRIV-09 | Medium   | `/privacy` and `/terms` did not exist (the Settings links led to "Not found")                          | Policy and terms rewritten for 67; the date and the GraphHopper host (Oracle, London) are done. Play form: `play-release.md` §6 |
| PRIV-10 | Low      | The Capacitor bridge logs plugin results, including fixes, to logcat in debug builds                   | Fixed (`38f3ed0`)                                                                                                               |
| PRIV-11 | Low      | `events_seen` (per-day install buckets) is never deleted                                               | **Obsolete (67)**: no install buckets; plain daily tallies                                                                      |
| PRIV-12 | Low      | The geocode cache key is a plain SHA-256 of the postcode, so it can be reversed                        | **Obsolete (67)**: no geocode cache; the server never sees a postcode                                                           |
| PRIV-13 | Low      | Rive (T25) loads its WASM from a public CDN by default                                                 | **Obsolete**: Rive dropped (decision 50, SVG Teemo)                                                                             |
| PRIV-14 | Low      | Share cards: the trimmed true-shape route plus the date and time can still be matched to a map         | Open (founder)                                                                                                                  |

Details, fixes and tests are in §5. **Update (T30 app-side fixes, branch
`task/T30-client-fixes`):** the app-side findings are fixed and their guard
tests are on. Each finding in §5 has a **Status** line with its commit. The
§2 to §4 tables describe the code as audited and are corrected where a fix
changed them.

**Update (Worker and native follow-ups, branch `task/worker-privacy-fixes`):**
PRIV-02, PRIV-03 (postcode), PRIV-04 (native half), PRIV-11 and PRIV-12 are
fixed and their guard tests are on. PRIV-02 needs **D1 migration 0005**,
which the founder must approve before it is applied anywhere but a local D1.

---

## 2. Data inventory

### 2.1 On the device

On the web, this is the browser's IndexedDB, Cache Storage and
local/session storage for the app's origin. On Android, it is the same
inside the WebView, plus app-private files.

None of it is sent anywhere, except where the "Leaves the device" column
says so. **Release 1 has no sync and no accounts.**

| Data                                                                                             | Where                                                                                             | Why                                                | Retention (enforced?)                                                                                                                            | Leaves the device                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Walks**: full GPS track (lat, lng, time, accuracy), times, distance, steps, goal, parks passed | Dexie `walks` (`lib/db/schema.ts`)                                                                | History, stats, pace calibration                   | Until the user deletes the walk or uses "Delete all data" (enforced)                                                                             | No                                                                                                                                                                       |
| **Walk draft** while recording                                                                   | Dexie `walks` with `recording: true` (`WalkRecorder.ts`)                                          | Survives the page being killed                     | Becomes a walk, or is discarded (`RecoveryPrompt.tsx`)                                                                                           | No                                                                                                                                                                       |
| **Native journal**: every fix as JSONL                                                           | `files/journal/<walkId>.jsonl`, app-private (`WalkJournal.java`)                                  | Recording with the screen off (decision 43)        | Cleared after it is folded into Dexie. Orphans are cleared at launch (`recovery.ts`). "Delete all data" clears all journals (enforced)           | No                                                                                                                                                                       |
| **Loops shown**: geometry, **exact start point**, pins, parks, seed                              | Dexie `loops` (`useLoops.ts:272`)                                                                 | Walk a shown loop; favourites; "walk this again"   | 7 days unless walked, still recording or favourited. **Enforced since `2fbe331` (PRIV-05)**: purged at app start and after each walk             | No                                                                                                                                                                       |
| Favourites                                                                                       | Dexie `favourites`                                                                                | Pinned loops                                       | Until deleted                                                                                                                                    | No                                                                                                                                                                       |
| **My places** (T36): position and a label the walker types                                       | Dexie `places` (schema v3)                                                                        | Private pins on the maps; GPX waypoints            | Until the walker deletes the place or uses "Delete all data" (clears every table; tested). In a GPX file only when the walker exports one        | No. Never sent to the Worker, never in telemetry                                                                                                                         |
| Parks seen (park id, first seen, visits)                                                         | Dexie `parksSeen`                                                                                 | "New parks", "favourite spots"                     | Until "Delete all data"                                                                                                                          | No                                                                                                                                                                       |
| (Superseded by 67.) Settings: pace, units, theme, last goal, **`installId`** (random UUID)       | Dexie `settings`                                                                                  | Preferences. `installId` feeds the weekly hash     | Until "Delete all data", which also issues a new `installId` (enforced, tested)                                                                  | `installId`: never raw. Only `SHA-256("offlead-install-v1:<week>:<id>")` (`lib/installHash.ts`)                                                                          |
| Theme mirror, power-tip dismissal                                                                | `localStorage` (`offlead.theme`, the sleep-tip key)                                               | First paint without a flash; don't nag twice       | Not cleared by "Delete all data". Not personal                                                                                                   | No                                                                                                                                                                       |
| Used history keys                                                                                | `sessionStorage` `offlead.walking.used`                                                           | Back after a walk doesn't start another            | Tab session                                                                                                                                      | No                                                                                                                                                                       |
| Goal and **start point** in router state                                                         | `history.state` (`GoalScreen.tsx:92`, `LoopOptions.tsx:194`)                                      | Passing the query between screens                  | Tab session (and browser session restore)                                                                                                        | No                                                                                                                                                                       |
| **Offline map tiles** (OpenFreeMap z10–14 around each walked loop, plus glyphs)                  | Cache Storage `offlead-tiles-v1`, Android only (`lib/map/tileCache.ts`, `prefetch.ts`)            | Map works with no signal mid-walk                  | Up to 800 entries, oldest dropped. **Cleared by "Delete all data" since `521c145` (PRIV-04)**. The tile x/y values trace the areas of past walks | No (the requests themselves go to OpenFreeMap, see §2.3)                                                                                                                 |
| WebView HTTP cache: tiles, `/park-scores?bbox=` responses (5 min), `/data` ranges (1 day)        | Browser/WebView cache                                                                             | Normal HTTP caching                                | Browser-managed. **Cleared by "Delete all data" since `2d8fa6b` (`OffleadNative.clearWebData`, PRIV-04)**                                        | No                                                                                                                                                                       |
| GeoJSON exports                                                                                  | `files/exports/` (release) or the external files dir (debug), `OffleadNativePlugin.writeTextFile` | Dev and spike pages only (compiled out of release) | Deleted by "Delete all data" since `2d8fa6b` (PRIV-04)                                                                                           | Only if the user copies them. Debug builds put them where `adb` can read them                                                                                            |
| Share image (PNG)                                                                                | Memory, then a download or a share sheet                                                          | Share a walk                                       | Not stored by the app                                                                                                                            | **Yes, when the user shares it.** Route trimmed 200 m at each end, no start dot, no map, no coordinates. A chosen photo's EXIF never reaches the card (`decodePhoto.ts`) |
| Android backups                                                                                  | none                                                                                              | n/a                                                | `allowBackup=false`. Extraction rules exclude every domain from cloud backup and device transfer (tested)                                        | No                                                                                                                                                                       |

### 2.2 On the server (Cloudflare Worker, D1, Cache API)

| Data                                                                                                                                                 | Where                                                                       | Why                                                        | Retention (enforced?)                                                                                                     | Personal?                                                                                                                      | Who can see                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| (Superseded by 67: a grid square, not a start point.) **Start point** (`POST /loops`): exact, as sent                                                | Worker memory only                                                          | Generate loops                                             | The request only. Used exactly once, for the UK check (`loops.ts`). Everything else uses it snapped to 3 dp (about 100 m) | Yes, precise location (often home)                                                                                             | Nobody: not logged or stored |
| Snapped start (3 dp) + distance bucket + seed → loop geometry                                                                                        | Cache API key `cache.offlead.invalid/loops/v4?...` (`cache.ts`)             | Reuse loops, protect the ORS quota                         | 24 h (Cache-Control)                                                                                                      | Approximate location, not linked to anyone                                                                                     | Cloudflare (per data centre) |
| (Superseded by 67.) **Current position and start** (`POST /route-home`): exact                                                                       | Worker memory, then GraphHopper or ORS                                      | Directions back                                            | The request only. Not cached, not logged                                                                                  | Yes, precise location                                                                                                          | The router host (see §2.3)   |
| (Superseded by 67.) **Postcode** (`POST /geocode {q}`; the deprecated `GET /geocode?q=` stays one release for older builds)                          | Request body; postcodes.io; Cache API key = `HMAC(LIMITS_SECRET, postcode)` | Start from a postcode                                      | Cache 30 days (24 h when not found). Never logged by our code                                                             | Can be a home. In the body, not the URL (PRIV-03 fixed). Keyed hash (PRIV-12 fixed)                                            | Cloudflare; postcodes.io     |
| **Box around the start** (`GET /park-scores?bbox=`), 5 dp                                                                                            | URL query string                                                            | Walkers' scores for nearby parks                           | The request; browser cache 5 min                                                                                          | Its centre is the start point (PRIV-03)                                                                                        | Cloudflare                   |
| (Superseded by 67.) **IP address** (`cf-connecting-ip`)                                                                                              | Worker memory; Workers Rate Limiting keys `ip:<addr>`                       | Rate limits, quota protection                              | Rate-limit windows are 60 s, inside Cloudflare                                                                            | Yes                                                                                                                            | Cloudflare                   |
| (Superseded by 67.) **Install hash** (weekly SHA-256 of `installId`), on `/loops`, `/reports` and `/events`                                          | Worker memory; rate-limit keys `install:<hash>`                             | Per-install limits; counting distinct installs             | The request; 60 s windows                                                                                                 | Pseudonymous identifier, linkable within one week                                                                              | Cloudflare                   |
| (Superseded by 67.) `limit_counters`: `HMAC(LIMITS_SECRET, scope:window:ip or hash)`, a count, an expiry                                             | D1 (`0003_limits.sql`, `limits/`)                                           | Hourly and daily limits; ORS and R2 budgets                | Window + 1 day; pruned by the daily cron (enforced). Request-id rows: 10 min. Then 7 days in D1 Time Travel (S3)          | Pseudonymous for at most 2 days (whoever holds the secret and an IP can recompute the key)                                     | Founder (D1 console)         |
| **`offlead_reports`**: park id, answer, day (no hash since migration 0005)                                                                           | D1 (`0001_reports.sql`, `0005_report_guards.sql`, `reports.ts`)             | Walkers' off-lead answers                                  | **90 days**, by the daily cron (`retention.ts`, enforced and tested), then 7 days in D1 Time Travel (S3)                  | Anonymous: nothing links a report to an install or an address (PRIV-02 fixed)                                                  | Founder                      |
| (Superseded by 67.) **`report_guards`**: day, park id, `install_hmac` = HMAC(REPORTS_SECRET, hash + day), `ip_hmac` = HMAC(REPORTS_SECRET, IP + day) | D1 (`0005_report_guards.sql`, `reports.ts`)                                 | One report per park, per install and per IP, per day (409) | **Until the next daily cron** (03:23 UTC), then 7 days in D1 Time Travel, restorable only by the account owner (S3)       | Pseudonymous for that day only: with the secret and an IP, the founder could tell which parks it reported on today             | Founder                      |
| `park_scores`: yes / no / unsure totals per park, and the park's point (copied from `parks`, migration 0006)                                         | D1                                                                          | The score shown on cards                                   | Kept (aggregate)                                                                                                          | No                                                                                                                             | Public via `/park-scores`    |
| `events_daily`: day, event, dimension bucket, count, value sum, occupied install buckets                                                             | D1 (`0002_events.sql`, `events.ts`)                                         | Success metrics (SPEC §3)                                  | Kept (aggregate)                                                                                                          | No                                                                                                                             | Founder                      |
| (Superseded by 67.) `events_seen`: day, event, dimension, bucket (first 12 bits of the install hash)                                                 | D1                                                                          | Linear counting of distinct installs                       | The day only: the daily cron deletes earlier days (PRIV-11 fixed), then 7 days in D1 Time Travel                          | Very weak. With few users, one bucket is about one install for a week                                                          | Founder                      |
| `parks`: park id, a point inside it, name                                                                                                            | D1 (`0004_parks.sql`), from the pipeline                                    | Validating reports; box queries                            | Rebuilt with the data                                                                                                     | No (public OSM and OS data)                                                                                                    | Public                       |
| Log lines (`logLine`, `console.error`)                                                                                                               | Workers runtime                                                             | Operations                                                 | **No `[observability]` in `wrangler.toml`: not persisted.** Seen live only through `wrangler tail`                        | No. Counts, statuses, buckets, latency, error names. Tests check every route, the error path and the cron                      | Founder                      |
| Request metadata (URL with query string, IP, Cloudflare's IP geolocation)                                                                            | Cloudflare edge; `wrangler tail`; Workers Logs invocation logs if enabled   | Platform                                                   | Cloudflare's own terms                                                                                                    | Yes. The box query string is snapped to 0.01°. The postcode is in the body, except from builds older than the switch (PRIV-03) | Cloudflare; founder via tail |
| Dog-data PMTiles, `GET /data/:file` ranges                                                                                                           | R2 + Cache API                                                              | Map pins and green spaces                                  | Weekly builds; range cache 30 days                                                                                        | No. Logs carry the file name only, never the range or the IP                                                                   | Public                       |

**D1 Time Travel (review S3, 2026-10-28).** D1 keeps point-in-time recovery
of the whole database: **7 days on the Free plan** (30 on Paid), and it
can't be turned off. So every row the daily cron deletes (`report_guards`,
`events_seen`, expired `limit_counters`, reports past 90 days), and the two
HMAC columns migration 0005 dropped, stay restorable by the account owner
for 7 days after they leave the live database. Nobody else can read them,
and nothing in the Worker reads backups. Every "deleted by the cron" claim
in this audit and in the policy means "deleted from the live database, and
gone from D1's backups 7 days later". A subject-access or erasure answer
about reports should say so (§4).

**`installHash` in short (superseded by decision 67: there is no install id or hash now).** The hash is `SHA-256("offlead-install-v1:<UTC
week>:<installId>")`. The salt is public, so it is pseudonymisation, not
anonymisation. Within one week, the Worker could link one install's requests
together (it doesn't store them). Across weeks it can't. Without the
`installId`, which never leaves the phone, no one can compute it. "Delete
all data" issues a new `installId`.

### 2.3 Third parties and processors

| Party                                                                                                    | Role (to confirm, **Lawyer**)                                                                                                                                                                                                                                                                                                                                                                                                       | Receives                                                                                                                                                                                                                                           | Location / transfer                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare** (Workers, D1, R2, Cache, Rate Limiting, Pages)                                            | Processor under its self-serve DPA                                                                                                                                                                                                                                                                                                                                                                                                  | Everything the app sends the Worker: IP, start point, route-home positions, postcode, box, install hash, reports, counters. Pages: the IP and URL of every web visit                                                                               | US company with a global edge (requests are handled near the user). D1's primary region is set when the database is created: **not chosen yet (PRIV-08)**. UK→US: Cloudflare's DPA (UK addendum / IDTA, and its Data Privacy Framework certification) |
| **Self-hosted GraphHopper, hosted by Oracle Cloud Infrastructure (UK London, Always Free; decision 69)** | We are the controller. Oracle is the host and acts as our processor under its cloud terms and data processing agreement                                                                                                                                                                                                                                                                                                             | (Since 67, 69.) From the Worker only: the square's centre and the rounded walk length (loops). No exact position, no IP of a walker (it sees Cloudflare's), no id. Logging is off (`services/graphhopper/config.yml`, tested; no Caddy access log) | **UK (London, `uk-london-1`)**: no transfer abroad (PRIV-08 done)                                                                                                                                                                                     |
| **openrouteservice** (HeiGIT gGmbH)                                                                      | Fallback router. Their terms decide processor or independent controller (**Lawyer**)                                                                                                                                                                                                                                                                                                                                                | From the Worker only, with our API key: the snapped start (loops), and the **exact** current position and start (route home, PRIV-07). No user IP                                                                                                  | Germany (EU). UK adequacy regulations cover transfers to the EEA                                                                                                                                                                                      |
| (Removed 2026-10-30.) **postcodes.io** (Ideal Postcodes)                                                 | None: postcodes are looked up on the phone from our own files (OS Code-Point Open; OpenStreetMap for BT)                                                                                                                                                                                                                                                                                                                            | Nothing                                                                                                                                                                                                                                            | n/a                                                                                                                                                                                                                                                   |
| **OpenFreeMap**                                                                                          | Independent service (no contract)                                                                                                                                                                                                                                                                                                                                                                                                   | **Directly from the device**: the user's IP, user agent, Origin, and the z/x/y tiles around the start, the loops and the walk (z10–14). That reveals the area to about 1–2 km                                                                      | Unknown: **Founder** to check OpenFreeMap's hosting and log policy                                                                                                                                                                                    |
| (Superseded by 67.) **Sentry**                                                                           | Built (T24, `lib/telemetry`). Fixed in `7486d74`: `beforeSend` and `beforeBreadcrumb` scrub coordinates, boxes, ids, query strings and tile URLs; console, tile, `/geocode` and `/park-scores` breadcrumbs are dropped; no user, no request headers; replay, tracing, screenshots and view hierarchy off; `sendDefaultPii` false. The project-side "Prevent storing of IP addresses" and the EU region stay the founder's (PRIV-08) | `privacy.test.ts` PRIV-01 tests, `scrub.test.ts`                                                                                                                                                                                                   |
| **Google Play**                                                                                          | Independent controller (Play Console, Android vitals)                                                                                                                                                                                                                                                                                                                                                                               | Install, Play statistics, crash reports from users who share diagnostics. Fused location runs in Google Play services under the user's device settings                                                                                             | US                                                                                                                                                                                                                                                    |
| **Share targets** (T18, system share sheet)                                                              | Independent controller                                                                                                                                                                                                                                                                                                                                                                                                              | Only when the user taps Share: the card image goes to the app they pick in the system share sheet (Instagram, WhatsApp, etc.). Offlead sends it nowhere itself and has no Meta App ID                                                              | US                                                                                                                                                                                                                                                    |
| **Rive** (T25, not built)                                                                                | n/a if self-hosted                                                                                                                                                                                                                                                                                                                                                                                                                  | By default the runtime fetches its WASM from a public CDN, which sends the user's IP to the CDN (PRIV-13)                                                                                                                                          | Self-host it                                                                                                                                                                                                                                          |
| GitHub Actions, Geofabrik, OS Open Greenspace, Natural England (CRoW access land)                        | Pipeline only                                                                                                                                                                                                                                                                                                                                                                                                                       | No user data. Public map data in, PMTiles out (`pipeline/`)                                                                                                                                                                                        | n/a                                                                                                                                                                                                                                                   |

Fonts are self-hosted (`@fontsource`). MapLibre has no telemetry. There are
no ad, attribution or analytics SDKs. `index.html` loads nothing from
another host (tested).

### 2.4 Lawful basis (proposed; **Lawyer** to confirm)

| Processing                                                          | Proposed basis                                                                                                                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Data that stays on the device                                       | The founder never receives it. It isn't his processing in the usual sense, but the policy should still describe it                                                             |
| Start point, route home and postcode sent to the Worker and routers | Art. 6(1)(b), the service the user asked for (if the terms form a contract), or 6(1)(f), legitimate interests                                                                  |
| (Superseded by 67.) IPs and install hashes for rate limits          | 6(1)(f): security, fair use, keeping a free service free. Needs a short legitimate interests assessment                                                                        |
| Off-lead reports                                                    | 6(1)(f). Optional and skippable                                                                                                                                                |
| Usage counters                                                      | 6(1)(f) for the counting. **PECR reg. 6** for reading `installId` from device storage for analytics (PRIV-06)                                                                  |
| (Superseded by 67.) Sentry crash reports                            | 6(1)(f)                                                                                                                                                                        |
| DPIA                                                                | The ICO lists "tracking an individual's geolocation" as likely high risk. Most location stays on the device, but start points are sent. **A short DPIA is advisable (Lawyer)** |

---

## 3. Every way a coordinate or an id could leak

| Channel                                  | Today                                                                                                                                                                                                                                                                                                         | Guard                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Worker log lines**                     | Clean. `logLine` gets counts, statuses, buckets and latency. Errors log `err.name` only (`index.ts` `onError`, `limits/`). `GET /data` logs `file` only after allow-listing                                                                                                                                   | Per-route tests, plus `apps/worker/test/privacy.test.ts`: all routes, the error path and the cron in one sweep |
| **Cloudflare request logs / tail**       | The postcode now travels in a POST body (`422596d`); only the deprecated `GET /geocode?q=`, kept one release for older builds, still puts it in a URL. `?bbox=` is snapped outwards to 0.01° (`bf71212`). Both would show in `wrangler tail`, and in invocation logs if Workers Logs is switched on (PRIV-03) | `privacy.test.ts` (web): if `[observability]` is added, `invocation_logs = false`. Plus the PRIV-03 tests      |
| **D1**                                   | No raw IP, hash or coordinate (tested). Report HMACs live in `report_guards` for their day only; the cron deletes earlier days (PRIV-02). `events_seen` keeps today only (PRIV-11)                                                                                                                            | Worker `privacy.test.ts` checks every written table. PRIV-02 and PRIV-11 tests                                 |
| **Cache API**                            | Loops: snapped start in the key, 24 h. Geocode: `HMAC(LIMITS_SECRET, postcode)`, 30 days; nothing cached without the secret (PRIV-12). Not reachable from outside the Worker                                                                                                                                  | Existing `loops.test.ts` and `geocode.test.ts`                                                                 |
| **Upstream routers**                     | Loops: snapped start only, no hash or IP (tested). Route home: **exact** positions (PRIV-07)                                                                                                                                                                                                                  | Worker `privacy.test.ts`                                                                                       |
| **GraphHopper server logs**              | Off: no access log, resource and http loggers at WARN                                                                                                                                                                                                                                                         | Web `privacy.test.ts` reads `config.yml`                                                                       |
| (Superseded by 67.) **Sentry**           | Not built. Risks for T24: fetch breadcrumbs carry `?q=` and `?bbox=` URLs; MapLibre errors carry tile URLs (`tileCache.ts` `httpError`); console breadcrumbs; default IP capture; Capacitor screenshots and view hierarchy show the map round home; replay and tracing record URLs and screens                | PRIV-01 `it.todo`s                                                                                             |
| **Analytics**                            | `/events` takes names from an enum and dimensions matching `isAllowedDim` (no runs of 5+ digits). `value` is any number ≤ 1e9, so a buggy client could send a latitude, summed per day                                                                                                                        | `events.test.ts` checks rows and logs                                                                          |
| **App URLs**                             | No coordinates in paths or queries (router state instead). Walk ids (UUIDv7, which carry a start time) appear in `/walks/:id` paths. On the web, a reload sends that path to Pages                                                                                                                            | n/a (low)                                                                                                      |
| **Native logs**                          | Java logs only through `debugLog`, which is debug-only and never takes a coordinate (`android-logging.test.ts`). **The Capacitor bridge logs plugin results (fixes) to logcat in debug builds (PRIV-10).** Release builds are clean                                                                           | PRIV-10 test                                                                                                   |
| **Crash reports (Android vitals)**       | Java stack traces only. Exceptions are built without coordinates                                                                                                                                                                                                                                              | n/a                                                                                                            |
| **Debug builds**                         | Cleartext to localhost only; WebView remote debugging on (Capacitor default for debuggable); exports in the external files dir; bridge logging (PRIV-10). Founder and rig builds only, never Play                                                                                                             | Release check in T31                                                                                           |
| **Backups and device transfer**          | None (manifest plus rules)                                                                                                                                                                                                                                                                                    | Web `privacy.test.ts`                                                                                          |
| **FileProvider / sharing**               | Only the cache dir can be shared, never the journal or exports                                                                                                                                                                                                                                                | Web `privacy.test.ts`                                                                                          |
| **Share images**                         | No map, coordinates, place names or start dot; 200 m trimmed off each end; photo EXIF dropped. The route keeps its true north-up shape, and the card shows date and time (PRIV-14)                                                                                                                            | `renderCard.test.ts`                                                                                           |
| **Third-party requests from the device** | OpenFreeMap only (IP + tile area). Rive's CDN later (PRIV-13)                                                                                                                                                                                                                                                 | Web `privacy.test.ts` allow-lists the hosts in the source                                                      |
| **Repository**                           | Spike start files list public parks only; private starts go in git-ignored `pipeline/out/`. Founder-area evidence is described, not geolocated, as far as this pass read. Images in `docs/evidence` and the git history (the phone serial) are T31's gitleaks pass                                            | T31                                                                                                            |

---

## 4. UK GDPR rights and other duties

| Right / duty                           | How it works today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Gap                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Be informed** (Art. 13)              | No policy page yet (T27). Settings links to `/privacy` and `/terms`, but no route serves them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | PRIV-09                                                                            |
| **Access / portability** (Art. 15, 20) | Device data: the user sees it in the app. There is no export in release builds. Server data can't be tied to a person without the `installId` (never shown) or an IP plus a day. Art. 11 applies: the policy should say so, and that the founder will help if the user can supply those details                                                                                                                                                                                                                                                                                                       | Optional: a "Download my walks" GPX/JSON export (release 2)                        |
| **Erasure** (Art. 17)                  | "Delete all data" (Settings, with a confirm dialog) clears every Dexie table and the native journals, and issues a new `installId` (tested). Since `521c145` it also empties Cache Storage (the tile cache) and the app's `offlead.*` keys in `localStorage` and `sessionStorage`. Since `2d8fa6b`, on Android, it also clears the WebView HTTP cache and the exports dirs (`OffleadNative.clearWebData`). Server reports are unlinkable after their day (PRIV-02) and age out after 90 days, in the live database; deleted rows stay in D1 Time Travel for 7 more days (S3); counters are aggregates | Done (PRIV-02, PRIV-04)                                                            |
| **Object** (Art. 21)                   | Reports are optional. Counters have an opt-out: Settings, "Share anonymous usage counts" (PRIV-06)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | PRIV-06                                                                            |
| **Rectify / restrict**                 | Not meaningful: the user edits or deletes on the device                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | n/a                                                                                |
| **Automated decisions**                | None with legal or similar effects (loop ranking only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | n/a                                                                                |
| **Children**                           | Not targeted (no age gate). The ICO Children's code applies if children are _likely_ to use it. Good defaults already: location is asked for only on tap, a visible notification while recording, no profiling, no nudges, no sharing by default                                                                                                                                                                                                                                                                                                                                                      | **Founder/Lawyer**: Play target age (18+ suggested) and a "not for under-13s" line |
| **Cookies / storage (PECR reg. 6)**    | No cookies (tested). IndexedDB and `localStorage` hold what the user asked for (walks, settings): strictly necessary. Reading `installId` for **rate limits** is security, so strictly necessary; for **counters** it is not (PRIV-06). The landing page must stay script-free. Keep Cloudflare Pages _Web Analytics_ off (it injects a beacon)                                                                                                                                                                                                                                                       | PRIV-06                                                                            |
| **International transfers**            | Cloudflare (US, global), Sentry (US unless the EU region is chosen), Google and Meta (US), HeiGIT (EU, adequate), postcodes.io (UK), OpenFreeMap (unknown), the GraphHopper host (Oracle, London: UK, no transfer; 69)                                                                                                                                                                                                                                                                                                                                                                                | PRIV-08                                                                            |
| **EU visitors** (web app)              | EU GDPR may apply (Art. 3(2)). An Art. 27 EU representative is probably exempt (occasional, low risk), and EU ePrivacy is stricter on analytics storage                                                                                                                                                                                                                                                                                                                                                                                                                                               | **Lawyer**                                                                         |
| **Security** (Art. 32)                 | TLS everywhere (Cloudflare; release Android blocks cleartext); secrets only in Worker secrets; HMACs; no backups. The device relies on OS encryption                                                                                                                                                                                                                                                                                                                                                                                                                                                  | T31                                                                                |
| **Records / ICO**                      | No record of processing yet. The ICO's self-assessment (2026-10-29, after decision 67) says the fee is due: tier 1, £52 (see the last section)                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **Founder**: pay the fee; this file can serve as the record                        |

---

## 5. Gaps

Each gap has a fix, the files to change, and a test. The test ids match
`it.skip` and `it.todo` names in `apps/worker/test/privacy.test.ts` and
`apps/web/src/lib/privacy.test.ts`.

### High

**PRIV-01: Sentry must not leak (T24, before release).**

**Superseded by decision 67 (2026-10-29): Sentry is removed from the app, so this finding no longer applies. What follows is history.**

**Status: fixed in the app, `7486d74`.** `lib/telemetry/sentry.ts` and `scrub.ts`
already had `sendDefaultPii: false`, no tracing, no `user`, and a recursive
scrubber for coordinate keys, number pairs, query strings and ids. Gaps closed:

- tile URLs in messages (`tiles.openfreemap.org/...` and any `/z/x/y.pbf`) are
  replaced;
- `console` breadcrumbs are dropped, as are fetch and xhr breadcrumbs for tile
  hosts, `/geocode` and `/park-scores`, both when recorded and again in
  `beforeSend`;
- `bbox`, `bounds`, `from`, `to`, `point(s)`, `centre` and `extent` keys, and any
  four-number array that looks like a box, are redacted;
- replay sample rates 0, and `attachScreenshot` and `attachViewHierarchy` false
  for `@sentry/capacitor`, set explicitly rather than left to defaults.

Not in the app's power (**Founder**, PRIV-08): the Sentry project's "Prevent
storing of IP addresses" and server-side scrubbing switches, and the EU region.
The three PRIV-01 tests are on.

**Decision (2026-10-28, walking review S9): the native Android Sentry SDK is
off.** `@sentry/capacitor` 4.4 never hands `beforeSend` or `beforeBreadcrumb`
to the native SDK, so Java crashes, ANRs, NDK events and native
auto-breadcrumbs would leave without `scrubEvent`. Its
`enableNativeCrashHandling: false` switch doesn't help: the library drops it
from the options it passes to Java. So the app starts `@sentry/capacitor` with
`enableNative: false`: the JS SDK sends every event itself, scrubbed, and
native crashes are not reported. Turn it back on only with a native
`BeforeSendCallback` and `BeforeBreadcrumbCallback` that drop app data and
non-lifecycle breadcrumbs. Test: `lib/telemetry/sentry.test.ts`.

Requirements for `apps/web/src/lib/sentry.ts`:

- `sendDefaultPii: false`, and the Sentry project's "Prevent storing of IP
  addresses" and server-side scrubbing switched on. EU data region.
- No Session Replay, no tracing (spans record URLs), and for
  `@sentry/capacitor` no screenshots and no view hierarchy (`attachScreenshot`
  and `attachViewHierarchy` false): the map shows where the user is.
- `beforeBreadcrumb`: drop `console` breadcrumbs. Strip the query string
  from `fetch`/`xhr`/navigation URLs, or drop them for `/geocode`,
  `/park-scores` and tile hosts.
- `beforeSend`: walk the event recursively. Drop keys matching
  `/^(lat|lng|lon|latitude|longitude|start|from|to|track|coordinates|geometry|bbox|point|points|installId|installHash)$/i`.
  Replace any number pair that looks like a UK lat/lng. Strip query strings
  from `request.url`, and tile URLs (`/\d+/\d+/\d+\.pbf`) from messages
  (MapLibre's errors include them, see `lib/map/tileCache.ts` `httpError`).
- Set no `user` and no tags with ids.

_Tests:_ three `it.todo('PRIV-01: …')` in `apps/web/src/lib/privacy.test.ts`.
Turn each into a test that feeds a crafted event and breadcrumb through the
exported hooks.

**PRIV-02: "Anonymous" reports are pseudonymous for 90 days.**

**Superseded by decision 67 (2026-10-29): `report_guards` and every HMAC of an IP or install are gone (migration 0008). What follows is history.**

**Status: fixed, `422596d` (test on). Needs the founder's approval of D1
migration `0005_report_guards.sql` before it runs anywhere but a local D1.**
The guard lives in `report_guards (day, park_id, install_hmac, ip_hmac)`
(primary key on the install, a unique index on the IP), written in the same
batch as the report, so a duplicate still answers 409 and changes nothing.
`runDailyCleanup` deletes every guard row before today. The migration copies
today's guards across, then drops both HMAC columns from `offlead_reports`.
Retention of the report itself is unchanged (90 days). A report now costs
19 D1 rows (was 17), so the reports write budget is 7,600 rows for the same
400 reports a day (`docs/audits/spend.md`).

`offlead_reports` keeps `install_hmac` and `ip_hmac`. The founder holds
`REPORTS_SECRET`, so given an IP and a day he can find which parks it
reported on: personal data, and location-flavoured. The HMACs are needed
only to stop a second report for the same park on the _same day_.

Fix (`apps/worker/src/retention.ts`, plus a migration): move the two HMACs
into a `report_guards (park_id, install_hmac, ip_hmac, day)` table with the
unique indexes. The daily cron deletes guard rows for past days, and
`offlead_reports` keeps `park_id`, `answer` and `day` only. Blanking in
place doesn't work, because the unique indexes would collide.

The policy now says the guard is kept for the day only and the stored answer
cannot be linked to anyone after that day. `limit_counters` still hold keyed
hashes for up to 2 days, as the policy's rate-limiting section says.

_Test:_ `it('PRIV-02: …')` in `apps/worker/test/privacy.test.ts`, plus the
guard and cron tests in `reports.test.ts` and `retention.test.ts`.

### Medium

**PRIV-03: Postcode and start-centred box in URLs.**

**Superseded by decision 67 (2026-10-29): `/geocode` is removed and the postcode goes from the phone to postcodes.io. The box part stands. What follows is history.**

**Status: fixed.** The box is snapped outwards to 0.01 degrees in
`parkScores.ts` (`bf71212`, test on). The postcode goes in a `POST /geocode
{q}` body (`422596d`, Worker and `startPointApi.ts`, tests on), with the same
validation, limits and Origin check as the GET. `GET /geocode` still answers,
with a `Deprecation: true` header, for app builds from before the switch:
**remove it one release later.** Geocode has no kill switch of its own (it
never had); `GEOCODE_DAILY_BUDGET=0` stops every lookup that misses the cache.

`GET /geocode?q=<postcode>` and `GET /park-scores?bbox=` (5 dp around the
start) put near-home data in request URLs. They show up in `wrangler tail`,
in Workers Logs invocation logs if enabled, in Sentry breadcrumbs and in the
HTTP cache.

Fix:

- Make the geocode a `POST /geocode {q}` (`apps/worker/src/geocode.ts`,
  `index.ts`, `apps/web/src/features/walk/startPointApi.ts`).
- In `apps/web/src/features/loops/parkScores.ts`, snap the box outwards to
  a 0.01° grid before sending. It reveals only the area, and caches better.
- Never enable `invocation_logs`.

_Tests:_ `it.skip` in both files. The guard on `[observability]` passes
today.

**PRIV-04: "Delete all data" isn't all.**

**Status: fixed for what the web layer can reach, `521c145` (test on).**
`deleteAllData` now deletes every Cache Storage cache (including
`offlead-tiles-v1`), and the `offlead.*` and `offlead:*` keys in `localStorage`
and `sessionStorage`. A failing cache delete no longer stops the rest: all
else is cleared, then the error is thrown so the screen says so. The Settings
copy now mentions the offline map. **Native half fixed, `2d8fa6b`:**
`OffleadNative.clearWebData()` calls `WebView.clearCache(true)` on the UI
thread and deletes everything under `files/exports` and the external
`exports` dir (debug builds); `deleteAllData` calls it on native. A failure
is reported after everything else is deleted. Tests: `ClearWebDataTest`
(JVM), `deleteAllData.test.ts`, and a source guard in `privacy.test.ts`. Not
run on a device in this pass.
The UI says _"All your data is
deleted."_, but these stay:

- the tile cache `offlead-tiles-v1`, whose tile x/y trace past walk areas;
- the WebView HTTP cache;
- `files/exports`.

Fix:

- In `apps/web/src/features/settings/deleteAllData.ts`, call
  `caches.delete(TILE_CACHE)`.
- Add an `OffleadNative.clearWebData()` that calls
  `WebView.clearCache(true)` and deletes `files/exports`
  (`OffleadNativePlugin.java`).
- Also remove `offlead.*` keys from `localStorage`.

_Test:_ `it.skip('PRIV-04: …')` in `apps/web/src/lib/privacy.test.ts`.

**PRIV-05: Loops are never purged.**

**Status: fixed, `2fbe331` (test on).** SPEC §11: "Kept if walked or
favourited; others purged after 7 days". `purgeStaleLoops` (`lib/db/loops.ts`)
deletes loops with `createdAt` older than 7 days unless a walk's `loopId`
(finished, or a recording draft) or a favourite points to them. It runs at app
start (after settings load, `main.tsx`) and after `finishWalk`. No schema change.
Every loop shown is stored with its exact
start point (`useLoops.ts:272`), and SPEC §11's 7-day purge doesn't exist.

Fix: add a `purgeStaleLoops(db, now)` in `apps/web/src/lib/db/`. It deletes
loops older than 7 days unless a walk's `loopId` or a favourite points to
them. Run it at app start, after recovery.

_Test:_ `it.todo('PRIV-05: …')`. Write it against the new function.

**PRIV-06: Counters and PECR (T24).**

**Status: fixed, `76161b2` (tests on). Lawyer to confirm the default.**
Settings has "Share anonymous usage counts", an On / Off control, **on by
default**. Default on is the Data (Use and Access) Act 2025 statistics route:
clear information (the policy and the line under the switch) plus a simple way to
object. If the lawyer says consent is needed (or for EU web visitors), the
default becomes off and a first-run choice is added. Off means: nothing is
queued, nothing is sent, `installId` is not read for counting, and the queue is
emptied. The choice is saved in the settings row (an optional `shareUsageCounts`
field, no Dexie schema change) and mirrored to `localStorage`
(`offlead.usageCounts`) so the first event of a launch knows it. "Delete all
data" puts it back to the default.
The event emitter reads `installId` from
device storage for analytics. Under PECR that needs either consent or the
Data (Use and Access) Act 2025 statistical-purposes exemption: clear
information plus a simple way to object. **Lawyer**: which one, and whether
it is in force yet.

Either way, add a Settings switch, "Send anonymous usage counts". When it is
off, `/events` is never called (`apps/web/src/lib/analytics.ts`,
`SettingsScreen.tsx`). EU web visitors may need opt-in.

_Test:_ `it.todo('PRIV-06: …')`.

**PRIV-07: Exact positions sent where a snapped one would do.**

**Status (2026-10-29): resolved by decision 67.** Loops are requested by
~500 m grid square, never a position, and "Find a way home" is worked out on
the phone from the loop on screen, offline, with nothing sent. `/route-home`
is gone, so there is no server request to wait for or to fail. The routers
receive only a square's centre, from the Worker. The rest of this entry is
history: none of the options below applies any more.

**Earlier status (2026-10-28): `/loops` fixed, `38f3ed0` (test on).** `useLoops.ts` rounded the start
to 3 dp before `POST /loops`, with the Worker's own rounding. Route home was
then open (snap `to`, skip ORS, or disclose HeiGIT), and the policy of the
time said that "a way home" sent the exact points.

- `POST /loops`: the client sends the exact start, but the Worker uses it
  only snapped. Snap it to 3 dp in `useLoops.ts` `requestCandidates`.
- `POST /route-home`: the exact `to` (usually home) and `from` go to
  GraphHopper, and to HeiGIT when GraphHopper is absent or down. Options:
  snap `to` to 3 dp in `useWayHome.ts` (the walker knows the last 100 m),
  or skip ORS for route-home. Otherwise disclose HeiGIT in the policy.
  **Founder** to choose.

_Tests:_ `it.skip('PRIV-07: …')` (Worker), `it.todo('PRIV-07: …')` (web).

**PRIV-08: Regions and processor terms (Founder, at T27).**

**Status: open (Founder).**

- Create D1 with `--location weur` (or `--jurisdiction eu`).
- Choose Sentry's EU region.
- Pick a UK or EU region for the GraphHopper host.
- Accept the DPAs (Cloudflare, Sentry, the VPS host).
- Read the openrouteservice and OpenFreeMap terms on logging.
- Record the choices in this file.

_No automated test._

**PRIV-09: Policy surfaces (T27, T28).**

**Status: partly done.** The `/privacy` and `/terms` routes and static pages
exist (T27) and the Settings links work; a test pins this (`38f3ed0`). Linking
from the landing page and first-run screen, the Play listing URL and the Data
safety match are still open, as are the `[FOUNDER: ...]` placeholders.

- Add `/privacy` and `/terms` routes (`apps/web/src/app/routes.tsx`). Today
  the Settings links land on "Not found".
- Link them from the landing page and the first-run screen, and give the
  URL to the Play listing.
- The Data safety form must match §6.

_Test:_ `it.todo('PRIV-09: …')`. The Settings link test already exists.

### Low

**PRIV-10: Bridge logging.**

**Status: fixed, `38f3ed0` (test on).** `loggingBehavior: 'none'` in
`capacitor.config.ts`. It reaches the Android project at the next `cap sync`.
Set `loggingBehavior: 'none'` in
`apps/web/capacitor.config.ts` (switch it on locally when debugging).
Otherwise debug builds print `WalkRecorder` results, which include lat/lng,
to logcat.

_Test:_ `it.skip('PRIV-10: …')`.

**PRIV-11: `events_seen` forever.**

**Superseded by decision 67 (2026-10-29): `events_seen` is dropped (migration 0008); events are plain daily tallies. What follows is history.**

**Status: fixed, `422596d` (test on).** No migration needed. Each event is
now charged 5 D1 rows (the cron's delete included), not 4.
In `runDailyCleanup`
(`apps/worker/src/retention.ts`), delete rows where `day < today`.
`installs_buckets` already holds the count.

_Test:_ `it('PRIV-11: …')`, and `retention.test.ts`.

**PRIV-12: Reversible geocode cache key.**

**Superseded by decision 67 (2026-10-29): there is no geocode cache. What follows is history.**

**Status: fixed, `422596d` (test on).** The key is
`geocode/v3?h=HMAC(LIMITS_SECRET, postcode)`. Without the secret the Worker
caches nothing (and logs `missing_limits_secret`). Old `v2` entries are
unreachable and expire within 30 days; the Cache API can't list or purge them.
In
`apps/worker/src/geocode.ts` `geocodeCacheKey`, use
`hmacHex(LIMITS_SECRET, …)` (or a new secret) instead of a plain
`sha256Hex`.

_Test:_ `it('PRIV-12: …')`, and `geocode.test.ts`.

**PRIV-13: Rive WASM from a CDN (T25).**

**Status: open.** Rive is not in the app yet (no dependency), so the todo stays.
Serve `rive.wasm` from the app with
`RuntimeLoader.setWasmUrl` and check the Network tab. The source host check
can't see a library's default URL.

_Test:_ `it.todo('PRIV-13: …')`.

**PRIV-14: Share-card residue (Founder, decision 46).**

**Status: open (Founder).**
The trimmed route
keeps its true shape and is drawn north-up, and the card shows the date and
time of day. A determined viewer could match the shape to a map. Options:
round the time to "morning" or "evening", or a "hide time" switch. Leave the
shape: it is the product.

_No test (`renderCard.test.ts` covers the trim)._

---

## 6. What the privacy policy (T27) and Play's forms must say

**Superseded (2026-10-29).** This list and the Play table below describe the
design before decision 67. The policy now follows §0 and
[`dpia.md`](dpia.md), and its tests (`apps/web/src/legal/legal.test.tsx`)
pin the 67 facts; the Play Data safety answers are in
`docs/play-release.md` §6. Kept as history.

**Facts the `/privacy` page had to state (before 67):**

1. **Who:** the controller's name and a contact email. **Founder/Lawyer**: a
   service address rather than a home address.
2. **No account.** Walks, tracks, loops, favourites, places, parks seen and settings
   are **stored only on your device** (browser storage, or app-private
   storage on Android). They are never uploaded, synced or backed up, on
   Android or anywhere else.
3. **Location:**
   - The app uses your location only after you tap to use it, and records
     while a walk is running. On Android a notification shows during
     recording.
   - The app never asks for "all the time" access.
4. **Sent to our server (Cloudflare) to find loops:** your start point. It is
   not logged or stored. It is rounded to about 100 m for a 24-hour cache
   of the loops.
   - "Find a way home" sends your current position and start point. Neither
     is stored.
   - A postcode you type is sent in the request body (not the address) and
     looked up via postcodes.io. It is not logged, and a keyed hash of it
     is used to cache the answer for 30 days.
5. **Routing providers:** our own GraphHopper server, and openrouteservice
   (HeiGIT, Germany) as a fallback. They receive the positions above, never
   your IP address or an id.
6. **Map tiles** come from **OpenFreeMap**, directly from your device. They
   see your IP address and the map area you view.
7. **Off-lead answers** (optional):
   - Stored with the park, the answer and the day.
   - To stop repeat answers, the server keeps a keyed hash of your install
     and IP address, apart from the answer, for that day only (deleted the
     following night, and gone from our database backups 7 days later).
     After that the answer cannot be linked to anyone.
   - Answers are deleted after **90 days** (and from backups 7 days later).
     Per-park totals are kept.
8. **Usage counts:**
   - Daily totals of a fixed list of events, with no coordinates and no
     device id.
   - A weekly-changing hash of a random install id is used to count
     distinct installs and to rate-limit. It is not stored.
   - How to switch counts off (PRIV-06).
9. **Rate limiting:** your IP address and the weekly hash are used for
   minutes or hours to stop abuse. Only keyed hashes are kept, and they are
   deleted within 2 days (and from backups 7 days later).
10. **Crash reports (Sentry, EU region):**
    - Error details and device model and OS.
    - Coordinates, IP addresses, screenshots and ids are removed before
      sending (PRIV-01).
11. **Sharing** happens only when you choose it. Cards never show a map,
    coordinates or your start or finish (the first and last 200 m are cut).
    Sharing hands the image to whichever app you pick in your phone's share sheet.
12. **No cookies, no ads, no trackers, no selling, no profiling.**
13. **Your rights:**
    - "Delete all data" in Settings removes everything on the device and
      gives the app a new random id.
    - We can't link server data to you without details only your device
      has (Art. 11). Contact us anyway.
    - You can complain to the ICO.
14. **Processors and transfers:** Cloudflare (US, global network), Sentry,
    HeiGIT (EU), postcodes.io (UK), OpenFreeMap, Google Play, and the
    GraphHopper host and its region. Name the safeguards (UK IDTA / Addendum,
    UK–US data bridge).
15. **Children:** not directed at under-13s (or the age the founder picks).
16. The date, and how changes are announced.

**Play Data safety (draft for the founder; collected = sent off the device):**

| Data type                                         | Collected?                                                                   | Shared? | Notes                                                              |
| ------------------------------------------------- | ---------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------ |
| Location: precise                                 | Yes                                                                          | No      | App functionality. Processed ephemerally (start point, route home) |
| Location: approximate                             | Yes                                                                          | No      | Rounded start in a 24 h cache; postcode lookup                     |
| App activity: app interactions                    | Yes                                                                          | No      | Counters (analytics). Optional once PRIV-06 lands                  |
| App activity: other user-generated content        | Yes                                                                          | No      | Off-lead answers. Optional                                         |
| App info and performance: crash logs, diagnostics | Yes (T24)                                                                    | No      | Sentry                                                             |
| Device or other IDs                               | Yes                                                                          | No      | Weekly install hash (fraud prevention, analytics)                  |
| Encrypted in transit                              | Yes                                                                          |         |                                                                    |
| Deletion                                          | In-app "Delete all data". No account, so no web deletion request is required |         | **Founder** to confirm Play's current wording                      |

Also needed:

- the **foreground service (location) declaration**, with a video of
  Start → screen off → notification → Stop;
- the **precise location** declaration (core function: recording the walk);
- the **Health apps** declaration (steps and walks).

The in-app wording (first-run, location rationale, the Settings delete
dialog) must use the same words as the policy. Check them all together in
T27.

---

## 7. Guard tests added in this pass

**`apps/worker/test/privacy.test.ts`** runs in workerd with a real D1.

Passing today:

- Every route, the error path and the cron log no coordinate, postcode,
  install hash, IP or secret.
- No written D1 table holds one.
- The router calls carry no hash or IP.
- Loops are routed from the snapped start.
- Report retention is 90 days.

Passing since `422596d`: PRIV-02, 03 (postcode), 11, 12. Skipped: PRIV-07
only (a founder choice).

**`apps/web/src/lib/privacy.test.ts`** runs in Node and jsdom.

Passing today:

- Workers Logs invocation logs stay off if observability is added.
- GraphHopper keeps no access or route log.
- No Android backups or device transfer.
- No background location permission.
- `ACCESS_NETWORK_STATE` is the only network permission added beyond `INTERNET`: install-time, no prompt, reads connectivity only (never SSID, IP or MAC). Play's data-safety form is unaffected: nothing read is collected or sent.
- The FileProvider shares only the cache dir.
- `index.html` loads nothing from another host.
- No `document.cookie`.
- The app calls only the Worker and OpenFreeMap.

Skipped or todo: PRIV-13 only. PRIV-01, 03 (box), 04, 05, 06, 07 (`/loops`), 09
and 10 are on after the app-side fixes (T30 follow-up). More tests sit beside
the code: `lib/telemetry/scrub.test.ts`, `lib/telemetry/optout.test.ts`,
`lib/db/loops.test.ts`.

Each skipped test was run unskipped and failed for the stated reason before its fix.

---

## 8. Needs the founder or a lawyer

**Update (2026-10-29, decision 67).** Done or no longer needed: the lawful
bases (decision 60, narrowed in `dpia.md` §5), the DPIA (`dpia.md`), the
PECR route for counters (Sch. A1 para. 5, in force 5 February 2026), the
age line (13+ UK, decision 63), the transfer wording (64), the controller
name and contact (51), every Sentry item (Sentry removed), the route-home
option (PRIV-07), the reports wording (no guards any more), `GET /geocode`
(removed), the counters' retention (13 months, 52), and the `[OWNER: …]`
gaps except the effective date and the GraphHopper host (both closed at the
release, below). **Still the owner's:** the share-card time (PRIV-14) and, only if Play is
ever wanted, the Play forms (`play-release.md`
§6 and §10); the DPIA's recommended changes (`dpia.md` §7). The list below
is the 2026-10-28 state, kept as history.

**Update (2026-10-29, release).** The last two `[OWNER: …]` gaps are closed,
so the policy and terms no longer show "Draft for review": the effective
date is 29 October 2026, and the GraphHopper line said it was not in use, that
every route came from openrouteservice, and that the policy would be updated
before routing moved. **Done the same day (decision 69):** the policy names
Oracle Cloud Infrastructure and the London (UK) location, says what the
server receives (the square's centre and the rounded walk length) and that it
keeps no logs, and calls openrouteservice the fallback. The test in
`legal.test.tsx` was changed with it. Play's Data safety answers
(`docs/play-release.md` §6) need no change: no new data type is collected.

- **Lawyer:**
  - lawful bases and a short legitimate interests assessment (§2.4);
  - whether to do a DPIA (advisable for geolocation);
  - the PECR route for counters, and whether the DUAA 2025 exemption is in
    force (PRIV-06). The switch ships **on by default**: confirm that, or
    flip the default and add a first-run choice;
  - EU visitors and the Art. 27 representative;
  - the Children's code and the age line;
  - the roles of HeiGIT and OpenFreeMap;
  - the transfer safeguards wording;
  - whether reports count as anonymous once their day's guard is deleted,
    and the wording for the day itself (PRIV-02), given that D1 Time
    Travel keeps the deleted guards restorable for 7 days (S3).
- **Founder:**
  - pay the ICO fee;
  - the controller name and contact address for the policy;
  - D1, Sentry and GraphHopper regions and DPAs (PRIV-08);
  - Sentry project settings: "Prevent storing of IP addresses", server-side
    scrubbing, EU region (PRIV-01, PRIV-08);
  - approve D1 migrations `0005_report_guards.sql` (PRIV-02) and
    `0006_park_scores_position.sql` (spend) before they are applied to the
    real D1 (both applied 2026-10-28), and `0007_drop_parks_position.sql`
    (review S5, S6);
  - the `/privacy` page (`apps/web/src/legal/content.ts`) now carries the
    Time Travel wording of §6 items 7 and 9 (review S3, done on
    `fix/worker-review-leftovers`): a "Backups of our database" section, the
    per-address counters and their life, the request number, and Sentry's
    native crash reporting being off. `legal.test.tsx` reads the Worker's
    constants so the days can't drift. One new `[OWNER: …]`: the page promised
    "13 months" for the daily counters, but nothing deletes them;
  - check "Delete all data" on the A15 clears the WebView cache and exports
    (PRIV-04, built and unit-tested only);
  - remove `GET /geocode` one release after the POST switch ships;
  - read OpenFreeMap's and ORS's logging terms;
  - the route-home option (PRIV-07);
  - share-card time (PRIV-14);
  - the Play target age and Data safety answers (§6);
  - keep Cloudflare Pages Web Analytics off.

## Sentry, verified live (2026-10-28): removed by decision 67

**Removed (2026-10-29).** Decision 67 took Sentry out of the app entirely:
the web SDK, the Android native SDK and its Gradle plugin, and the DSN in
builds. Nothing in the app sends crash reports, and the policy and the Play
form say so. What is left is on Sentry's side: **delete the
`properapps/offlead` project** (which removes OFFLEAD-2's stored city and
the other test events), then the DPA below no longer matters. The rest of
this section is history.

Three test errors from `https://offlead.pages.dev` to `properapps/offlead`
(EU):

- With no user block, Sentry's servers inferred the IP and a city (OFFLEAD-1).
- With "Prevent Storing of IP Addresses" on, the IP went but the city
  stayed (OFFLEAD-2): the city is looked up before the IP is deleted.
- With the app sending a placeholder IP (`0.0.0.0`) and the setting on,
  nothing about the person or place was stored (OFFLEAD-3). Coordinates in
  messages were redacted in every test.

Keep both: the placeholder in `scrub.ts` and the project setting.
OFFLEAD-1 was deleted by the owner; OFFLEAD-2 still holds a city and should
be deleted from the Sentry dashboard.

Sentry's Data Processing Addendum was accepted by the owner on 2026-10-28.
Cloudflare's DPA is part of its self-serve terms.

---

## ICO data protection fee self-assessment (2026-10-29)

**Release 1 position (owner's decision 68, 2026-10-29): no fee, because the
operator uses no personal information.** The first walk-through (below)
found three things that made question 5 "Yes". The owner removed two and
takes the view that the third doesn't count:

| Trigger                              | Now                                                                                                                                                                                                                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Testers' email addresses             | **Removed.** No closed test. (Google Play needs one before a new personal account can publish, so release 1 is not on Play.)                                                                                                                                                                              |
| The contact mailbox                  | **Removed.** No contact address in the policy, terms, app or listing. Nothing the operator holds is linked to anyone, so there is nothing to ask about.                                                                                                                                                   |
| Visitors' IP addresses at Cloudflare | **Owner's view: not the operator's use of personal information.** Cloudflare sees them only to deliver traffic, as every host does. Checked 2026-10-29: no Web Analytics, no Logpush, Worker logs and tail off, and the Worker's code never reads an IP. The operator never receives, stores or uses one. |

With those, question 5 is answered "No", and the tool's result on that
branch is "You don't need to pay a fee". **Residual risk, stated plainly:**
Cloudflare's customer terms call the customer the controller of personal
data in customer logs, and some read any website as processing visitors'
IPs. This position relies on the operator keeping no logs and never using
IPs. **Re-run this** before adding a contact address, testers, accounts,
analytics, logs, or any income.

**Re-checked for GraphHopper on Oracle (decision 69, 2026-10-29): position
unchanged.** The routing server holds no personal data and keeps no logs: it
receives only a square's centre and a rounded walk length from the Worker, and
the only address it sees is Cloudflare's. Oracle is a host in the UK, like
Cloudflare for the website: it adds no use of personal information by the
operator. The one person with access is the owner, over key-only SSH, so
there is no staff, tester or contact data. Turning on any
request logging on that server would change this answer: re-run the
self-assessment first.

**Testers, the owner's view (2026-10-30):** Play's closed test can run on a
Google Group that testers join themselves. Google then holds the member list
under its own terms, and if the owner never views, exports or uses it, there
is a reasonable argument that Google, not the owner, is the controller of
that list. That would take testers out of question 5. This is a judgement
call, not settled either way; it is recorded as the owner's position.

**What actually blocks Play is Google's own rule, not the ICO:** every Play
store listing must show a developer contact email, and the owner has decided
on no contact address (decision 68). So Android on Play stays parked until
that changes; the web release needs no contact address.

The first walk-through follows, unchanged, as the record of why.

**How it was done.** The ICO's online
[data protection fee self-assessment](https://ico.org.uk/for-organisations/data-protection-fee/data-protection-fee-self-assessment/)
was walked through on 2026-10-29 for Offlead as designed under decision 67
(the questions below are the ICO's wording on that date; the tool says it
was recently changed). The law is the Data Protection (Charges and
Information) Regulations 2018: every controller pays unless exempt, and
"organisations (including sole traders) that use personal information need
to pay" (ICO). Fee amounts: tier 1 £52, tier 2 £78, tier 3 £3,763, with £5
off by direct debit, since 17 February 2025
([government response](https://www.gov.uk/government/consultations/data-protection-fee-regime-proposed-changes/outcome/data-protection-fee-regime-government-response)),
and the tool's result page shows £52 for this path.

| #   | ICO question                                                           | Answer                              | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ---------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | What are you trying to find out?                                       | If I need to pay, and how much      |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2   | Is your organisation a public authority?                               | No                                  | A sole trader                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 3   | Are you currently trading, carrying out activity or receiving income?  | Currently trading (from release)    | The ICO: "you are considered to be trading if you're using personal information for commercial reasons, even if you're an individual". Offlead is offered to the public under a trading name to gauge commercial interest, and the closed test is the start of that activity. Before then, "Not started trading" is honest and its result is "You don't need to pay a fee yet ... retake this self assessment" once trading starts                                                                                                                                                                                                                                                                               |
| 4   | Are you a not-for-profit organisation that qualifies for an exemption? | No                                  | The exemption is for bodies that process data only to run their membership or support. Offlead is a sole trader's app for the public                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 5   | Are you using personal information?                                    | **Yes**                             | The crux, and why 67 cannot avoid the fee. (a) **IP addresses:** every request to the website and Worker is delivered by Cloudflare, which processes the visitor's IP **as our processor**: its customer DPA (v6.4, 3 April 2026) makes the customer the controller and lists "Personal Data processed in Customer Logs, such as IP addresses". IPs are "online identifiers" (UK GDPR Art. 4(1), Recital 30). (b) **The contact mailbox** (decision 51): emails from users and testers. (c) **The closed test:** 12+ testers' Gmail addresses in the Play tester list or Google Group, and their feedback. The ICO's own test: "Processing means doing anything with personal information, even just keeping it" |
| 6   | Are you using personal information electronically?                     | Yes                                 | Cloud hosting, email                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 7   | Do you make any decisions about how personal information is used?      | Yes                                 | The owner decides what the app and server do, so is the controller; Cloudflare only follows instructions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 8   | Do you use information for legal or financial services?                | No                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 9   | Do you use information for health, education or childcare services?    | No                                  | Recording a dog walk is not a health service, and walks never leave the phone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 10  | Do you use information for property or land services?                  | No                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 11  | Do you process information for any of the listed reasons?              | No                                  | The list: membership records, advertising for others, consultancy, credit references, dating, journalism, loyalty cards, property management, recruitment for others, social networking, "software development eg web hosting, web design or IT support", selling or sharing personal information. Building our own app is not providing software or IT services to others, and there is no user-to-user content. (Answering Yes leads to the staff question and the same tier 1 result)                                                                                                                                                                                                                         |
| 12  | Are you exempt from paying the data protection fee?                    | **No**                              | Exempt only if personal information is used **only** for staff administration; advertising, marketing and PR for yourself; accounts and records; not-for-profit purposes; personal, family or household affairs; a public register; judicial functions. Running a public app and answering its users is none of these. "Personal or household affairs" does not cover making a service available to the public under a trading name                                                                                                                                                                                                                                                                              |
| 13  | How many members of staff do you have?                                 | No employees or sole trader         |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 14  | Is your organisation a small occupational pension scheme?              | No                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 15  | Is your organisation a charity?                                        | No                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 16  | Do you have an existing registration?                                  | No                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|     | **Result**                                                             | **"You need to pay £52"**, tier one | Payable by direct debit (£5 off), card, cheque or BACS through the ICO's online registration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

**What would change the outcome, honestly:**

- **Question 5 to "No"** would need no personal information at all: no
  host that handles visitors' IP addresses for us, no contact address and
  no testers. No public web service can meet that; even a static page
  host processes IPs on its customer's behalf, and the privacy policy must
  give a contact (UK GDPR Art. 13(1)(a)). So the fee is not avoidable by
  design. (On that branch, with no CCTV and no ICO letter, the tool says
  "You don't need to pay a fee".)
- **Question 3, "Not started trading"**, defers it: honest until the closed
  test or public release, not after.
- **Arguing the household exemption** for a personal project is weak: the
  app is offered to the public, under a trading name, to test interest.
- **Stopping** the app: the "Dormant or ceased trading" branch then asks
  whether personal information is still stored electronically (the
  mailbox would count).

**What decision 67 still achieves:** the operator's own code and database
hold no personal data, so the fee stays at the lowest tier, a breach of our
D1 would expose nothing about anyone, and Play's and the policy's answers
are simple. It just does not take Offlead outside the fee regime.

**If it is not paid:** the ICO can serve a penalty notice for not paying a
fee that is due (the self-assessment links to "Pay a penalty"). After
paying, Offlead appears on the ICO's public register of fee payers under the
owner's name and the trading name; the register shows the name and
address given at registration, so use a service address if one exists.

**Re-run it** each year at renewal, and whenever the design changes (accounts
in release 2 would not change the tier for a sole trader).

Sources (read 2026-10-29): [ICO data protection fee](https://ico.org.uk/for-organisations/data-protection-fee/),
[ICO self-assessment](https://ico.org.uk/for-organisations/data-protection-fee/data-protection-fee-self-assessment/),
[fee changes 2025, government response](https://www.gov.uk/government/consultations/data-protection-fee-regime-proposed-changes/outcome/data-protection-fee-regime-government-response),
[Cloudflare customer DPA](https://www.cloudflare.com/cloudflare-customer-dpa/),
[PECR Schedule A1](https://www.legislation.gov.uk/uksi/2003/2426/schedule/A1).
