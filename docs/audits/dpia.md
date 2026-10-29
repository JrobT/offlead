# Data protection impact assessment: Offlead release 1

**Decision 61**, assessed against **decision 67** (no personal data on the
server). Written 2026-10-29 from the contract in `packages/core/src/api.ts`,
`packages/core/src/grid.ts`, the web app's map and data code, and the facts
of decision 67 as built. The privacy policy that follows from it is
`apps/web/src/legal/content.ts`; the inventory and history are in
[`privacy.md`](privacy.md).

**Not legal advice.** It follows the ICO's DPIA template headings, kept
short. Controller: Jack Trute, trading as ProperApps (sole trader, UK).
Contact: `jacktrute@gmail.com` (decision 51).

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

| Data                                                                                       | Goes from → to                                                                | Identifies anyone? (in whose hands)                                                                                                                                                                                              | Kept                                                                                       |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Walks, tracks, loops, favourites, settings, GPX files                                      | Stay on the phone (Dexie / IndexedDB, app storage)                            | Yes, strongly (a track shows a home). Operator: never receives it                                                                                                                                                                | Until the user deletes it or uses "Delete all data". No cloud backup (`allowBackup=false`) |
| Grid square (x, y), walk length bucket (`targetBucket`), seeds, a per-search random number | Phone → Worker (Cloudflare) → square centre to openrouteservice / GraphHopper | Operator: no. Cloudflare: sees it in the same request as the IP address (§4.2)                                                                                                                                                   | Loops cached per square and bucket (the cache key, up to 24 h); nothing per request        |
| Park-scores box: the square's centre ± the bucket, snapped outwards to 0.01° (~1 km)       | Phone → Worker                                                                | Operator: no (built from the square and bucket only, the same URL for everyone in the square; no identifier). Cloudflare: with the IP                                                                                            | Not stored                                                                                 |
| Off-lead answer: park id, yes / no / unsure                                                | Phone → Worker → D1                                                           | Operator: no (park, answer, day only; no id, no IP). Cloudflare: with the IP, for the request                                                                                                                                    | Answer 90 days, totals per park kept; D1 backups 7 more days                               |
| Usage events: name + small band                                                            | Phone → Worker → D1 daily tallies                                             | No: added to per-day totals with no identifier                                                                                                                                                                                   | 13 months, then deleted by the daily cron (decision 52); D1 backups 7 more days            |
| Postcode (only if the user types one)                                                      | Phone → api.postcodes.io directly                                             | Postcodes.io sees postcode + IP. Operator: never receives it                                                                                                                                                                     | Postcodes.io's own practice (not published for postcodes.io itself)                        |
| Map tiles and fonts (z/x/y around the view)                                                | Phone → tiles.openfreemap.org directly                                        | OpenFreeMap sees IP + map area. Its policy: access logs without IPs by default, all logs deleted after 7 days                                                                                                                    | Its own practice                                                                           |
| Dog data PMTiles ranges (when `DATA_SERVING` is on)                                        | Phone → Worker → R2 via cache                                                 | Operator: no (the code logs the file name only; for loop scoring the ranges come from the square, the bucket and the Worker's loops, never the position; the map's dog-spot layer follows the map view). Cloudflare: with the IP | Not stored per request                                                                     |
| IP address                                                                                 | Every request, at Cloudflare                                                  | Personal data (§4.2). Our Worker code never reads it; no request logs are switched on                                                                                                                                            | Cloudflare's own terms                                                                     |
| Share card image, GPX export                                                               | Phone → the app the user picks in the share sheet                             | The user's choice. The card trims 200 m at each end; a GPX file is the full track                                                                                                                                                | Wherever the user sends it                                                                 |
| Emails to the contact address                                                              | User → Gmail                                                                  | Yes (name, address, message)                                                                                                                                                                                                     | Until answered and no longer needed                                                        |
| Closed-test testers (Play)                                                                 | Testers' Google accounts → Play Console, Google Group, feedback form          | Yes (email addresses, feedback)                                                                                                                                                                                                  | Until the test ends and feedback is acted on                                               |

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

