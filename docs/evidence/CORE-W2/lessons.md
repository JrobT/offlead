# CORE-W2 lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| My first synthetic GPS track used 1.5 m white noise per fix. The founder's real walk has about 0.2 m of fix-to-fix jitter; its error is smooth drift plus sudden jumps. | Measure the real noise (second differences, jump sizes and durations) before writing a synthetic generator. |
| A position-only Kalman filter lagged up to ~13 m behind a walker at 15 m accuracy and cut corners. | Smooth walking tracks with a constant-velocity model. |
| **The first round's "within 2%" was circular.** The synthetic walks had only the jump-out, hold, jump-back excursions the undo was designed to catch, so the undo looked perfect. The reviewer's dog detour (260 m) came out at 201–239 m, because a spike on the way back looked like a jump back and erased the detour. | Test a fault-specific fix against the faults it should *not* touch: genuine detours, U-turns, bursts, drift, gaps. Generate the evidence with a committed script, and report every family, weak ones included. |
| An irreversible-looking decision (undo 30 s of track) was made on one fix. | Confirm a jump back with several agreeing fixes, away from where the jump came from, before acting. Prefer missing an excursion to erasing a real walk. |
| A "stretch of the line" window ±(10 m + half the walked distance) hid excursions that jump along the direction of travel. | Keep geometric tolerances narrow, and test the fault in every direction (along and across the track). |
| A single saved checkpoint, left over from a harmless turn, blocked the one an excursion needed. | Keep a few checkpoints (newest checked first) and clear them when the walker is plainly back on the line. |
| The 5 m minimum step cut the tip off short out-and-back detours (2 × up to 5 m each). | Keep turning points (> 90°) even under the minimum step, but only while moving, or jitter at rest becomes distance. |
| A walker going the "wrong" way round was rejoined at 99% and auto-ended at the start; joining mid-loop jumped to 37%. | Locate and choose a direction before tracking; re-start the loop where the walker joins it; gate auto-end on distance actually walked as well as on progress. |
| A backlog of fixes delivered at once replayed every haptic in it. | State machines driven by fix time also need "now": advance on stale fixes, but surface only what the walker should be told now. |
| Standing still with drifting fixes kept adding points whenever the 20 s speed poked over the threshold. | Use hysteresis for "still": stay still until clearly away from the stop's centre and moving. |
| The plan said the founder walks ~6.8 km/h (4.9 km). The filter puts the same walk at about 4 km and 5.5–6 km/h. | Treat pace and distance figures from one walk as estimates until checked against a route of known length. |
| Prettier wrapped an inline code span across lines in the plan. | Keep inline code in Markdown short, and check the diff after formatting. |
| ` ` escapes written into source became literal no-break spaces. | After writing files with escapes, grep for `\xa0` and other invisible characters. |
| A float loop (`f += 0.02` up to 1) skipped its last step. | Loop over integers and divide. |
