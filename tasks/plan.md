# Offlead release 1: plan

Offlead is Jack Trute's personal dog-walk app, under the made-up trading
name ProperApps, built to gauge interest. This plan lists only what is left.
Decisions are in the [SPEC decision log](../docs/spec/SPEC.md#17-decision-log);
done work is recorded in the audits and reviews below. Open items, as
checkboxes, are in [`todo.md`](todo.md).

**Order:** release a working app on the free addresses first. A domain,
company set-up and automation come after release.

## 1. Status (2026-10-28)

The app is built (SPEC §8) and live on free Cloudflare addresses. What is
left is the queued work below, the owner's accounts, final testing on the
A15, and the Play release.

| What    | Where                                                                                                                                                                                                                                                                                                |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web app | `https://offlead.pages.dev` (Pages project `offlead`)                                                                                                                                                                                                                                                |
| Worker  | `https://offlead-worker-production.offlead-worker.workers.dev`                                                                                                                                                                                                                                       |
| D1      | `offlead` (WEUR), migrations 0001–0007 applied                                                                                                                                                                                                                                                       |
| Parks   | 25,000 of 28,845 GB parks loaded                                                                                                                                                                                                                                                                     |
| R2      | Bucket `offlead-data`, empty; `DATA_SERVING` off. Budget alerts at $0.01, $1 and $10                                                                                                                                                                                                                 |
| Sentry  | Project `properapps/offlead` (EU, `de.sentry.io`). DSN in the git-ignored `apps/web/.env.production.local`; the key is limited to 60 events an hour. Verified live 2026-10-28: no coordinates, IP, user or location stored (the app sends a placeholder IP; "Prevent Storing of IP Addresses" is on) |
| Android | Signed release builds work. Upload keystore `~/.android/offlead-upload.jks`, outside the repo                                                                                                                                                                                                        |
| Routing | openrouteservice until a GraphHopper host exists (§3)                                                                                                                                                                                                                                                |
| Copy    | Signed off automatically (decision 59); sensible defaults are decided by the builder (decisions 51–59)                                                                                                                                                                                               |

**Read these for detail:**

- Operating: [`docs/runbook.md`](../docs/runbook.md) (deploys, kill
  switches, daily caps, parks loading, the day-1 cache check).
- Done work and what each found:
  [accessibility](../docs/audits/accessibility.md),
  [privacy](../docs/audits/privacy.md),
  [security](../docs/audits/security.md), [SEO](../docs/audits/seo.md),
  [spend](../docs/audits/spend.md); the reviews of
  [Worker and core](../docs/reviews/2026-10-28-worker-core.md) and
  [walking data](../docs/reviews/2026-10-28-walking-data.md).
- Release: [`docs/play-release.md`](../docs/play-release.md).
- Lessons: [`docs/evidence/lessons.md`](../docs/evidence/lessons.md). Read
  it before starting any task.

## 2. Unblocked, queued

Decided, but not started until the owner says go. Decision numbers are from
the SPEC.

1. **No personal data on the server** (decision 67), so the operator
   processes no personal data and the ICO fee should not apply. Do this
   first; it changes several items below.
   - **Loops by area:** the app sends only its ~500 m grid square, never
     its position; the Worker returns loops for the square (cacheable per
     square); the app starts each loop at its point nearest the walker.
   - **Postcode lookup** straight from the app to postcodes.io; remove the
     Worker's `/geocode`.
   - **"Find a way home"** on the phone, using the loop on screen; remove
     `/route-home`.
   - **No identifiers:** drop `installHash` from every request; counters
     become plain daily tallies; off-lead reports carry no install hash or
     IP guard (the app stops a second report on the same park in a day).
   - **No IP use in our code:** remove per-address shares and guards; keep
     the global daily caps and kill switches (abuse costs availability,
     never money).
   - **Sentry off** (supersedes decision 53); remove the DSN from builds.
   - Update the privacy policy, data safety answers and audits to match.
   - Before release, run the ICO's data protection fee self-assessment and
     record the answer in `docs/audits/privacy.md`.
2. **Parks:** the last 8 batches, then 0007's position backfill once more.
   Both run after 00:00 UTC (runbook, "Loading parks" and "Load parks into
   the production D1").
3. **`/privacy`:** contact `jacktrute@gmail.com` (51); the plain daily
   counters kept 13 months, with the daily cron deleting older ones (52).
   Remove the matching `[OWNER: …]` notes in
   `apps/web/src/legal/content.ts`.
4. **GPX export** of one walk, and of all walks from Settings (55).
5. **CI security hardening** (56): pin actions to SHAs, `persist-credentials:
false`, a weekly full-history gitleaks run, `pnpm audit` at `moderate`
   (security audit C-1 to C-4).
6. **Strict loop-shape filter on**, road limit 50% (57):
   `PickOptions.strictShape`.
7. **Dexie index on `walks.recording`** (58), with a schema version bump
   (walking review S11).
8. **Low-priority clean-up:**
   - the open low security findings (L-6, L-8, L-10's `_headers` check,
     L-11; L-5 is item 6, L-9 is accepted);
   - Worker review nits N5 and N6 (deferred because both change
     behaviour; skip any that item 1 removes);
   - chunked fix storage (walking review S10);
   - walking review N6's remainder and N7.
9. **Legal finalisation** (decisions 60–65, 67): with item 1 in place, the
   lawful bases shrink to the phone and plain tallies; apply the 13+ UK
   audience, the counters notice, the transfer wording and the plain
   liability paragraph to `apps/web/src/legal/content.ts`; write
   `docs/audits/dpia.md`; resolve the `[OWNER: …]` gaps except the
   effective date and the GraphHopper host.

## 3. Blocked on the owner

Accounts and settings only the owner can do.

- **GraphHopper host:** Oracle Always Free is the recommendation.
  Cloudflare Containers need the paid Workers plan (about $5 a month plus
  memory) and would end the free plan's hard stop. The image, weekly build
  and private endpoint are ready (`services/graphhopper/`); deploying waits
  on the host.
- **Google Play developer account** and **12+ closed testers**. The account's
  identity checks take days. The Play Console choices are in
  `play-release.md` §13.

## 4. Final testing (with the owner and the A15)

Run on the signed release build, through the device rig where useful.

- [ ] Checkpoint D: a 40-minute screen-off walk, phone in a pocket, battery
      above 60% at the start and Battery saver off.
- [ ] Walk the 3 home loops and say which is best.
- [ ] TalkBack through each journey (accessibility audit, "TalkBack on the
      A15").
- [ ] Location off: the "Open location settings" path.
- [ ] Summary: Save, and "Save anyway?" under 5 minutes.
- [ ] Share through the system share sheet.
- [ ] Release APK smoke test (`scripts/release-check.sh`).
- [ ] Battery from `batterystats` after the walk.
- [ ] "Delete all data" clears walks, caches and exports (privacy PRIV-04).
- [ ] Turn Samsung Auto Blocker back on afterwards.

## 5. Release

Follow [`docs/play-release.md`](../docs/play-release.md).

1. Before the first public release, fill the legal facts that only the
   owner has: the effective date and the other `[OWNER: …]` gaps in
   `content.ts`, and the owner items in `privacy.md` §8.
2. Upload to the Play **internal track**.
3. **Closed test:** 12+ testers for 14 consecutive days.
4. Apply for production; **staged rollout at 20%**, then 100%.

## 6. Post-release

- Buy a domain.
- Move the contact email (decision 51) to an address on it.
- Point Pages, the Worker and `SITE_URL` (`apps/web/site.config.ts`) at it;
  update the privacy policy URL in Play; the SEO audit's domain list.
- Automatic deploy from GitHub (decision 56). Needs a scoped Cloudflare
  token.
- The weekly parks refresh in the dog-data Action (56). Needs a scoped
  Cloudflare token.
- Dog data: publish to R2 and turn on `DATA_SERVING`, only with the owner's
  OK, after the day-1 cache check (runbook).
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
