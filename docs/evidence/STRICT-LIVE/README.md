# STRICT-LIVE · What the strict shape bar hides on real routes (decision 57)

**Question.** The fixture measurement (`docs/evidence/STRICT/`) said the strict
bar at 50% road cut loops shown from 29 to 16 on 20 synthetic sets. Does that
hold on real routes from our own GraphHopper, and should the limit stay at 50%?

**Answer: keep 50%. Nothing changed in `scoring.ts`.**

- The bar costs **22 of 157 loops (14%)** on real routes, not the 45% the
  fixtures suggested: 157 loops shown with it off, 135 at 50%, 147 at 60%.
- The loops it hides are poor ones: median **60% road, 18% green, 12% on
  park paths**, against 25% road, 29% green and 25% park path for the loops
  shown.
- Most "fewer than 3 loops" cases have nothing to do with the strict bar. With it
  **off**, 51 of 90 requests (57%) already show fewer than 3 and 23 show none.
  The approved green / out-and-back bar hides 410 of the 658 in-window
  candidates, and the +/-10% window drops 71% of all candidates. The strict bar
  adds 10 requests that lose their 3rd loop and 6 that go to 0.

## Method

- **Candidates**: production Worker `POST /loops` (our GraphHopper), with
  `Origin: https://offlead.pages.dev`. 30 public places x 20, 40 and 60 minutes
  at the default pace (72 m/min), sent as the grid square and
  `targetBucket` the app sends (1,450, 2,900 and 4,400 m). The walker's own
  target (1,440, 2,880 and 4,320 m) is used for scoring, as in the app.
  All 90 requests succeeded. **211 HTTP requests** to the Worker, one at a time,
  at least 1.3 s apart (plus one manual probe), no 429s.
- **As the app loads**: each request is replayed like `useLoops`: the first
  call, then the top-ups (2 for 20 and 40 minutes, 1 for 60) while fewer than 3
  loops pass, sharing one request id and excluding every seed seen. All of a
  request's calls were fetched once, so each setting stops at the call where it
  first shows 3 loops, exactly as the app would.
- **Ranking**: the app's own `rankLoops` (green, roads and places from the
  OpenFreeMap tiles around the square and the loops, start at the square's
  centre), then `pickBest` on the same scored loops at each setting. The shipped
  bar is also checked against `rankLoops`' own picks: **0 mismatches in 90**.
- **Settings**: Off (no strict bar, what `main` did before decision 57);
  Touches only (more than 2 self-touches hidden, roads allowed); 50%, 60% and
  70% road (the same plus the road limit; 50% is the shipped setting).
- Places: Hyde Park Corner, Clapham Common, Hampstead Heath, Greenwich,
  Bristol Harbourside, Bath Abbey, Oxford Carfax, Cambridge Market, York
  Minster, Leeds Briggate, Manchester Piccadilly, Liverpool Pier Head,
  Sheffield Peace Gardens, Nottingham Old Market Square, Birmingham New Street,
  Norwich Market, Exeter Cathedral, Brighton Pier, Cardiff Castle, Swansea
  Marina, Edinburgh Castle, Glasgow George Square, Aberdeen Union Street,
  Inverness Castle, Belfast City Hall, Keswick, Ambleside, Hebden Bridge,
  Totnes, Ludlow. All public landmarks; no one's home.

## Loops shown per request (90 requests, as the app loads)

| Setting | Loops shown | 3 loops | 2 | 1 | 0 | Requests with 3 | Mean per request |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Off | 157 | 39 | 12 | 16 | 23 | 43% | 1.74 |
| Touches only | 153 | 36 | 14 | 17 | 23 | 40% | 1.70 |
| **50% road (now)** | **135** | **29** | **16** | **16** | **29** | **32%** | **1.50** |
| 60% road | 147 | 35 | 13 | 16 | 26 | 39% | 1.63 |
| 70% road | 149 | 35 | 14 | 16 | 25 | 39% | 1.66 |

First call only (8 candidates, no top-ups), for comparison:

