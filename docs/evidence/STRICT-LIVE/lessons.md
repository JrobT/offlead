# STRICT-LIVE lessons

| Date | Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- | --- |
| 2026-10-30 | STRICT-LIVE | The fixture measurement (29 to 16 loops, 20 synthetic sets) overstated the strict bar's cost: on real GraphHopper routes it was 157 to 135. Fixtures had one shared pool of 6 and no top-ups, so every hidden loop mattered. | Measure a filter on the real source, through the app's own load path (first call plus top-ups), before judging it. |
| 2026-10-30 | STRICT-LIVE | Most "fewer than 3 loops" cases come from the green / out-and-back bar (410 of 658 in-window loops) and the +/-10% window (71% of candidates), not from the strict bar. With everything off, 57% of requests still show fewer than 3. | When a request shows few loops, count the funnel stage by stage before blaming the newest filter. |
| 2026-10-30 | STRICT-LIVE | Saving every Worker response to the ignored `pipeline/out/` and fetching a request's maximum top-ups once let five settings be replayed exactly (each stops where it first shows 3) for 211 requests. | Fetch once, save raw, replay offline; never re-hit a shared-quota endpoint to change an analysis. |