The phone sends these straight to postcodes.io and OpenFreeMap. The
operator never receives them, but it decided that the app sends them, so it
should treat itself as responsible for that choice and disclose it (the
policy does). A typed postcode is usually a home postcode, sent with the
phone's IP to a service that publishes no privacy policy of its own
(postcodes.io is open source, maintained by Ideal Postcodes; Ideal
Postcodes' other services keep request logs with IPs for up to 28 days).
This is the largest remaining third-party exposure; see §7.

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
  OpenFreeMap are in the EEA (UK adequacy regulations).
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
| R3  | A home postcode and IP are logged by postcodes.io                                              | Possible   | Significant | Medium  | Only when the user types one (mostly when location is refused); disclosed in the policy                            | Medium   |
| R4  | OpenFreeMap sees an IP with tile areas over time, tracing where someone walks                  | Possible   | Minimal     | Low     | Its policy: no IPs in access logs by default, logs deleted after 7 days; offline tile cache cuts repeats           | Low      |
| R5  | A lost or seized phone exposes walk history and so a home                                      | Possible   | Significant | Medium  | OS encryption and lock; no cloud backup; "Delete all data". Outside the operator's control                         | Medium   |
| R6  | A shared GPX file reveals a home (the full track, unlike the share card)                       | Possible   | Significant | Medium  | User-initiated only; share cards trim 200 m at each end                                                            | Medium   |
| R7  | A later change re-adds an identifier, an IP use or logging                                     | Possible   | Significant | Medium  | Contract has no identifier fields; Worker and web privacy guard tests; this DPIA and the policy say what must hold | Low      |
| R8  | With very few users, daily tallies describe one person's habits                                | Possible   | Minimal     | Low     | Bands, not values; no identifier; opt-out                                                                          | Low      |
| R9  | Teen users (13 to 17) share or walk in ways that expose them                                   | Remote     | Significant | Low     | No social features, no public profiles, no location sharing; share cards trimmed                                   | Low      |

**Overall residual risk: low**, with three medium items (R3, R5, R6) that
are either the user's choice or outside the operator's control, and are
disclosed. No high residual risk, so no prior consultation with the ICO is
needed (Art. 36).

---

## 7. Recommended changes

Not made here (no code was changed). In order of value:

1. **Postcode lookup by outward code, from our own data.** Today the full
   postcode and the phone's IP go to postcodes.io, which publishes no
   privacy policy (R3). Instead, the app could fetch the list of full
   postcodes and centroids for one outward code (`SW4`; a few hundred
   postcodes) as a static file from our Worker or Pages (built from the
   ONS Postcode Directory, open data) and look up the full postcode on the
   phone. Our side would then see only the outward code, which covers
   thousands of homes, and no third party would see anything. If that is
   too much work for release 1, at least ask Ideal Postcodes how long
   postcodes.io keeps request logs and add the answer to the policy.
2. **A line on GPX export** (R6): "This file has your whole route, including
   where you started and finished." The share card already trims; the GPX
   file cannot.
3. **Pay the ICO fee** (tier 1). The self-assessment says it is due
   (`privacy.md`, "ICO data protection fee"). Decision 67 does not change
   that, because Cloudflare processes IP addresses for us and the contact
   mailbox and closed test hold personal data.
4. **Move the contact address off a personal Gmail** once there is a
   domain (decision 51 already plans this). A public personal address
   attracts spam and mixes personal and app mail.
5. **Keep `wrangler tail` for incidents only**, and never enable Workers
   Logs or Logpush. Note in the runbook that a tail session shows IP
   addresses.
6. **Re-run this DPIA** when anything new leaves the phone (accounts,
   sync, public walk links in release 2), when a GraphHopper host is
   chosen, or when dog data (`DATA_SERVING`) is switched on.

---

## 8. Sign-off

| Item                   | Decision                                         |
| ---------------------- | ------------------------------------------------ |
| Measures approved by   | Owner (decision 67, 2026-10-29)                  |
| Residual risk          | Low; R3, R5 and R6 medium, disclosed             |
| ICO prior consultation | Not needed                                       |
| Review                 | At each change in §7.6, and at least once a year |