| Setting | Loops shown | 3 loops | 2 | 1 | 0 | Mean per request |
| --- | --- | --- | --- | --- | --- | --- |
| Off | 101 | 14 | 16 | 27 | 33 | 1.12 |
| Touches only | 98 | 13 | 16 | 27 | 34 | 1.09 |
| 50% road (now) | 84 | 11 | 14 | 23 | 42 | 0.93 |
| 60% road | 93 | 12 | 16 | 25 | 37 | 1.03 |
| 70% road | 95 | 12 | 17 | 25 | 36 | 1.06 |

Requests that lose at least one loop against "off": 17 at 50%, 9 at 60%,
7 at 70%. Requests with fewer than 3 loops: 51 off, 61 at 50%, 55 at 60%.

## What was hidden, and why

Hidden as in-window loops that cleared the green and out-and-back bar, counted
in each request's pool when that setting stopped asking:

| Setting | Hidden as `mostly_roads` | Hidden as `messy_shape` |
| --- | --- | --- |
| Off | 0 | 0 |
| Touches only | 0 | 11 |
| 50% road (now) | 40 | 12 |
| 60% road | 18 | 11 |
| 70% road | 10 | 11 |

Funnel at the shipped bar (every candidate in each request's final pool):

| Stage | Loops |
| --- | --- |
| Candidates | 2,294 |
| Out of the +/-10% window | 1,636 (71%) |
| In the window | 658 |
| Hidden: below the green / out-and-back bar | 410 |
| Hidden: `messy_shape` (over 2 self-touches) | 12 |
| Hidden: `mostly_roads` (over 50% road) | 40 |
| Shown | 135 |
| Passed every bar, not shown (near-duplicate or outranked) | 61 |

Median shares, shown versus hidden at 50% (in-window loops past the green bar):

| Group | Loops | Median green | Median road | Median park path | Median retraced | Median self-touches |
| --- | --- | --- | --- | --- | --- | --- |
| Shown | 135 | 0.29 | 0.25 | 0.25 | 0.00 | 0 |
| Hidden: `mostly_roads` | 40 | 0.18 | 0.60 | 0.12 | 0.00 | 0 |
| Hidden: `messy_shape` | 12 | 0.52 | 0.19 | 0.48 | 0.07 | 3 |
| Not shown: duplicate or outranked | 61 | 0.24 | 0.26 | 0.18 | 0.00 | 0 |

Median green, road and park-path share of the loops shown, by setting (the
"median green/road share of shown loops" asked for):

| Setting | Loops | Median green | Median road | Median park path |
| --- | --- | --- | --- | --- |
| Off | 157 | 0.27 | 0.27 | 0.22 |
| Touches only | 153 | 0.27 | 0.27 | 0.23 |
| 50% road (now) | 135 | 0.29 | 0.25 | 0.25 |
| 60% road | 147 | 0.28 | 0.27 | 0.24 |
| 70% road | 149 | 0.28 | 0.27 | 0.23 |

Road share of every in-window loop that cleared the green bar (247 with way
kinds):

| Road share | Loops | Share | Median green | Median park path |
| --- | --- | --- | --- | --- |
| 0-30% | 128 | 52% | 0.31 | 0.26 |
| 30-40% | 51 | 21% | 0.26 | 0.20 |
| 40-50% | 28 | 11% | 0.21 | 0.15 |
| 50-60% | 21 | 8% | 0.21 | 0.16 |
| 60-70% | 10 | 4% | 0.20 | 0.11 |
| 70-80% | 5 | 2% | 0.18 | 0.00 |
| 80-100% | 5 | 2% | 0.11 | 0.02 |

Of the 40 loops hidden at 50%: 20 are at 50-60% road, 10 at 60-70%, 10 above
70%. Only the 50-60% band is arguably reasonable (median green 0.21, park path
0.16, much like the 40-50% band that is kept). Going to 60% would win back
those 20 loops in the pools measured, worth 12 more loops shown (147 vs 135).

`messy_shape` fires on 12 loops (it never did on the fixtures). They are the
greenest hidden loops (median 52% green, 48% park path), loops that cross
themselves 3 or more times. It costs 4 loops shown
(Touches only 153 vs Off 157), independent of the road limit.

## By target and by kind of place (mean loops per request)

| Target | Off | 50% | 60% | 70% | Requests under 3 at 50% |
| --- | --- | --- | --- | --- | --- |
| 20 min | 1.33 | 1.23 | 1.27 | 1.27 | 21 of 30 |
| 40 min | 2.13 | 1.87 | 2.03 | 2.07 | 17 of 30 |
| 60 min | 1.77 | 1.40 | 1.60 | 1.63 | 23 of 30 |

| Kind (requests) | Off | 50% | 60% | 70% |
| --- | --- | --- | --- | --- |
| City centre (57) | 1.74 | 1.61 | 1.68 | 1.70 |
| Suburb (6) | 2.50 | 2.00 | 2.33 | 2.33 |
| Park (3) | 3.00 | 3.00 | 3.00 | 3.00 |
| Seaside (6) | 0.67 | 0.67 | 0.67 | 0.67 |
| Village (9) | 2.11 | 1.89 | 1.89 | 1.89 |
| Market town (9: Totnes, Ludlow, Inverness) | 1.22 | **0.11** | 0.78 | 0.89 |

The strict bar's damage is concentrated in three market towns: Totnes, Ludlow
and Inverness lose almost everything at 50% (Ludlow 40 min 2 to 0, Inverness
40 min 2 to 0, Totnes 40 min 3 to 1). Those hidden loops are not
reasonable ones either: median 64% road, 11% green and 4% park path, i.e.
streets through town with a sliver of green. Showing nothing there is the
bar working as decided. These towns need a better route source (parks and
paths GraphHopper doesn't find), not a looser bar.

Requests with no loops even with the bar off: 23 of 90, nearly all city centres
(Cambridge, Leeds, Manchester, Liverpool, Nottingham, Birmingham, Norwich,
Brighton, Aberdeen, at one or more of the three lengths), where no routed loop is 15% green or
10% for short walks. Per-request values: `summary-per-request.csv`.

## Recommendation

**Keep 50%.** The data does not meet the bar for a change ("50% leaves many
requests with fewer than 3 loops while the hidden loops are reasonable"):

1. Fewer than 3 loops is the norm with or without it (57% of requests off, 68%
   at 50%). The strict bar adds a smaller share: 10 requests lose their 3rd
   loop and 6 more show none. The cause of the shortfall is the green bar and
   the window, not the road limit.
2. The 40 loops it hides are mostly poor: median 60% road and 18% green (11%
   green in the market towns). Only the 50-60% band (20 of the 40) looks
   arguable; the 60% setting, which shows most of them, lifts loops per request
   from 1.50 to 1.63.
3. The fixture figure (29 to 16) overstated the effect; on real routes it is
   157 to 135.

If the owner wants more loops from the strict bar, the evidence-backed move is
**60%** (recovers 12 of the 22 lost loops and 6 requests' 3rd loop for the loss
of 18 loops that are 60-100% road), not turning it off: "off" gains only 10
loops over 60% and brings back road-heavy loops. A larger lever is outside this
task: the approved green / out-and-back bar and the +/-10% window decide far
more of the shortfall than the strict bar does.

Caveats: 90 requests from 30 spots, mostly city centres (the suburbs and parks measured show 2.0 to 3.0 loops per request); a
pool is 8 to 24 candidates, so the counts move with the router's seeds;
OpenFreeMap tiles gave the green and roads, as in the app; no dog-data
(PMTiles pins and green) was loaded, which would only add green.

## Reproduce

```
pnpm --filter @offlead/pipeline exec tsx spikes/strict-live.ts        # calls the Worker (about 210 requests), saves raw responses to pipeline/out/strict-live/
pnpm --filter @offlead/pipeline exec tsx spikes/strict-live.ts --offline-worker   # re-analyse the saved responses
pnpm --filter @offlead/pipeline exec tsx spikes/strict-live-report.ts             # the tables above
```

Files: `summary-per-request.csv` (one row per place and target: candidates,
in-window, loops shown per setting for the app's load and for the first call,
calls used, hidden counts, medians; place names and counts only).
