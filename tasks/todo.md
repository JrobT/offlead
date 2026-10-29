# Offlead release 1: to-do

Open items only, in the same groups as [`plan.md`](plan.md), which has the
detail. Done work is in `docs/audits/` and `docs/reviews/`.

## Blocked on the owner

- [ ] GraphHopper host (Oracle Always Free recommended)
- [ ] Google Play developer account
- [ ] 12+ closed testers
- [ ] ICO fee: decide (the self-assessment says £52 a year from the closed
      test; `privacy.md`, last section)

## Final testing (A15, release build)

- [ ] Checkpoint D: 40-minute screen-off walk
- [ ] Walk the 3 home loops and pick one; no "Back this way" on the way to
      or from a loop that starts away from the door
- [ ] Way home on a loop and on a free walk
- [ ] Postcode search
- [ ] GPX export (one walk, all walks)
- [ ] TalkBack through each journey
- [ ] Location off
- [ ] Summary Save
- [ ] Share
- [ ] Release APK smoke test (after `npx cap sync android`)
- [ ] Battery (`batterystats`)
- [ ] "Delete all data" on the phone
- [ ] Auto Blocker back on

## Release

- [ ] Legal facts: the effective date and the GraphHopper host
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
- [ ] Delete the Sentry project `properapps/offlead`
- [ ] DPIA recommendations (own outcode lookup; re-run for GraphHopper)
- [ ] UK IPO trademark search; openrouteservice terms
- [ ] Company set-up, if any
- [ ] Release 2 items (SPEC §6)
