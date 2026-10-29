# D67: "Find a way home" on the phone

Decision 67: the way home is worked out on the phone (core `wayHome`), with no
request to the Worker. With a loop, it snaps the walker to the nearest point on
the loop on screen and follows the loop the shorter way to its start, then on
to where the walk began (back along the walker's own track where it reached the
loop's start, otherwise straight). A straight leg over 150 m is flagged and the
card says so. A free walk retraces the walker's own track, simplified.

Captured with
`EVIDENCE_TASK=D67-wayhome PORT=5176 pnpm exec playwright test e2e/j2-walking.spec.ts e2e/j2-off-route.spec.ts --project=mobile-light`
at 375 × 740 px. The walking screenshots come from one test that switches to
the dark theme with `emulateMedia`. London fixtures only (Clapham Common).

| File | What it shows | Fixed after review |
| --- | --- | --- |
| `way-home-offer-light--mobile-light.png` | Walking screen, about 100 m off the loop a third of the way round: "Back this way" with the offer and its new line "It follows your loop back to the start. We keep recording." | The first capture showed no card: Motion's fade was timed on Playwright's fake clock and stayed at opacity 0. The test now finishes running animations before a screenshot. |
| `way-home-light--mobile-light.png` | After "Find a way home from here", tapped while the page was offline: "Heading home", "560 m to the start, about 8 min", and the way home drawn from the walker's dot, a short connector to the loop, then along the loop. | Zoomed out two steps so more of the way shows. The pale strip on the left is outside the e2e tile fixtures, not the app. |
| `way-home-dark--mobile-light.png` | The same in the dark theme: dark map, `route` line on its dark casing, dark card. | The first dark capture had a blank map: the page was still offline when the theme changed, so the dark tiles failed. The test goes back online first and lets the tiles draw. |
| `j2-offer--mobile-light.png` | `/dev/off-route`: the offer card with the new body line. | none |
| `j2-active--mobile-light.png` | `/dev/off-route`: the active card, "1.2 km to the start, about 17 min. We’re still recording." | none |
| `j2-straight--mobile-light.png` | `/dev/off-route`: the active card with a long straight leg, "About 320 m of it is a straight line, so pick a safe way across." | The text is slightly faded because the dev spec captures during the 200 ms fade-in; the page itself is fine. |

Checks in the walking test: `data-way-home="true"`, the card's text, no
straight-line warning at 100 m off, no request to `/route-home` or the Worker
after the tap, axe clean in the dark theme, and "Back to the loop" restores the
loop.
