# Checkpoint C: J1 works end to end (2026-10-28)

**Question:** on the founder's own phone, from home, does choosing a goal
give real loops worth walking, in 3 taps, quickly?

**How it ran:** `bash scripts/device-rig.sh` started GraphHopper (the
founder-area graph, git-ignored) and the Worker on the Mac, linked the A15
with `adb reverse`, and installed a debug build. Taps went through `adb`;
timings and states were read from the app's WebView over CDP. Screenshots
show the founder's area, so they stay in the git-ignored
`pipeline/out/checkpoint-c/`; this page has no locations.

**Phone:** Samsung Galaxy A15 5G, Android 16, font scale 1.3, density 480,
dark theme by default.

## Result: J1 works; 10 fixes before Checkpoint D

| Check                                    | Result                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| Real goal → real loops                   | ✅ 40 min gave 3 loops, 2.7–2.9 km, named after the parks they pass      |
| Swipe → map flies and draws              | ✅                                                                       |
| 3 taps to Start walk                     | ✅ chip, card, Start walk; the walking placeholder had the chosen loop   |
| Time to cards (target p90 < 10 s)        | ✅ 1.2–5.0 s over 7 successful loads (p90 about 5 s); shuffles 0.4–2.3 s |
| Short walks                              | ⚠️ 20 min gave 2 loops (partial) both times                              |
| Rate limit                               | ⚠️ 5 of 17 rapid tries hit "Busy morning"                                |
| Founder: "considered, not nearest park"? | ⏳ pending                                                               |

Timings, from tapping a chip to the loops state:

| Try | Goal         | State       | Time to state |  Shuffle |
| --: | ------------ | ----------- | ------------: | -------: |
|   1 | 40 min       | ready (3)   |      1,990 ms | 1,002 ms |
|   2 | 20 min       | partial (2) |      4,991 ms | 2,342 ms |
|   3 | 60 min       | ready (3)   |      2,016 ms |     busy |
|   4 | 40 min       | ready (3)   |      1,188 ms |   405 ms |
|   5 | 20 min       | partial (2) |      1,711 ms |   602 ms |
|   6 | 60 min       | ready (3)   |      1,376 ms |     busy |
| 7–9 | 40/20/60 min | busy        |             – |        – |
|  10 | 40 min       | ready (3)   |      1,337 ms |   354 ms |

Tries were about 10 s apart, each with a shuffle, which is faster than real
use but shows how quickly the 9-a-minute limit bites (C7).

## Found on the phone

The full list, with the change to make for each, is in `tasks/plan.md`
("Fixes from Checkpoints B and C"):

- **C1** the loop card doesn't fit the half sheet at the phone's text size;
  the badges are hidden.
- **C2** the first loop isn't framed above the sheet.
- **C3** the map credits cover the route and Back.
- **C4** no way to re-centre after panning.
- **C5** Location off on the phone reads as "you refused".
- **C6** short loops at home: 2, not 3.
- **C7** the rate limit bites in normal brisk use.
- **C8** loop shapes (a tail, small lollipops, a road circuit round a green)
  wait for the founder's review.
- **C9** dev pages ignore safe-area insets.
- **C10** the goal heading takes 3 lines at 130% text.

## Also checked (Checkpoint B on the phone)

- Light and dark both look right on `/dev/ui` and the loops screen.
- Map pan: 60 fps average, p95 frame 16.8 ms, no frame over 33 ms.
