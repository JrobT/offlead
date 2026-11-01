# Data protection impact assessment: Offlead release 1

**Decision 61**, assessed against **decision 67** (no personal data on the
server). Written 2026-10-29 from the contract in `packages/core/src/api.ts`,
`packages/core/src/grid.ts`, the web app's map and data code, and the facts
of decision 67 as built. The privacy policy that follows from it is
`apps/web/src/legal/content.ts`; the inventory and history are in
[`privacy.md`](privacy.md).

**Not legal advice.** It follows the ICO's DPIA template headings, kept
short. Controller: Jack Trute, trading as PropaApps (sole trader, UK).
Contact address: `propaapps@gmail.com` (decision 73, which replaced 68's "no
contact address"; §7.3).

**Re-run 2026-10-29 for GraphHopper on Oracle Cloud (decision 69):** see §9.
The result is unchanged: nothing new reaches the operator, and no new risk
falls on walkers.

**Re-run 2026-10-30 for postcode lookup on the phone (§7.1 done):** see §10.
A typed postcode no longer leaves the phone; R3 is closed.

**Re-run 2026-11-01 for the Offlead Unlock (Google Play Billing) and shared loop
links through `https://offlead.uk/` App Links (§7.5):** see §12. No new personal
data reaches the operator; the policy gains a paragraph on sent loops.

---

## 1. Screening: is a full DPIA required?

UK GDPR Art. 35 requires one where processing is "likely to result in a high
risk". The ICO's list of processing likely to be high risk includes
"tracking an individual's geolocation or behaviour", and innovative
technology combined with location.

| ICO screening question                           | Offlead (decision 67)                                                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tracks geolocation or behaviour?                 | **On the phone only.** Walk tracks are recorded and kept on the device; the operator never receives them. What leaves the phone is a ~500 m square, with no identifier |
| Large-scale processing of special category data? | No. No health data leaves the phone; no special category data at all on the server                                                                                     |
| Profiling, automated decisions with effects?     | No. Loop ranking only, on non-personal data                                                                                                                            |
| Matching or combining datasets?                  | No. Nothing is keyed to a person, so nothing can be joined                                                                                                             |
| Children or vulnerable people?                   | Open to UK users aged 13 and over (decision 63), so some users may be 13 to 17                                                                                         |
| Invisible processing?                            | No. The policy names every recipient, and the counters have a notice and an opt-out                                                                                    |
| Data that could cause harm if leaked?            | A walk track reveals a home. It stays on the phone, so a leak needs the phone itself                                                                                   |

**Screening result:** after decision 67 the operator's own processing is not
likely to be high risk, so Art. 35 does not strictly require a DPIA. This
short assessment is kept anyway (decision 61) because the app is built on
location, has teenage users, and its privacy rests on design choices that a
later change could quietly undo.

---

## 2. What happens to data

| Data                                                                                       | Goes from → to                                                                                                                                       | Identifies anyone? (in whose hands)                                                                                                                                                                                              | Kept                                                                                       |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Walks, tracks, loops, favourites, places, settings, GPX files                              | Stay on the phone (Dexie / IndexedDB, app storage)                                                                                                   | Yes, strongly (a track shows a home). Operator: never receives it                                                                                                                                                                | Until the user deletes it or uses "Delete all data". No cloud backup (`allowBackup=false`) |
| Grid square (x, y), walk length bucket (`targetBucket`), seeds, a per-search random number | Phone → Worker (Cloudflare) → square centre and rounded length to our GraphHopper server (Oracle Cloud, London) or, if it is down, openrouteservice  | Operator: no. Cloudflare: sees it in the same request as the IP address (§4.2)                                                                                                                                                   | Loops cached per square and bucket (the cache key, up to 24 h); nothing per request        |
| Park-scores box: the square's centre ± the bucket, snapped outwards to 0.01° (~1 km)       | Phone → Worker                                                                                                                                       | Operator: no (built from the square and bucket only, the same URL for everyone in the square; no identifier). Cloudflare: with the IP                                                                                            | Not stored                                                                                 |
| Off-lead answer: park id, yes / no / unsure                                                | Phone → Worker → D1                                                                                                                                  | Operator: no (park, answer, day only; no id, no IP). Cloudflare: with the IP, for the request                                                                                                                                    | Answer 90 days, totals per park kept; D1 backups 7 more days                               |
| Usage events: name + small band                                                            | Phone → Worker → D1 daily tallies                                                                                                                    | No: added to per-day totals with no identifier                                                                                                                                                                                   | 13 months, then deleted by the daily cron (decision 52); D1 backups 7 more days            |
| Postcode (only if the user types one)                                                      | Stays on the phone. The Android app reads its area's file (`/pc/<release>/SW.json`) from the copy built into the app (the hosted web app is retired) | No one receives the postcode or its area (§10)                                                                                                                                                                                   | Not stored                                                                                 |
| Offlead Unlock purchase (£4.99, one time)                                                  | Phone → Google Play Billing. Nothing is sent to us; the phone keeps only an "unlocked" flag                                                          | Google: yes (the user's Google account, its purchase history, payment). Operator: no. Google controls the purchase history. Re-run 2026-11-01: §12                                                                               | Google's terms                                                                             |
| Shared loop links (`https://offlead.uk/#/loop=…`, Android App Links)                       | Phone → the app the user picks in the share sheet. The loop line is in the fragment, which browsers never send to a server                           | The user's choice. The line can show where a loop starts. Cloudflare Pages sees a request for `/` with the IP when a link opens in a browser. Re-run 2026-11-01: §12                                                             | Wherever the user sends it                                                                 |
| Map tiles and fonts (z/x/y around the view)                                                | Phone → tiles.openfreemap.org directly                                                                                                               | OpenFreeMap sees IP + map area. Its policy: access logs without IPs by default, all logs deleted after 7 days                                                                                                                    | Its own practice                                                                           |
| Dog data PMTiles ranges (when `DATA_SERVING` is on)                                        | Phone → Worker → R2 via cache                                                                                                                        | Operator: no (the code logs the file name only; for loop scoring the ranges come from the square, the bucket and the Worker's loops, never the position; the map's dog-spot layer follows the map view). Cloudflare: with the IP | Not stored per request                                                                     |
| IP address                                                                                 | Every request, at Cloudflare                                                                                                                         | Personal data (§4.2). Our Worker code never reads it; no request logs are switched on                                                                                                                                            | Cloudflare's own terms                                                                     |
| Share card image, GPX export                                                               | Phone → the app the user picks in the share sheet                                                                                                    | The user's choice. The card trims 200 m at each end; a GPX file is the full track                                                                                                                                                | Wherever the user sends it                                                                 |
| (Removed by 68.) Emails to the contact address                                             | User → Gmail                                                                                                                                         | Yes (name, address, message)                                                                                                                                                                                                     | Until answered and no longer needed                                                        |
| (Removed by 68.) Closed-test testers (Play)                                                | Testers' Google accounts → Play Console, Google Group, feedback form                                                                                 | Yes (email addresses, feedback)                                                                                                                                                                                                  | Until the test ends and feedback is acted on                                               |

There is no crash reporting (Sentry is removed, decision 67 supersedes 53),
no install id (the web app clears the old one on first load), no account and
no per-address rate limiting. Abuse limits are global daily caps and kill
switches.

---

## 3. What the operator can and cannot see

**Can see:** daily tallies of a fixed list of events; off-lead totals per
park and individual answers (park, answer, day) for 90 days; which grid
squares have loops in the cache (the Cache API cannot be listed, so in
practice not even this); emails people send; the Play Console's aggregate
statistics, reviews and tester list.

**Cannot see:** any position finer than a ~500 m square; any track, walk,
home or postcode; any IP address (the code never reads `cf-connecting-ip`,
and Workers request logs are off); anything that links two requests, two
days or two features to one phone.

**Could see if someone changed the code or settings:** `wrangler tail`
streams live request events, including headers, to whoever runs it on the
account. Nobody runs it in normal operation, and it keeps nothing; but it
is the one place the operator could see an IP next to a square. Turning on
Workers Logs (`[observability]`) would make that persistent; the web
`privacy.test.ts` guard already fails if invocation logs are switched on.

---

## 4. Is any of it personal data?

### 4.1 The square on its own

A 500 m square in a town holds hundreds to thousands of homes. With no
identifier, no time of day stored and no history, it does not relate to an
identifiable person in the operator's hands (UK GDPR Recital 26: the means
"reasonably likely to be used"). In a sparse rural square there may be a
single farm. Even there, all the operator holds is that loops for that
square were asked for at some point in the last day; that says little about
anyone and is not kept beyond the cache.

### 4.2 The square plus the IP address at Cloudflare

Every request carries the phone's IP address, and Cloudflare sees it to
deliver the request. IP addresses are "online identifiers" (UK GDPR Art.
4(1), Recital 30) and the ICO treats them as personal data where they can
be linked to a person. Cloudflare's customer DPA (version 6.4, effective
3 April 2026) makes the **customer the controller and Cloudflare the
processor**, and lists "Personal Data processed in Customer Logs, such as IP
addresses" as data it processes for the customer.

