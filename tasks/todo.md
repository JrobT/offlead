# Offlead release 1: to-do

Open items only, in the same groups as [`plan.md`](plan.md), which has the
detail. Done work is in `docs/audits/` and `docs/reviews/`.

## Blocked on the owner

- [ ] GraphHopper host (Oracle Always Free recommended)

## Final testing (A15, release build)

- [ ] Checkpoint D: 40-minute screen-off walk
- [ ] Walk the 3 home loops and pick one; no "Back this way" on the way to
      or from a loop that starts away from the door
- [ ] Way home on a loop and on a free walk
- [x] Postcode search
- [ ] GPX export (one walk, all walks)
- [ ] TalkBack through each journey
- [x] Location off
- [ ] Summary Save
- [ ] Share
- [x] Release APK smoke test (after `npx cap sync android`)
- [ ] Battery (`batterystats`)
- [ ] "Delete all data" on the phone
- [ ] Auto Blocker back on

## Release

- [x] Effective date in the policy (29 October 2026)
- [ ] Final testing in a phone browser, then tell people
- [ ] (Parked) Android on Play: needs a closed test and a public email, so
      the ICO fee (decision 68)

## Post-release

- [ ] Buy a domain
- [ ] Point Pages, the Worker and `SITE_URL` at it
- [ ] Automatic deploy from GitHub (scoped Cloudflare token)
- [ ] Weekly parks refresh in the dog-data Action (scoped Cloudflare token)
- [ ] Dog data on (R2 publish, `DATA_SERVING`), with the owner's OK
- [ ] Delete the Sentry project `properapps/offlead`
- [ ] DPIA recommendations (own outcode lookup; re-run for GraphHopper)
- [ ] UK IPO trademark search; openrouteservice terms
- [ ] Company set-up, if any
- [ ] Release 2 items (SPEC §6)
