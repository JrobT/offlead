# Offlead release 1: to-do

Open items only, in the same groups as [`plan.md`](plan.md), which has the
detail. Done work is in `docs/audits/` and `docs/reviews/`.

## Unblocked, queued (start when the owner says go)

- [ ] Sentry IP fix (merged in `50accde`): redeploy Pages if the live build
      predates it
- [ ] Parks: last 8 batches, then 0007's backfill (after 00:00 UTC)
- [ ] `/privacy`: contact `jacktrute@gmail.com`; counters kept 13 months,
      deleted by the cron (decisions 51, 52)
- [ ] Sentry native crash reports on, with a Java coordinate scrubber (53)
- [ ] GPX export of a walk and of all walks (55)
- [ ] CI security hardening: SHA-pinned actions, `persist-credentials:
false`, weekly full-history gitleaks, audit at `moderate` (56)
- [ ] Strict loop-shape filter on, road limit 50% (57)
- [ ] Dexie index on `walks.recording` (58)
- [ ] Clean-up (low priority): open low security findings, Worker review
      N5/N6, chunked fix storage, walking review N6/N7

## Blocked on the owner

- [ ] GraphHopper host (Oracle Always Free recommended)
- [ ] Google Play developer account
- [ ] 12+ closed testers
- [ ] UK IPO trademark search for "Offlead"
- [ ] Confirm openrouteservice's commercial terms
- [ ] Sentry: "Prevent Storing of IP Addresses" on

## Final testing (A15, release build)

- [ ] Checkpoint D: 40-minute screen-off walk
- [ ] Walk the 3 home loops and pick one
- [ ] TalkBack through each journey
- [ ] Location off
- [ ] Summary Save
- [ ] Share
- [ ] Release APK smoke test
- [ ] Battery (`batterystats`)
- [ ] "Delete all data" on the phone
- [ ] Auto Blocker back on

## Release

- [ ] Legal facts in the policy (`[OWNER: …]` gaps, `privacy.md` §8)
- [ ] Play internal track
- [ ] 14-day closed test
- [ ] Production, staged rollout at 20%

## Post-release

- [ ] Buy a domain
- [ ] Move the contact email to it
- [ ] Point Pages, the Worker and `SITE_URL` at it
- [ ] Automatic deploy from GitHub (scoped Cloudflare token)
- [ ] Weekly parks refresh in the dog-data Action (scoped Cloudflare token)
- [ ] Dog data on (R2 publish, `DATA_SERVING`), with the owner's OK
- [ ] Company set-up, if any
- [ ] Release 2 items (SPEC §6)