So, honestly: **the operator is still the controller of IP addresses
processed by Cloudflare on its behalf, for the moment each request is
delivered** (and for whatever Cloudflare keeps under its terms). Within that
request, the IP sits next to a square or a park id. Decision 67 means the
operator's own code and database never receive the IP and keep nothing that
could be linked to one; it cannot remove Cloudflare's view, which every
online service has with its host.

### 4.3 Off-lead answers and counters

Answers hold a park, an answer and a day; counters are per-day totals. Once
written, neither relates to an identifiable person: anonymous data,
outside the UK GDPR. One edge: a park with a single answer on a day tells the
operator that _someone_ was there that day, not who.

### 4.4 Postcode lookups and map tiles

Map tiles go straight from the phone to OpenFreeMap. The operator never
receives them, but it decided that the app sends them, so it should treat
itself as responsible for that choice and disclose it (the policy does).

Postcodes no longer leave the phone (since 2026-10-30, §10). Until then a
typed postcode, usually a home postcode, went with the phone's IP to
postcodes.io, which publishes no privacy policy of its own; that was the
largest third-party exposure (R3, now closed).

### 4.5 On the phone

The phone holds the most sensitive data (tracks that show a home). The
operator never receives it, which is the main privacy control. Its
protection then rests on the phone: the OS's encryption and lock screen,
no cloud backup, "Delete all data", and the user's own sharing choices.

