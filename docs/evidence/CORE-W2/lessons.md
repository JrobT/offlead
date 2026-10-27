# CORE-W2 lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| My first synthetic GPS track used 1.5 m white noise per fix. The founder's real walk has about 0.2 m of fix-to-fix jitter (the chipset already filters); its error is smooth drift plus sudden jumps. Tuning against the harsh noise made the filter over-smooth real walks. | Measure the real noise (second differences, jump sizes and durations) before writing a synthetic generator, and keep the measured shape as the default. |
| A position-only Kalman filter lagged up to ~13 m behind a walker at 15 m accuracy and cut corners: 3.69 km on the real walk, against 4.0 km with a constant-velocity model that has no lag at a steady pace. | Smooth walking tracks with a constant-velocity model; a position-only filter is only for standing still. |
| A speed gate alone counts every multipath excursion twice: once enough time has passed, the off fixes are "reachable" at 15 km/h. Excursions were the biggest error (5–16%). | Detect the signature (a jump out, a hold, a jump back towards where the walker was heading) and undo the fixes in between. |
| The excursion undo first fired on a normal 18 m step after a 9 s fix gap, against a 50-second-old prediction, rolling back 45 good fixes on a city-block walk. | A "jump back" must itself be fast (over 15 km/h, ignoring accuracy) and at least 5 m. Keep a no-faults test with sharp turns and gaps, asserting almost nothing is undone. |
| A stack of checkpoints filled with in-excursion states and pushed out the one that mattered; worse than a single checkpoint. | Save state only at the start of something suspicious, and keep one. |
| Progress used the windowed projection even when the walker was 150 m off the loop, so the hint walked forward along the window each fix and progress crept on its own. | While off the loop, hold progress; only move after a confirmed rejoin. |
| The plan says the founder walks ~6.8 km/h (4.9 km). The filter puts the same walk at 3.96 km and 5.6 km/h, and 15 minutes of it is in stretches the 20 m gate drops entirely. | Treat pace and distance figures from one walk as estimates until checked against a route of known length. |
| ` ` escapes written into source ended up as literal no-break spaces; ESLint caught one inside a regex. | After writing files with escapes, grep for `\xa0` and other invisible characters. |
| `for (f = 0; f <= 1; f += 0.02)` skipped `f = 1` (float accumulation) and made a passing feature look broken. | Loop over integers and divide. |
