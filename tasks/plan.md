# Offlead release 1: plan

Offlead is Jack Trute's personal dog-walk app, under the made-up trading
name ProperApps, built to gauge interest. This plan lists only what is left.
Decisions are in the [SPEC decision log](../docs/spec/SPEC.md#17-decision-log);
done work is in the audits, reviews and `docs/evidence/`. Open items, as
checkboxes, are in [`todo.md`](todo.md).

## 1. Status (2026-10-30)

The app is built (SPEC §8) and live. Release 1 is the web app (decision 68).
Everything that can be done without a real walk is done, including an
automated release test on the A15
([record](../docs/evidence/RELEASE-A15/README.md)).

| What    | Where                                                                                                                      |
| ------- | -------------------------------------------------------------------------------------------------------------------------- |
| Web app | `https://offlead.pages.dev` (Pages project `offlead`); policy effective 29 October 2026                                    |
| Worker  | `https://offlead-worker-production.offlead-worker.workers.dev`                                                             |
| D1      | `offlead` (WEUR), migrations 0001–0008 applied; all 28,845 GB parks loaded                                                 |
| R2      | Dog data live (2026-10-30): GB pins and green in `offlead-data`, `DATA_SERVING` on; budget alerts, daily usage check       |
| Privacy | Server gets only a ~500 m square and a distance bucket (67); postcodes looked up on the phone; no contact, no ICO fee (68) |
| Android | Signed release build passes `scripts/release-check.sh`; Play is parked (§4). Keystore `~/.android/offlead-upload.jks`      |
| Routing | Our GraphHopper on Oracle Always Free, UK London (decision 69); openrouteservice is the fallback                           |

**Read these for detail:** [`docs/runbook.md`](../docs/runbook.md)
(deploys, kill switches, caps, parks loading); the audits
([accessibility](../docs/audits/accessibility.md),
[privacy](../docs/audits/privacy.md) with the ICO self-assessment,
[DPIA](../docs/audits/dpia.md), [security](../docs/audits/security.md),
[SEO](../docs/audits/seo.md), [spend](../docs/audits/spend.md)); and
[`docs/evidence/lessons.md`](../docs/evidence/lessons.md) before any task.

## 2. Final testing (the owner, on a real walk)

These need GPS and a walk, so only the owner can do them. Use the web app in
Chrome on the phone, Location on.

- [ ] Walk the 3 home loops and say which is best. Loops start at the point
      nearest you (decision 67): the walk out to the loop and back home must
      not set off "Back this way".
- [ ] "Find a way home" on a loop.
- [ ] Summary: Save, and "Save anyway?" under 5 minutes.
- [ ] Share a finished walk.
- [ ] GPX export of one walk and of all walks.
- [ ] "Delete all data" with real walks: walks, caches and exports go.
- [ ] Then tell people.

## 3. Next: free additions (after the real walk)

All free: no new paid service, nothing that can bill. Each keeps decision 67
(the server sees only a ~500 m square and a distance bucket) and 68. Do them
in this order; ship each on its own, with the gate, e2e once, and a check on
the live site. Schema changes, new dependencies and CI changes: ask first.

**On the phone, no server (small):**

- [ ] **Nearest bin.** A "Bin" button on the walk screen: distance and a
      line to the closest `dog_bin` (else any bin) from the pins already on
      the phone. Done when it works offline and with Location off shows a calm
      message.
- [ ] **Fix the map.** A link that opens OpenStreetMap's editor at the place
      (`openstreetmap.org/edit?editor=id#map=19/<lat>/<lon>`) so a person can
      add a missing bin or tap; one line on how, and the OSM credit. Nothing is
      sent to our server. It reaches everyone in the next weekly build.
- [ ] **My places.** Private pins ("good bin", "dog-friendly cafe", "gate
      sticks") stored in Dexie on the phone, shown on the map, written as
      waypoints in the GPX export, and removed by "Delete all data".
- [ ] **Send a loop with no server.** Put the loop's line in the link's
      fragment (`#/loop=...`; fragments are never sent to a server) so a
      friend opens it in the app. Keep it to a few hundred characters
      (about 100 points).

**Dog data (one pipeline change, `pipeline/`):**

- [ ] **More pins.** Emergency vets (`amenity=veterinary`), dog-friendly
      cafes and restaurants (`dog=yes`, like the pubs), bag dispensers
      (`vending=excrement_bags` on their own), and playgrounds and schools as
      avoid-areas for quiet mode. Watch the R2 size and read caps (runbook).
- [ ] **Dog rules from OSM.** `dog=leashed`, `dog=no` and `dog:conditional`:
      show "dogs on lead here" and keep loops out of `dog=no`. Word it as
      "mapped rule", never as the legal position (OSM coverage is patchy).

**Routing modes (GraphHopper; measure memory on the full UK import before
shipping each, the free machine is tight):**

- [ ] **Well-lit loops** for winter evenings: add a `lit` value at import
      (`OffleadImport.java`, as the area values were) and a toggle that favours
      lit ways. Check `lit=yes` coverage in a few towns first: untagged is not
      unlit.
- [ ] **Paved where possible:** register the built-in `surface` value in
      `graph.encoded_values` and add a toggle. Say "paved where possible",
      not "mud-free".
- [ ] **Hot weather:** a manual toggle: more weight on green, and a water
      pin about every 1.5 km. No weather service (it would send the position
      to a third party).
- [ ] **Quiet mode** (reactive dogs): prefer paths and quiet streets, avoid
      dog parks, playgrounds and schools. Say "fewer likely meeting points",
      not "quiet" (no footfall data).

**New data:**

- [ ] **Open access land.** Natural England's CRoW access-land map (free
      download). On England open access land dogs must be on a lead of at most
      2 m from 1 March to 31 July, and near livestock all year: show a "lead
      required" banner on a loop that crosses it, as guidance ("check signs on
      the day"). First confirm the licence on the dataset's record (the search
      found Natural England and Ordnance Survey copyright lines but no clear
      Open Government Licence statement) and keep the attribution. England
      only.
