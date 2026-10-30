# Open access land: licence check and design

Date: 2026-10-30. Desk check of the dataset's record pages and gov.uk only; no
dataset file was downloaded and no app code was written. Not legal advice.

## Verdict

**Licence: usable.** Natural England's own record says the CRoW Act 2000 Access
Layer is under the Open Government Licence (OGL), with no access constraints.
That covers a free public web app. The Ordnance Survey (OS) wording adds an
acknowledgement duty and nothing else. One catalogue page disagrees (see
"The conflicting record"), so the owner should accept that small residual risk
knowingly.

## Recommendation

1. Use the **CRoW Act 2000 - Access Layer** (England only), under OGL v3.0, with
   the attribution given below.
2. Ship it as a **pipeline layer** (a small PMTiles file in R2, tested against
   the loop on the phone), not as a GraphHopper import-time area. It keeps
   decision 67 untouched and needs no API change. Reasons in "Design".
3. Show the banner as guidance only, in the copy given below, with the lead
   rule's real dates.

## The licence, from the record

Dataset: **CRoW Act 2000 - Access Layer**. Publisher: Natural England.

| Question            | What the record says                                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Licence             | "Open Government Licence" (Licence information).                                                                                                                                                   |
| Access constraints  | "There are no public access constraints to this data. Use of this data is subject to the licence identified."                                                                                      |
| Attribution wording | "© Natural England copyright. Contains Ordnance Survey data © Crown copyright and database right [year]." The `[year]` is a left-over placeholder in the record.                                   |
| Warranty            | Older copy of the metadata (Hertfordshire-hosted): "supplied without guarantee or any warranty as to the accuracy, currency or completeness".                                                      |
| What it holds       | Open Country and Registered Common Land in one layer, "certain categories of excepted land removed" (the record does not name them; the attribute metadata PDF may, and I could not read it here). |
| Coverage            | The record gives a bounding box (England-sized) and EPSG:27700. It does not say "England" in words.                                                                                                |
| Dates               | Created 2001-11-12; published 2017-03-28; revised 2026-06-15; page updated 2026-07-13.                                                                                                             |
| Update frequency    | "notPlanned".                                                                                                                                                                                      |
| Formats             | Zipped GeoPackage, Shapefile, GeoJSON and File Geodatabase; OGC API Features, WFS, WMS and Esri REST services. The record lists no file sizes.                                                     |

Sources:

- Government data catalogue record (shows OGL, the attribution line, dates and
  downloads):
  <https://www.data.gov.uk/dataset/05fa192a-06ba-4b2b-b98c-5b6bec5ff638/crow-act-2000-access-layer2>
- A Hertfordshire County Council-hosted copy of Natural England's metadata (older, same OGL and attribution, plus
  the warranty line):
  <https://gisinfo.hertfordshire.gov.uk/metadata/NaturalEngland/CRoWAct2000.htm>
- The data service's own page, which the first record links to as the home of
  the downloads: <https://environment.data.gov.uk/dataset/0896250c-3aaa-43e2-b783-a133522cb5e3>
  (its page text would not load for me; I relied on the two pages above).

### The conflicting record

The CKAN mirror of the same record shows the licence field as "No Licence
Provided", though it carries the same attribution line:
<https://ckan.publishing.service.gov.uk/dataset/crow-act-2000-access-layer2>.
The explanation that fits is a missing licence field on the mirror, because the
publisher's record, its older metadata and the data.gov.uk page all name the
OGL. This is probably the "no clear licence" result the earlier search hit. I
could not prove it from the mirror's side. If the owner wants certainty, ask
Natural England to confirm in writing; it costs nothing.

### Does the OS wording restrict us?

- OGL v3.0 itself excludes only "third party rights the Information Provider is
  not authorised to license" and logos and crests. It does not mention OS:
  <https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/>
- OS's own guidance says data derived from OS OpenData and released under the
  OGL by a public body can be reused under the OGL, and asks only that users
  acknowledge OS. Other OS-derived data must meet OS's release criteria, which
  is the publisher's job, not ours:
  <https://ordnancesurvey.co.uk/business-government/licensing-agreements/public-sector-derived-data>
- Natural England chose to publish this layer under the OGL with the OS line, so
  it is treated as releasable. The practical duty on us is to carry both lines.
  The risk is not zero (OS rights are a third-party exemption in the OGL if the
  publisher got it wrong), but it is the same standing as our existing use of OS
  Code-Point Open and OS Open Greenspace.

### Attribution to use

In the legal credits (`apps/web/src/legal/content.ts`, beside the postcode
line):

> Open access land boundaries come from the CRoW Act 2000 Access Layer, ©
> Natural England copyright, under the Open Government Licence v3.0. Contains
> OS data © Crown copyright and database right 2026.

Link "Open Government Licence v3.0" to the licence page. Use the year of the
data we built from (2026 now), since the record leaves the year blank. If the
layer is drawn on the map, the map's attribution control carries "© Natural
England" too, because anything drawn should be credited where it is seen.

## The dog rules, from gov.uk

Page: "Rights of way and accessing land: Use your right to roam", section "Dogs
on open access land":
<https://www.gov.uk/right-of-way-open-access-land/use-your-right-to-roam>

