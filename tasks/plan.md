# Offlead release 1: plan

Offlead is Jack Trute's personal dog-walk app, under the made-up trading
name ProperApps, built to gauge interest. This plan lists only what is left.
Decisions are in the [SPEC decision log](../docs/spec/SPEC.md#17-decision-log);
done work is recorded in the audits and reviews below. Open items, as
checkboxes, are in [`todo.md`](todo.md).

**Order:** release a working app on the free addresses first. A domain,
company set-up and automation come after release.

## 1. Status (2026-10-29)

The app is built (SPEC §8) and live on free Cloudflare addresses. The queue
from 2026-10-28 is done (below). What is left is the owner's accounts, final
testing on the A15, the ICO fee decision, and the Play release.

| What    | Where                                                                                                 |
| ------- | ----------------------------------------------------------------------------------------------------- |
| Web app | `https://offlead.pages.dev` (Pages project `offlead`)                                                 |
| Worker  | `https://offlead-worker-production.offlead-worker.workers.dev`                                        |
| D1      | `offlead` (WEUR), migrations 0001–0008 applied                                                        |
| Parks   | All 28,845 GB parks loaded (manifest `919c63ab0a9a3b59`); 0007's backfill done                        |
| R2      | Bucket `offlead-data`, empty; `DATA_SERVING` off. Budget alerts at $0.01, $1 and $10                  |
| Privacy | Decision 67: the server gets only a ~500 m square and a distance bucket; no ids, no IP use, no Sentry |
| Android | Signed release builds work. Upload keystore `~/.android/offlead-upload.jks`, outside the repo         |
| Routing | openrouteservice until a GraphHopper host exists (§3)                                                 |
| Copy    | Signed off automatically (decision 59)                                                                |

**Read these for detail:**

- Operating: [`docs/runbook.md`](../docs/runbook.md) (deploys, kill
  switches, daily caps, parks loading, the day-1 cache check).
- Done work and what each found:
  [accessibility](../docs/audits/accessibility.md),
  [privacy](../docs/audits/privacy.md) (with the ICO fee self-assessment),
  [DPIA](../docs/audits/dpia.md),
  [security](../docs/audits/security.md), [SEO](../docs/audits/seo.md),
  [spend](../docs/audits/spend.md); the reviews of
  [Worker and core](../docs/reviews/2026-10-28-worker-core.md) and
  [walking data](../docs/reviews/2026-10-28-walking-data.md).
- Release: [`docs/play-release.md`](../docs/play-release.md).
- Lessons: [`docs/evidence/lessons.md`](../docs/evidence/lessons.md). Read
  it before starting any task.

## 2. Done on 2026-10-29

All of the queue, each on its own branch, reviewed and merged:

- **No personal data on the server (67):** loops by ~500 m square and
  distance bucket, started on the phone at the point nearest the walker;
  postcode lookup straight to postcodes.io; way home on the phone (a loop
  or, on a free walk, the walker's own track); no install id; no IP use;
  events as plain daily tallies kept 13 months; per-park report cap (20 a
  day); Sentry removed; migration 0008 drops the identifier tables. An
  independent review found the park-scores box and dog-data reads still
  followed the exact position; both now come from the square.
- **Parks:** all loaded; backfill done.
- **Legal:** privacy policy and terms for 67, 51–52 and 60–65; DPIA; Play
  data safety answers; no `[OWNER]` gaps left (dated 29 October 2026; the
  policy says routes come from openrouteservice until it names a GraphHopper
  host, so there is no draft note).
- **GPX export** (55), with the Android FileProvider narrowed (L-8).
- **CI hardening** (56): SHA-pinned actions, no persisted credentials,
  weekly full-history gitleaks, `pnpm audit` at moderate.
- **Strict loop shape** on at 50% road (57). On the synthetic fixtures it
  shows fewer loops (29 → 16); re-check with live router output.
- **Walk data:** `recording` index (58), chunked fix storage (S10), pauses
  replayed after a kill (N6) and timed on the fix clock (N7).
- **Clean-up:** L-6, L-10, L-11, Worker review N5 and N6.

## 3. Blocked on the owner

Accounts and settings only the owner can do.

- **GraphHopper host:** Oracle Always Free is the recommendation.
  Cloudflare Containers need the paid Workers plan (about $5 a month plus
  memory) and would end the free plan's hard stop. The image, weekly build
  and private endpoint are ready (`services/graphhopper/`); deploying waits
  on the host.

## 4. Final testing (with the owner and the A15)

Run on the signed release build. Automated run on 2026-10-29 (location
off, postcode starts): [`docs/evidence/RELEASE-A15/`](../docs/evidence/RELEASE-A15/README.md);
it found and fixed three bugs. What is left needs GPS or a real walk.

- [ ] Checkpoint D: a 40-minute screen-off walk, phone in a pocket, battery
      above 60% at the start and Battery saver off.
- [ ] Walk the 3 home loops and say which is best. Loops now start at the
      point nearest you (decision 67): check the walk out to the loop and
      back home doesn't set off "Back this way".
- [ ] "Find a way home" on a loop and on a free walk (both on the phone).
- [x] Postcode search on the phone (straight to postcodes.io).
- [ ] GPX export of one walk and of all walks, through the share sheet.
- [ ] TalkBack through each journey (accessibility audit, "TalkBack on the
      A15").
- [x] Location off: the "Open location settings" path.
- [ ] Summary: Save, and "Save anyway?" under 5 minutes.
- [ ] Share through the system share sheet.
- [x] Release APK smoke test (`scripts/release-check.sh`).
- [ ] Battery from `batterystats` after the walk.
- [ ] "Delete all data" clears walks, caches and exports (privacy PRIV-04).
      The flow and its "done" line are checked; repeat with real walks.
- [ ] Turn Samsung Auto Blocker back on afterwards.

## 5. Release

Release 1 is the web app at `https://offlead.pages.dev` (decision 68). It
already runs there; releasing means:

1. ~~Fill the effective date in `content.ts`~~ Done: 29 October 2026. The
   GraphHopper line now says it is not in use and that the policy will be
   updated before routing moves to it or any other provider; name its host
   and country then.
   - **No ICO fee (decision 68):** no contact address and no closed test, so
     the operator holds no personal information (`privacy.md`, last
     section). Re-run the self-assessment before adding a contact, testers,
     accounts, analytics, logs or income.
2. Final testing (§4) in a phone browser, then tell people.

**Android on Google Play is parked.** A new personal Play account must run a
closed test (12+ testers, 14 days) before it can publish, and Play shows a
public contact email; both bring back the fee (decision 68). The signed
Android build still works, and `docs/play-release.md` keeps the steps for
later. The web app keeps the screen awake while recording; only the Android
app records with the screen off.

## 6. Post-release

- Buy a domain.
- Point Pages, the Worker and `SITE_URL` (`apps/web/site.config.ts`) at it;
  update the privacy policy URL in Play; the SEO audit's domain list.
- Automatic deploy from GitHub (decision 56). Needs a scoped Cloudflare
  token.
- The weekly parks refresh in the dog-data Action (56). Needs a scoped
  Cloudflare token.
- Dog data: publish to R2 and turn on `DATA_SERVING`, only with the owner's
  OK, after the day-1 cache check (runbook).
- Delete the Sentry project `properapps/offlead` (it still holds a test
  event).
- DPIA recommendations: postcode lookup from our own outcode data instead
  of postcodes.io; re-run the DPIA for GraphHopper, dog data and release 2.
- UK IPO trademark search for "Offlead"; confirm openrouteservice's
  commercial terms (decision 66).
- Any company set-up.
- Release 2 (SPEC §6): accounts with upload of local walks, synced history,
  public walk links, dog data for more countries.

## 7. Working rules

### Gate and pushes

- **Local gate before every commit:** `pnpm lint && pnpm format:check &&
pnpm typecheck && pnpm test && git commit`. Never chain a commit after a
  `;`.
- **e2e once before a push** (`pnpm test:e2e`), not after each merge; gate
  the push on its exit code.
- **Batch pushes**, then check `gh run list` until CI is green.

### Evidence and self-review

- Check every step with screenshots or video, and look at each one before
  calling it done. UI is checked in light and dark, at 375 px, and at 130%
  and 200% text.
- Evidence goes in `docs/evidence/<ID>/`; large videos stay out of git.
- Log anything that went wrong in `docs/evidence/lessons.md`.

### Rules that keep parallel work safe

- Run many agents in parallel, each on the right model and effort: Opus for
  hard logic and reviews, Sonnet for features, Haiku for chores and evidence.
- Each builder works in its own worktree and takes a slot (Vite and Worker
  ports, device locks) from [`agents.md`](agents.md). Builders read
  [`agent-brief.md`](agent-brief.md).
- Stop only processes you started, by PID or port, never by name.
- `git add` only your own files; check `git status` first.

### Money and privacy

- **R2 and spend:** no agent reads, lists or writes the real R2 bucket
  without the owner's OK for that run. Development uses local files or
  Wrangler's local R2. Every read path goes through a cache. Stay on plans
  that stop rather than bill.
- **No owner location in git:** no address, postcode, coordinates or device
  serial in tracked files. Home loops and A15 screenshots stay in the
  git-ignored `pipeline/out/`. `git grep` before committing docs.

### Environment

- **Android builds:**
  `JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`
  and `ANDROID_HOME=$HOME/Library/Android/sdk` (`local.properties` is
  git-ignored).
- **The A15 and adb:** `adb` is at `~/Library/Android/sdk/platform-tools/adb`.
  It sees the A15 only with Auto Blocker off, which may switch itself back on
  after about 30 minutes. The phone must be unlocked with Location on. It runs
  font scale 1.3 and density 480. Run the rig with
  `bash scripts/device-rig.sh` from the repo root.
- **Wrangler** lives in the worker package:
  `pnpm --filter @offlead/worker exec wrangler …`.
- **Pages deploys** run from a folder with no `wrangler.toml` (runbook,
  "Deploy").
