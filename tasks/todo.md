# Offlead release 1: to-do

Open items only, in the same groups as [`plan.md`](plan.md), which has the
detail.

## Final testing (the owner, on a real walk, web app in Chrome)

- [ ] Walk the 3 home loops and pick one; no "Back this way" on the way to
      or from a loop that starts away from the door
- [ ] Way home on a loop
- [ ] Summary Save, and "Save anyway?"
- [ ] Share
- [ ] GPX export (one walk, all walks)
- [ ] "Delete all data" with real walks
- [ ] Tell people

## Blocked on the owner

Nothing at the moment.

## Parked: Android on Play

- [ ] Only if wanted: re-run the ICO self-assessment, then `play-release.md`

## Post-release

- [ ] Buy a domain; point Pages, the Worker and `SITE_URL` at it
- [ ] Move GraphHopper to a hostname on the new domain
- [ ] Automatic deploy and weekly parks refresh (scoped Cloudflare token)
- [x] Dog data on (R2 publish, `DATA_SERVING`), with the owner's OK (2026-10-30)
- [ ] `data-prod` secrets for the daily `r2-usage` check (`CLOUDFLARE_ANALYTICS_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`)
- [ ] Weekly dog-data publish: an upload step that works over 300 MiB (runbook)
- [ ] Delete the Sentry project `properapps/offlead`
- [x] Own postcode lookup instead of postcodes.io (DPIA): area files from OS Code-Point Open on our own Pages site (2026-10-30)
- [ ] Strict loop shape: check loops hidden on live routes
- [ ] UK IPO trademark search; openrouteservice terms
- [ ] Company set-up, if any
- [ ] Release 2 items (SPEC §6), after re-running the ICO self-assessment
