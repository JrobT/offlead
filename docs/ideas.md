# Ideas: what we could add, for free

Written 2026-10-30 after a friend's reaction to the web app ("dog poo bins?",
"be a bit like Waze: people report things", "a bully XL here"). Nothing here
is committed work. Each idea says what it is, where the data comes from, what
it costs, and whether it keeps to decision 67 (no personal data on the server:
the server sees only a ~500 m square and a distance bucket) and decision 68
(no contact address, no testers). Ranked by value for effort. Pick from the
top; promote an idea to the plan and SPEC only when you choose it.

"Free" means: no new paid service, nothing that can bill (Cloudflare Free,
Oracle Always Free, GitHub Free), and no new data licence that costs money.

## Already done (so the answer to "are bins in?" is yes)

- **Dog bins are in the data.** The weekly pipeline keeps every OSM
  `amenity=waste_basket`, and `pipeline/lib/tags.ts` sorts them into `dog_bin`
  (`waste=dog_excrement`, or bag dispensers via `vending=excrement_bags`) and
  plain `bin`. Water (`amenity=drinking_water`), dog parks and dog-friendly
  pubs are in the same file. The pins sit along loops.
- **How the data works**, for when people ask: the map is OpenStreetMap;
  routing is our own GraphHopper server on the OpenStreetMap UK extract; parks
  and green land come from OSM plus OS Open Greenspace; the dog data is a
  small file rebuilt weekly and served from Cloudflare.
- **Reports exist, in one safe form.** After a walk the app asks "off lead
  here?" once per park; the answer carries nothing about the sender (F6).

## A. Quick wins (a day or less each, all on the phone)

1. **Nearest bin, one tap.** On the walk screen, a "Bin" button that points
   to the closest `dog_bin` (or any bin) from the pins already on the phone:
   distance and a line on the map. Data: already shipped. Cost: none. Privacy:
   fully on the phone. This answers the most common dog-walk need ("I have a
   bag in my hand").
2. **"Fix the map" for a missing bin or tap.** A button that opens
   OpenStreetMap's editor at the place (`openstreetmap.org/edit?editor=id#map=19/<lat>/<lon>`)
   so a person can add a bin themselves. This is the Waze idea done through
   OSM: no moderation for us, nothing stored on our server, and the fix
   reaches everyone through the next weekly build. Cost: none. Privacy: the
   address is opened in the browser; our server never sees it. Needs a short
   how-to line and the OSM attribution we already show. Limit: they need a
   free OSM account.
3. **My places (private pins).** The person drops their own pins ("good bin",
   "dog-friendly cafe", "gate sticks") into Dexie on the phone. They show on
   the map, travel in the GPX export as waypoints, and go with "Delete all
   data". Cost: none. Privacy: on the phone only. This is the report button
   without a server.
4. **More OSM pins we already download.** Add to the filter file and
   `tags.ts`: `amenity=veterinary` (an emergency-vet pin, with opening hours
   where tagged), `amenity=cafe` and `amenity=restaurant` with `dog=yes`
   (dog-friendly, like the pubs), standalone `amenity=vending_machine` with
   `vending=excrement_bags` (bag dispensers that are not on a bin), and
   `leisure=playground` and `amenity=school` as avoid-areas for quiet mode.
   Cost: the pipeline run, a bigger data file (watch the R2 read and storage
   caps in the runbook).
5. **Dog rules from OSM.** `dog=leashed`, `dog=no` and `dog:conditional` on
   parks, paths and beaches (OSM wiki: Key:dog). Show "dogs on lead here" and
   keep loops out of `dog=no`. Coverage in OSM is patchy, so show it as
   "mapped rule", never as the legal position.
6. **Send a loop to a friend with no server.** Put the loop's line in the web
   link's fragment (`#/loop=...`), which browsers never send to a server, so
   the recipient opens it in the app. A 3 km loop is about 100 points, a few
   hundred characters. This is a free slice of release 2's "shareable walk
   links" without accounts. Privacy: nothing reaches our server; the link
   contains the route, which the sender chooses to share.

## B. Routing modes (GraphHopper config work; free, but each needs a test run)

GraphHopper is ours (decision 69), so these cost nothing beyond import time
and memory on the free 24 GB machine. Memory is tight (see the runbook and
`services/graphhopper/README.md`): each new encoded value or profile must be
measured on the full UK import before shipping.

7. **Well-lit loops for winter evenings.** OSM `lit=yes` on paths and roads
   is widely tagged in towns. Not in our encoded values today (the list is in
   `services/graphhopper/config.yml`); it would be added at import the way the
   area values were (`OffleadImport.java`). Then a toggle raises the weight of
   lit ways after dark. High value in the UK from late October. Check coverage
   on a few towns first: untagged is not the same as unlit.
8. **Clean paws (less mud).** GraphHopper has a built-in `surface` value
   (paved, dirt, gravel, sand and so on). It is registered only if listed in
   `graph.encoded_values`, and it is not in ours yet. A toggle could favour
   paved and compacted ways. Mud itself is not a reliable tag, so describe it
   as "paved where possible", not "mud-free".
9. **Hot weather mode.** Avoid long stretches without shade or water: more
   weight on green and tree cover, and a water-pin stop every ~1.5 km. Can
   run without any weather service by using the date and a manual toggle. A
   live temperature would need a third party (see 14).
10. **Quiet mode for reactive dogs** (already under "Later" in SPEC). Prefer
    paths and quiet streets, and avoid dog parks, playgrounds, schools and
    busy green places, using the OSM tags in 4. Honest limit: there is no
    footfall data, so say "fewer likely meeting points", not "quiet".

## C. New free datasets

11. **Open access land and the lead rules.** Natural England publishes the
    CRoW Act access land map, free to download (GeoPackage, shapefile,
    GeoJSON; services too) on Defra Data Services. The England rule is that
    dogs must be on a lead of at most 2 m from 1 March to 31 July on open
    access land (ground-nesting birds), and near livestock all year; Natural
    England can also restrict dogs for longer on specific land. Show a "lead
    required" banner on a loop that crosses it, with the dates. England only
    (Scotland's access code and Wales differ). **Before building:** confirm the
    licence on the dataset's record (the search showed Natural England and
    Ordnance Survey copyright lines, not a clear Open Government Licence
    statement), keep the attribution, and word it as guidance: "check signs
    on the day".
12. **Livestock caution.** Cattle in fields cause real injuries on UK walks.
    There is no good open dataset of where stock is today. The honest
    version is a caution when a loop crosses farmland or pasture (OSM
    `landuse=farmland` or `meadow=pasture`, or access land) plus the standard
    advice. A report type for "cattle in the field" belongs to 13.
13. **A small set of anonymous, place-based reports (the Waze idea, kept
    safe).** See "Community reports" below. The cheapest safe version is 2
    plus 3; build this only if there is real demand.
14. **Live weather.** A free forecast service without a key exists (Open-Meteo
    is free for non-commercial use, with fair-use limits, per its own terms;
    confirm the current terms before use). The catch is privacy: the phone
    would send the position or square to a third party, which means a new
    entry in the policy, the DPIA and the spend and legal pages. Not free of
    consequences, so keep as a decision for later. A manual "hot day" toggle
    (9) does most of the job.
15. **PSPOs and beach bans.** Councils' dog orders (leads required, dog
    exclusion zones, seasonal beach bans) are the most useful rule data and
    the least available: no national open dataset, each council publishes its
    own. Do not scrape. Note for release 2 or later: a few councils may publish
    open data worth adding one at a time.