- Dogs must be on a lead of no more than 2 metres on open access land.
- That applies from 1 March to 31 July (ground-nesting birds).
- Dogs must be on a lead at all times around livestock.
- Local or seasonal restrictions may also apply, and the lead rules do not
  cover public rights of way or assistance dogs.

Two things follow for the copy. The rule is seasonal, so the banner should say
what applies today. And a loop that follows a public right of way across the
land is exempt from the lead rule, which the app cannot tell. So the banner
says "may" and "check signs", and never "required by law on your route".

## Design

### What the data is, how big, how often it changes

- England only. Open Country plus Registered Common Land. (T41, after
  downloading it: the file also holds section 16 dedicated land, and comes in
  WGS84, not British National Grid; `docs/evidence/T41/`.) It does not include
  the England Coast Path margin or land opened by other routes; those are
  separate datasets. The banner must not imply that no banner means no lead rule.
- Size (written before T41 measured it: 1.93 MiB as PMTiles): not listed on the
  record. It is polygons in British National Grid (needs reprojecting to WGS84). Expect a
  modest PMTiles file once simplified (a guess, to be measured; the publish
  guard needs a `maxBytes` for it either way).
- Change: "notPlanned"; last revised June 2026. Check
  the record's revision date twice a year, or when the weekly job notices it
  has changed, and rebuild only then.

### Option A: GraphHopper import-time area

An `offlead_access_land` boolean per edge, like the areas in
`services/graphhopper/ext/OffleadImport.java` (builder T39's file; not touched
here), returned to the app as a path detail.

- Fits decision 67: the server made the loop, so it already knows it, and the
  app gets one more field.
- Costs: a new area through the import step (the lessons log shows area work
  was heap- and time-sensitive: GH-EV, GH-WEEKLY); a weekly graph rebuild for
  data that changes about yearly; a Worker change to request the detail and an
  API contract change in `packages/core/src/api.ts` (Orchestrator-owned); and
  it ties the banner to GraphHopper's edge test, which counts an edge touching
  the area as inside it.
- Worth it only if loops should prefer or avoid access land. They should not:
  this is advice.

### Option B: pipeline layer (recommended)

`pipeline/` builds `access-gb.pmtiles` (England polygons, simplified) from the
downloaded Natural England file. The weekly or manual job uploads it to R2
beside `pins-gb.pmtiles` and `green-gb.pmtiles`. The app reads it through the
existing `GET /data/:file` ranges and tests the loop's line against the
polygons on the phone.

- Decision 67: nothing new reaches the server. The Worker already logs only the
  file name, never the range or the IP (`docs/audits/privacy.md`, dog-data
  row). The loop never leaves the phone for this check. The 500 m square and
  distance bucket are unchanged.
- No API change, no graph rebuild, and the layer can be refreshed on its own.
  It can also be drawn on the map later (a subtle fill), which makes the
  attribution visible where it matters.
- Costs: a new publish-guard entry (`pipeline/publish-files.json`, `serve:
true`) and the spend note, a pipeline step, and the phone doing a
  line-in-polygon test over the tiles it fetched (the green layer already
  works this way). Offline, the banner needs the tiles cached; if they are
  missing, show no banner and no claim.
- Edge handling: count a loop as crossing only when at least about 100 m of it
  lies inside (tunable), so a boundary graze does not warn.

### Interaction with the livestock caution (T39)

T39's farmland and pasture values come from OSM through the graph import, so
that banner arrives with the loop, while access land arrives from the tiles.
Use one banner component with a list of reasons; show the access-land line
first, and do not repeat the lead advice twice. This avoids two stacked banners
on a loop that is both.

### Banner copy

Shown on a loop card when the crossing test passes. The season uses the
phone's own date, so the server learns nothing.

From 1 March to 31 July:

> **Dogs on a lead here**
> Part of this loop crosses open access land. Until 31 July, keep your dog on a
> lead of 2 metres or less, and near livestock at any time of year. Check
> signs on the day.

From 1 August to the end of February:

> **Lead near livestock**
> Part of this loop crosses open access land. Keep your dog on a lead of 2
> metres or less near livestock. From 1 March to 31 July it is needed
> everywhere on this land. Check signs on the day.

Link text: "Rules for dogs on open access land" to the gov.uk page above. No
legal claim, no "required by law", no icon that implies a ban.

## What the owner must decide

1. **Accept the licence call:** usable under OGL, with the CKAN mirror's "No
   Licence Provided" noted. Optional: ask Natural England to confirm in writing.
2. **Architecture:** Option B (pipeline layer, recommended) or Option A.
3. **Ask-first items before build:** a new R2 file and cap in
   `pipeline/publish-files.json` and `docs/audits/spend.md`; a new data-source
   row in the privacy and DPIA audits; the credits line in
   `apps/web/src/legal/content.ts`. Option A would also need an API contract
   change.
4. **Banner details:** the copy above (two seasonal versions), the 100 m
   threshold, and whether to draw the layer on the map as well.
5. **Scope:** England only. Wales and Scotland have their own access rules and
   data; confirm that no banner outside England is acceptable, and that the
   "no banner" state is never read as "no rule".

## What I could not check

- The attribute metadata PDF (which excepted land is removed) and the
  dataset's file size: the first would not render here, and the second is not on
  the record.
- The Natural England Geoportal page and the data service page, whose text did
  not load. The licence call rests on the data.gov.uk record, the older
  Natural England metadata and the gov.uk page above.
