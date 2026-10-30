# Offlead release 1: plan

Offlead is Jack Trute's personal dog-walk app, under the made-up trading
name ProperApps, built to gauge interest. This plan lists only what is left.
Decisions are in the [SPEC decision log](../docs/spec/SPEC.md#17-decision-log);
done work is in the audits, reviews and `docs/evidence/`. Open items, as
checkboxes, are in [`todo.md`](todo.md).

## 1. Status (2026-10-29)

The app is built (SPEC §8) and live. Release 1 is the web app (decision 68).
Everything that can be done without a real walk is done, including an
automated release test on the A15
([record](../docs/evidence/RELEASE-A15/README.md)).

| What    | Where                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------- |
| Web app | `https://offlead.pages.dev` (Pages project `offlead`); policy effective 29 October 2026                               |
| Worker  | `https://offlead-worker-production.offlead-worker.workers.dev`                                                        |
| D1      | `offlead` (WEUR), migrations 0001–0008 applied; all 28,845 GB parks loaded                                            |
| R2      | Dog data live (2026-10-30): GB pins and green in `offlead-data`, `DATA_SERVING` on; budget alerts, daily usage check  |
| Privacy | The server gets only a ~500 m square and a distance bucket (decision 67); no contact address, no ICO fee (68)         |
| Android | Signed release build passes `scripts/release-check.sh`; Play is parked (§4). Keystore `~/.android/offlead-upload.jks` |
| Routing | Our GraphHopper on Oracle Always Free, UK London (decision 69); openrouteservice is the fallback                      |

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

## 3. Blocked on the owner

Nothing at the moment.

## 4. Parked: Android on Google Play

A new personal Play account must run a closed test (12+ testers, 14 days)
and show a public contact email, and both bring back the ICO fee (decision
68). If the owner wants Play later: re-run the ICO self-assessment, then
follow [`docs/play-release.md`](../docs/play-release.md). Android-only checks
then: the 40-minute screen-off walk (Checkpoint D), battery from
`batterystats`, way home on a free walk, the share sheet, TalkBack through
each journey, and Samsung Auto Blocker back on afterwards. Run
`npx cap sync android` before any release build.

## 5. Post-release

- Buy a domain; point Pages, the Worker and `SITE_URL`
  (`apps/web/site.config.ts`) at it; update the SEO audit's domain list.
- Move GraphHopper to a hostname on the new domain (replacing its
  `<ip>.sslip.io` name): steps in `services/graphhopper/README.md`.
- Automatic deploy (`deploy.yml`, after CI passes on `main`) and the weekly
  parks refresh (`dog-data.yml`, job `parks`), decision 56: **done, pending
  the owner's tokens.** First the owner decides on GitHub Pro (environment
  secrets need it for a private repo), then creates the tokens and sets the
  secrets: runbook, "Automatic deploys".
- ~~Dog data: publish to R2 and turn on `DATA_SERVING`~~ Done 2026-10-30
  with the owner's OK (spend audit, "R2 is live"). The weekly Action now
  uploads with `publish-data.ts` (in parts), so it can take the green file;
  it stays off until the owner sets its token. The daily `r2-usage` job
  needs its analytics token in `data-prod` (same runbook section).
- Delete the Sentry project `properapps/offlead` (it holds one test event).
- DPIA recommendation: postcode lookup from our own outcode data instead of
  postcodes.io.
- Strict loop shape (57): check how many loops it hides on live routes (the
  synthetic fixtures went from 29 to 16).
- UK IPO trademark search for "Offlead"; confirm openrouteservice's
  commercial terms (decision 66).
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