---

## 5. Lawful basis, necessity and proportionality

- **Lawful bases** (decision 60, narrowed by 67): providing the service
  the user asks for (Art. 6(1)(b)) for loops, scores and maps; legitimate
  interests (Art. 6(1)(f)) for keeping the service running and safe, the
  usage tallies and off-lead answers. The balancing is easy: nothing
  identifies the user, and the counters can be switched off.
- **PECR:** the counters' queue on the phone uses the statistics exception
  in PECR Schedule A1 para. 5 (inserted by the Data (Use and Access) Act
  2025, in force 5 February 2026): improvement of the service only, not
  shared, clear information and a free, simple way to object (decision 62).
- **Minimisation:** a square instead of a position; a park and an answer
  instead of a report with an id; tallies instead of events; the way home
  and postcode lookup moved off the server. No identifiers anywhere.
- **Retention:** answers 90 days, tallies 13 months, then the daily cron;
  D1's 7-day backups (cannot be turned off) are disclosed.
- **Transfers** (decision 64): Cloudflare under its DPA (UK addendum to the
  EU SCCs; UK extension to the Data Privacy Framework); HeiGIT and
  OpenFreeMap are in the EEA (UK adequacy regulations); Oracle's server is in
  London, so what it receives does not leave the UK (§9).
- **Rights:** most are self-service on the phone; server data is not linked
  to anyone (Art. 11 applies), and the policy says so.
