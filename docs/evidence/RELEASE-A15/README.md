# Release test on the Samsung A15 (2026-10-29)

Signed release build 1.0.0 (`scripts/release-check.sh` passed: release key, not
debuggable, targetSdk 36, no background location, R8 kept the plugins, APK
2.2 MB), installed on the A15 over USB, plus the web app in Chrome on the same
phone. Driven by `adb` (taps, UI dumps, screenshots) and, for Chrome, by
Playwright over Chrome's USB debugging socket. Font scale 1.3, dark theme.
Location services were **off** for the whole run, so every start used the
postcode of a public landmark (SW1A 1AA). Screenshots stay in the git-ignored
`pipeline/out/release-a15-2026-10-29/` (A15 captures never go in git).

| Check | Result |
| --- | --- |
| Release APK checks | Passed |
| First launch, Walk screen at 1.3× text | Renders, nothing clipped |
| Location permission prompt, then location off | "Location's switched off…" with Open location settings and the postcode field |
| Open location settings | Opens the phone's Location page |
| Postcode search (straight to postcodes.io) | Loops load from the production Worker |
| Swipe between loops, Shuffle | Work; a shuffle can show one loop (strict shape filter) |
| Start walk with location off | **Was** "couldn't start recording… try again"; **fixed**: "Location's switched off" with Open location settings |
| Walks and Stats with no walks | Empty states |
| Export all walks with no walks | "No walks to export yet" |
| Privacy policy | No email address anywhere; **was** a draft with two `[OWNER]` gaps; **fixed**: effective 29 October 2026, no gaps |
| Delete all data | Confirms, wipes, reloads Settings; **was** missing "All your data is deleted."; **fixed** (a render React threw away read and cleared the flag) |
| Web app in Chrome on the A15 | Postcode → loops works; requests: postcodes.io, `/loops` (square), `/park-scores` (square box), `/events`; nothing else |

## Not testable without the owner

These need GPS, a real walk or the owner's settings, so they stay in
`tasks/plan.md` §4: the 40-minute screen-off walk (Checkpoint D) and battery
after it; the home loops; the walk out to a loop and back; way home on a
loop and on a free walk; Summary Save and "Save anyway?"; Share; GPX export of
real walks; TalkBack (an accessibility setting on the phone).