## Community reports (the Waze idea): what is safe and what is not

The friend's suggestion is a good instinct, and the free, safe version already
fits our architecture. Decision 67 means we must not tie a report to a person.

**Safe, in order of cost:**

- Send people to OpenStreetMap to fix the map (2): free, no moderation, helps
  everyone.
- Private pins on the phone (3).
- If wanted later, an anonymous place report: type from a short list only
  (**bin missing or full, water tap not working, hazard such as broken
  glass, livestock in the field, algae warning, gate or path closed**), the
  place rounded to a ~100 m square, the day, nothing else. Same rules as park
  reports (decision 67): no installation id, no IP use, a daily cap per
  square (D1 free writes are plentiful), the phone stops repeats, shown only
  at 2 or more answers, expires after 30 days, kept 13 months at most as
  tallies. It needs a decision, a migration, an update to the privacy policy
  and DPIA, and the approval rules in the plan (schema changes: ask first).
  Moderation is the D1 console, as in the "Not doing" list today.

**Not doing: reports about individual dogs or people** (for example "a bully
XL here"). Reasons: it targets an owner or a breed type in a real place,
which invites harassment and wrong accusations; type is hard to judge by
eye; a report goes stale in minutes and then misleads; moderation would be
constant. The legitimate need behind it (avoiding dogs that worry a
reactive dog) is better met by quiet mode (10), and by keeping the off-lead
and "fewer likely meeting points" ideas about places, not animals.

## Suggested order

1. 1, 2, 3 (nearest bin, fix-the-map, my places): small, all on the phone,
   they answer the friend's questions today.
2. 4 and 5 (more OSM pins and dog rules): one pipeline change.
3. 6 (send a loop): a free taste of release 2.
4. 7 (lit loops): the most valuable routing mode for UK winters; test memory
   first.
5. 11 (open access land): after the licence check.
6. Everything else only if people ask for it.

## Not free, or not now

- Anything with accounts, sync or public pages: release 2 (needs the ICO
  self-assessment re-run, decision 68).
- A paid weather or map service, push notifications, a moderation tool:
  against "stay free" and "never demanding".
- Android on Play: parked until there is a contact address.