- **Children** (13 to 17): location is used only after a tap, recording
  shows a notification, there is no profiling, no sharing by default and no
  contact between users, which fits the Children's code geolocation and
  default-settings standards. Counters are on by default, but hold no
  personal data.

---

## 6. Risks

Likelihood and severity use the ICO template's scales (remote / possible /
probable; minimal / significant / severe).

| #   | Risk                                                                                           | Likelihood | Severity    | Overall | Mitigation in the design                                                                                           | Residual |
| --- | ---------------------------------------------------------------------------------------------- | ---------- | ----------- | ------- | ------------------------------------------------------------------------------------------------------------------ | -------- |
| R1  | Someone with access to Cloudflare's traffic links an IP to the squares and parks it asks about | Remote     | Significant | Low     | Square only; no identifier; Worker never reads IPs; request logs off; Cloudflare bound by its DPA                  | Low      |
| R2  | A sparse rural square effectively points at one household                                      | Possible   | Minimal     | Low     | Nothing stored per request; cache holds loops, not requests; no time of day                                        | Low      |
| R3  | (Closed 2026-10-30, §10.) A home postcode and IP were logged by postcodes.io                   | —          | —           | —       | The postcode is looked up on the phone, in files built into the app                                                | None     |
| R4  | OpenFreeMap sees an IP with tile areas over time, tracing where someone walks                  | Possible   | Minimal     | Low     | Its policy: no IPs in access logs by default, logs deleted after 7 days; offline tile cache cuts repeats           | Low      |
| R5  | A lost or seized phone exposes walk history and so a home                                      | Possible   | Significant | Medium  | OS encryption and lock; no cloud backup; "Delete all data". Outside the operator's control                         | Medium   |
| R6  | A shared GPX file reveals a home (the full track, unlike the share card)                       | Possible   | Significant | Medium  | User-initiated only; share cards trim 200 m at each end                                                            | Medium   |
| R7  | A later change re-adds an identifier, an IP use or logging                                     | Possible   | Significant | Medium  | Contract has no identifier fields; Worker and web privacy guard tests; this DPIA and the policy say what must hold | Low      |
| R8  | With very few users, daily tallies describe one person's habits                                | Possible   | Minimal     | Low     | Bands, not values; no identifier; opt-out                                                                          | Low      |
| R9  | Teen users (13 to 17) share or walk in ways that expose them                                   | Remote     | Significant | Low     | No social features, no public profiles, no location sharing; share cards trimmed                                   | Low      |

**Overall residual risk: low**, with two medium items (R5, R6) that are
either the user's choice or outside the operator's control, and are
disclosed (R3 was closed on 2026-10-30, §10). No high residual risk, so no prior consultation with the ICO is
needed (Art. 36).

---

## 7. Recommended changes

Not made here (no code was changed). In order of value:

1. **Done 2026-10-30 (§10): postcode lookup from our own data.** The
   recommendation was a file per outward code (`SW4`). What was built is
   coarser still: one file per postcode area (`SW`), from OS Code-Point
   Open, now built into the Android app (the hosted web app is retired), so
   nobody sees anything.
2. **A line on GPX export** (R6): "This file has your whole route, including
   where you started and finished." The share card already trims; the GPX
   file cannot.
3. **The contact address is `propaapps@gmail.com`** (decision 73): a mailbox for
   the app, not a personal one. Google Play requires it on the listing and as the
   privacy policy's point of contact.
4. **Keep `wrangler tail` for incidents only**, and never enable Workers
   Logs or Logpush. Note in the runbook that a tail session shows IP
   addresses.
5. **Re-run this DPIA** when anything new leaves the phone (accounts,
   sync, public walk links in release 2), when the GraphHopper host changes
   (re-run for Oracle Cloud on 2026-10-29: §9; again if it moves to another
   host), or when dog data (`DATA_SERVING`) is switched on. Done 2026-11-01
   for the Offlead Unlock (Google Play Billing) and for shared loop links
   through `https://offlead.uk/` App Links: §12.

---

## 8. Sign-off