- [ ] **Livestock caution** when a loop crosses farmland or pasture
      (`landuse=farmland`, `meadow=pasture`) or access land. Advice only.

**Only if people ask:**

- [ ] **Anonymous place reports.** Type from a short list (bin missing or
      full, water tap broken, glass or hazard, livestock in the field, algae,
      path closed), the place rounded to ~100 m, the day, nothing else. Same
      rules as park reports (decision 67): no installation id, no IP use, a
      daily cap per square, the phone stops repeats, shown at 2 or more answers,
      expires after 30 days, tallies kept 13 months. Needs a D1 migration, a
      policy and DPIA update, and the owner's OK first.
- [ ] **Live weather**, only after a privacy decision: it sends the position
      to a third party (policy, DPIA, spend and legal pages all change).
- [ ] **Council dog orders and beach bans:** no national open dataset; add
      one council at a time if one publishes open data. Never scrape.

**Not doing:** reports about individual dogs or people (e.g. "a bully XL
here"): they target an owner in a real place, invite harassment, go stale in
minutes and need constant moderation (SPEC, "Not doing"). Quiet mode meets
the need.

## 4. Parked: Android on Google Play

Every Play store listing must show a developer contact email, and the owner
has decided on no contact address (decision 68), so Play is parked for that
reason. The closed test (12+ testers, 14 days) can use a Google Group testers
join themselves; the owner's view is that Google, not the owner, then holds
that list (`privacy.md`, ICO section). If the owner wants Play later: decide on
a contact address, re-run the ICO self-assessment, then follow [`docs/play-release.md`](../docs/play-release.md). Android-only checks
then: the 40-minute screen-off walk (Checkpoint D), battery from
`batterystats`, way home on a free walk, the share sheet, TalkBack through
each journey, and Samsung Auto Blocker back on afterwards. Run
`npx cap sync android` before any release build.

## 5. Post-release

- **Cloudflare tokens** expire 2027-10-30: renew a week before (runbook, "Automatic deploys", step 2). The weekly dog-data publish needs a third token, only if wanted.
- **Name:** "Off-Lead" is registered in class 18 (no leads or collars under the name); no clash in software classes (`docs/audits/trademark.md`). Optionally search "off lead" and "offleash" before a domain or marketing.
- **Worker CPU** (Free plan, 10 ms nominal): if "exceeded CPU" errors ever appear, lower `GRAPHHOPPER_POOL` in `apps/worker/src/select.ts`.
- Buy a domain; point Pages, the Worker, GraphHopper's hostname and
  `SITE_URL` at it (steps in `services/graphhopper/README.md`).
- Any company set-up.
- Release 2 (SPEC §6): accounts with upload of local walks, synced history,
  public walk links, dog data for more countries. Re-run the ICO
  self-assessment first: accounts hold personal data.

## 6. Working rules

### Gate and pushes

- **Local gate before every commit:** `pnpm lint && pnpm format:check &&
pnpm typecheck && pnpm test && git commit`. Never chain a commit after a
  `;`.
- **e2e once before a push** (`pnpm test:e2e`), not after each merge. CI's
  e2e job has 30 minutes and runner speed varies by a third: keep the suite
  well under it by shrinking tests, never by tuning CI.
- **Batch pushes**, then check `gh run list` until CI is green.

### Evidence and self-review

- Check every step with screenshots or video, and look at each one before
  calling it done. UI is checked in light and dark, at 375 px, and at 130%
  and 200% text.
- Evidence goes in `docs/evidence/<ID>/`; large videos stay out of git.
- Log anything that went wrong in `docs/evidence/lessons.md`.

### Rules that keep parallel work safe

- Run many agents in parallel, each on the right model and effort: Opus for
  hard logic and reviews, Sonnet for features, Haiku for chores.
- Each builder works in its own worktree, checks it starts from main's tip,
  and takes a slot from [`agents.md`](agents.md). Builders read
  [`agent-brief.md`](agent-brief.md).
- Stop only processes you started, by PID or port, never by name.
- `git add` only your own files; check `git status` first.

### Money and privacy

- **R2 and spend:** no agent reads, lists or writes the real R2 bucket
  without the owner's OK for that run. Stay on plans that stop rather than
  bill.
- **No personal data on the server, no contact address, no testers**
  (decisions 67, 68): anything that would add one needs the ICO
  self-assessment re-run first.
- **No owner location in git:** no address, postcode, coordinates or device
  serial in tracked files. Home loops and A15 screenshots stay in the
  git-ignored `pipeline/out/`. `git grep` before committing docs.

### Environment

- **Android builds:**
  `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`
  and `ANDROID_HOME=$HOME/Library/Android/sdk`.
- **The A15:** `adb` is at `~/Library/Android/sdk/platform-tools/adb`; it
  sees the phone only with Auto Blocker off. Test without the owner: keep
  the screen awake with a status-bar tap every 20 s (a key event types into
  text fields), tap only while `app.offlead` has focus (Back can leave the
  app and land taps on the launcher), and drive Chrome through
  `adb forward tcp:9333 localabstract:chrome_devtools_remote` and
  Playwright's `connectOverCDP`. Never change the phone's settings.
- **Wrangler** lives in the worker package:
  `pnpm --filter @offlead/worker exec wrangler …`. Pages deploys run from a
  folder with no `wrangler.toml` (runbook, "Deploy").