| Item                   | Decision                                                         |
| ---------------------- | ---------------------------------------------------------------- |
| Measures approved by   | Owner (decision 67, 2026-10-29)                                  |
| Residual risk          | Low; R5 and R6 medium, disclosed (R3 closed, §10)                |
| Review                 | At each change in §7.5, and at least once a year                 |
| GraphHopper on Oracle  | Re-run 2026-10-29 (§9): no new risk; owner, decision 69          |
| Postcodes on the phone | Re-run 2026-10-30 (§10): R3 closed                               |
| Unlock and loop links  | Re-run 2026-11-01 (§12): no new risk; one policy paragraph added |

---

## 9. Re-run: GraphHopper on Oracle Cloud (2026-10-29, decision 69)

§7.6 asked for this review when a GraphHopper host was chosen. The host is
Oracle Cloud Infrastructure, Always Free tier, region UK London
(`uk-london-1`): one Ampere A1 virtual machine running the repo's
`services/graphhopper/deploy` compose (GraphHopper behind Caddy, with TLS from
Let's Encrypt and a bearer token). Until the app has a domain its HTTPS name
is a free `<ip>.sslip.io` hostname. Only Cloudflare's Worker looks that name
up or calls it, so the sslip.io DNS sees lookups from Cloudflare, never from a
walker. Before this, openrouteservice was the only router.

### 9.1 What the routing server receives and keeps

| Question                      | Answer                                                                                                                                                                                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What does it receive?         | From the Worker only: the centre of the ~500 m square, the rounded walk length (the distance bucket, decision 67) and a heading for each route. Never a walker's position, a postcode, an IP address or an id. Caddy does not pass the token header on                                 |
| Who calls it?                 | Only the Worker, with the bearer token. Caddy answers `401` to `POST /route` without it, and `404` to everything but `GET /health`                                                                                                                                                     |
| What does it keep?            | Nothing about requests. Caddy has no access log; GraphHopper's request and exception loggers are at WARN (the second would otherwise write coordinates); no request log (`services/graphhopper/config.yml`, checked by `apps/web/src/lib/privacy.test.ts` and `docs/evidence/GH-WIRE`) |
| Which IP address does it see? | Cloudflare's, as the Worker calls it. Never a walker's: a walker's phone talks to Cloudflare only                                                                                                                                                                                      |
| Who administers it?           | The owner alone, by SSH with a key that is not in the repository (key only, password logins off; from any address since 2026-10-30). No other user, no shared account                                                                                                                  |

### 9.2 Is it personal data?

- **In the operator's hands: no new personal data.** The server holds a
  square centre and a length, which §4.1 already judged not to relate to an
  identifiable person, with no IP, no id, no time of day kept and no log. The
  operator does not receive, store or use any personal data because of it, so
  the decision 68 position (`privacy.md`, ICO section) is unchanged. SSH
  access is the owner's own.
- **In Oracle's hands:** Oracle hosts the machine and acts for the owner under
  its cloud terms and data processing agreement. It never sees a walker's IP,
  only Cloudflare's; the §4.2 question (an IP next to a square) stays at
  Cloudflare.
- **The sslip.io hostname** is a public DNS name that encodes the server's IP
  address. It names a server, not a person. Only the Worker and Let's
  Encrypt's certificate checks use it; the name also appears in public
  certificate logs. No walker's device looks it up.

### 9.3 Transfers, lawful basis, retention

- **Transfers:** the server is in London, so the Worker's calls to it stay in
  the UK. Oracle is a US company; the policy says so and says where the
  server is. Cloudflare's own transfer position (§5) is unchanged.
- **Lawful basis:** unchanged (§5): routing is part of providing the loops
  the walker asks for (Art. 6(1)(b)), on data that identifies no one.
- **Retention:** none. Nothing about a request is stored on the server. The
  road data it serves is public OpenStreetMap data.

### 9.4 Risks (extends §6)

| #   | Risk                                                                  | Likelihood | Severity | Overall | Mitigation                                                                                                                                                                                                                                        | Residual |
| --- | --------------------------------------------------------------------- | ---------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| R10 | The routing server logs requests, so squares are kept with an address | Remote     | Minimal  | Low     | No access log in Caddy; GraphHopper loggers at WARN; the only address it sees is Cloudflare's; `check-endpoint.sh` after each deploy; the logging is re-checked after a jar upgrade (`services/graphhopper/README.md`, "Privacy: what is logged") | Low      |
| R11 | Someone else uses the server (open endpoint, stolen token, SSH)       | Remote     | Minimal  | Low     | Token on `POST /route`, held only in the VM's `.env` and the Worker secret, rotation steps in the README; ports 80 and 443, and SSH by key only; the server holds no personal data, so the harm is wasted compute                                 | Low      |
| R12 | Oracle reclaims the instance or the account is closed                 | Possible   | Minimal  | Low     | Not a privacy risk: the Worker falls back to openrouteservice, and the service is rebuilt from the repo (runbook, "GraphHopper on Oracle")                                                                                                        | Low      |
| R13 | The fallback sends the same squares to openrouteservice more often    | Possible   | Minimal  | Low     | No change to what is sent: openrouteservice was the only router before, with the same non-identifying input, and the policy lists it                                                                                                              | Low      |

**Residual risk: low and unchanged.** Nothing new for walkers, and nothing
that moves R1 to R9. The operator holds no personal data on the routing
server. The §7.6 recommendation is met for this host; re-run this section
when the hostname moves to an own domain (no change to what is sent is
expected) or the service moves to another host.

### 9.5 Wording and tests

The privacy policy now names Oracle Cloud Infrastructure and the London (UK)
location, says what the server receives (the square's centre and the rounded
walk length) and that it keeps no logs, and calls openrouteservice the
fallback (`apps/web/src/legal/content.ts`, checked by `legal.test.tsx`). Its
contact address is `propaapps@gmail.com` (decision 73).

---

## 10. Re-run: postcode lookup on the phone (2026-10-30, §7.1)

### 10.1 What changed

The app no longer sends a typed postcode anywhere. The pipeline
(`pipeline/postcodes.ts`) builds one file per postcode area (the letters:
`SW`, `EH`, `BT`; 121 files, the largest about 380 KB, 140 KB compressed)
from OS Code-Point Open, plus Northern Ireland sector positions from
OpenStreetMap. The files are built into the Android app (they were also
served by the web app on Cloudflare Pages until it was retired, decision 74).
When a walker types `SW4 0AA`, the phone reads `/pc/<release>/SW.json` from
its built-in copy and finds the postcode in it
(`apps/web/src/features/walk/startPointApi.ts`). A malformed postcode, or an
area with no file (Channel Islands, Isle of Man), is answered without a
request. `api.postcodes.io` is gone from the code, the CSP and the policy.

### 10.2 What reaches anyone

| Who                     | What it sees                                                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare Pages (host) | Nothing now: the Android app reads its built-in copy. (The retired web app fetched one area's file, with the IP; an area is far coarser than the ~500 m square) |
| The operator            | Nothing: the Worker is not involved                                                                                                                             |
| Any third party         | Nothing. Nothing leaves the phone at all                                                                                                                        |

### 10.3 Result

R3 is closed. Nothing new is sent: the area is less than the square that a
loop request already carries. Lawful basis, transfers and retention are
unchanged (§5). The policy says this in "The short version" and "What leaves
your phone" (`apps/web/src/legal/content.ts`, checked by `legal.test.tsx`),
and the data credits (OGL for OS Code-Point Open, ODbL for OpenStreetMap)
are in the terms.

## 11. Re-run: open access land on the phone (2026-10-30, T41)

**What changed.** England's open access land (Natural England's CRoW Act 2000 Access
Layer, Open Government Licence v3.0: `docs/audits/open-access-land.md`) is a fourth
PMTiles file, `access-gb.pmtiles` (2.0 MB), built by the pipeline and read through
`GET /data/:file` like the pins. The phone tests the shown loop's line against the
polygons it reads and shows "Dogs on a lead here" (or "Lead near livestock") on the
card, as guidance. The season comes from the phone's own date.

**What reaches anyone.** Nothing about the loop: the test runs on the phone. The
requests are ranges of a public file, the same kind the pins and green files already get
(the Worker logs the file name only; Cloudflare sees the IP with the range, as for the
others). The tile addresses are about 12 km squares round the loop, coarser than the
~500 m square a loop request already carries. No data of the walker's is stored,
sent or added to any export.

**Result.** No new personal data, recipient, transfer or retention; lawful basis and
the risks in §6 are unchanged. The policy needs no new statement; the data credit is
in the terms (`apps/web/src/legal/content.ts`, `legal.test.tsx`).

---

## 12. Re-run: Offlead Unlock and shared loop links (2026-11-01, §7.5)

Checked against the code on `main`, not the plan: `apps/web/src/lib/entitlement/`,
`src/features/share/appLinks.ts` and `sharedLoopBoot.ts`, `src/lib/telemetry/`,
the brand site's `_headers` and `index.html`, and the policy and terms in
`apps/web/src/legal/content.ts`.

### 12.1 Offlead Unlock (Google Play Billing, £4.99 once)

**What reaches anyone.** The purchase is between the walker and Google Play.
The entitlement code makes no network call of its own (no `fetch`, no logging, no
error reporter); the Play Billing plugin talks to Google Play on the phone. We get
no receipt, no purchase token, no account and no event: the usage counters
(`src/lib/telemetry/`) have no paywall, purchase or restore bucket. The phone keeps
one flag, `offlead.unlock.v1`, so the app works offline. "Delete all data" clears
every `offlead.*` key, this one included; the app asks Google Play again on the next
start, so deleting loses nothing the walker paid for.

**Who is a controller.** Google, for the purchase, the payment and the purchase
history (its own policy, which the privacy policy and the terms point to). We are
not a processor or joint controller of that data, because we never receive it.

**Result.** No new personal data, recipient, transfer or retention for the
operator. Play Console's Data safety answer ("purchase history, processed by Google")
matches. The policy section "Offlead Unlock (the optional purchase)" and the terms
already say all of this; no wording change.

### 12.2 Shared loop links (`https://offlead.uk/#/loop=...`, Android App Links)

**What reaches anyone.** The loop's line is in the address fragment. Browsers never
send a fragment to a server or in `Referer`. With App Links installed, Android hands
the whole link to the app on the phone (`appUrlOpen` and `getLaunchUrl`), and
`appLinks.ts` only passes the payload to the shared-loop screen: no network call, no
log. The app takes the payload out of the address bar with `replaceState` and keeps it
in the history entry on the phone. Opened in a browser, the brand site sees a request
for `/` with the IP, as for any visit (Cloudflare Pages; no analytics beacon, no
third-party script, `connect-src 'self'`). The loop banner (`brand/src/loopBanner.ts`)
reads the fragment on the page and sends nothing. Google fetches
`/.well-known/assetlinks.json` to verify the links; that request carries Google's
address, not the walker's, and the file holds only the package name and a signing
certificate fingerprint (public values).

**Who sees the link.** The walker's chosen channel (a messaging app, mail): their
choice, as the §2 row says. A loop's line can show where it starts, which can be near
a home; the share screen is the place to say so, and sending is deliberate (one tap
on the Android share sheet).

**Result.** No new personal data reaches the operator, and no new recipient,
transfer or retention. Risks in §6 are unchanged; the residual risk stays low. The
privacy policy did not describe loop links at all: that was a real gap, closed the same day
with a "Loops you send" paragraph in "What stays on your phone" (`content.ts`; effective date
unchanged, the policy took effect the same day). The terms need nothing.

### 12.3 What this review did not cover

The real purchase and the App Links verification have not been tried on a device
(`tasks/todo.md`, U1 and W6), so those flows are checked from the code only. Re-run
this section when the Play app-signing key goes into `assetlinks.json`, and if
anything about a purchase or a loop ever starts to be sent to our server.
