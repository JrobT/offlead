# Checkpoint B: foundation (2026-10-27, phone checks 2026-10-28)

**Question:** is the foundation (design system, app shell, map, share cards,
plus the routing and walk-logic groundwork) right before we build the
journeys (W3 onwards)?

## Status

- ✅ Built, reviewed and merged on `main`. See the W2 table below.
- ✅ **On the A15 (2026-10-28):** `/dev/ui` and the loops map look right in
  light and dark. **Map pan: 60 fps average, p95 frame 16.8 ms, no frame
  over 33 ms** with real touches (target ≥ 50 fps).
- ⏭️ **Founder look review: skipped by the founder** (2026-10-27), to go
  straight to Checkpoint C.
- ✅ GraphHopper tuning towards the founder's own route: merged
  (`docs/evidence/ROUTER/`, `GH-WIRE/`, `GH-CAL/`).
- Found on the phone: dev pages ignore safe-area insets (C9 in
  `tasks/plan.md`).

## What W2 delivered

| Work             | Result                                                                                                                                                                                                                                                          | Evidence                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| T6 design system | Tokens (light and dark), fonts, Button, Chip, Segmented, Badge with every state; axe clean                                                                                                                                                                      | `docs/evidence/T06/`                                |
| T7 app shell     | Walk, Walks and Stats tabs plus Settings; theme with no flash and a forced override; Android edge-to-edge; back at the root sends the app to the background (hot resume); dev-page registry kept out of production (tested); settings load can't hang           | `docs/evidence/T07/`                                |
| T8 map           | Forked OpenFreeMap light and dark styles; route contrast 4.3 / 5.1 vs park, 3.7 vs wood, 4.4 / 5.0 vs water; route draw 1.2–2.0 s (instant with reduced motion); walked vs remaining readable at a glance, with a position dot; safe failover; a host allowlist | `docs/evidence/T08/`                                |
| T17 share cards  | 1080×1920, 3 layouts × graphic and photo, plus a transparent sticker; **route ends trimmed by 200 m and no start dot (decision 46)**; photos downscaled and EXIF-corrected                                                                                      | `docs/evidence/T17/`, `apps/web/e2e/share-goldens/` |
| Core walk logic  | GPS filter (detour-safe, bridges long gaps); progress (handles the wrong way and mid-loop starts); off-route (burst-safe); summary, stats (Europe/London), pace (elapsed, ≥ 3 walks), units, UUIDv7                                                             | `docs/evidence/CORE-W2/`                            |
| Worker           | GraphHopper first (`foot_green`), ORS fallback (calibrated, capped); `/geocode` (postcodes.io); `/route-home`; `/reports` (parks table, HMAC privacy, 90-day retention); `/events`; D1 limits that fail closed; GB bounding box                                 | `docs/evidence/WORKER-W2/`                          |
| Router spike     | GraphHopper chosen (decision 45): fair comparison, a roundness floor of about 0.12                                                                                                                                                                              | `docs/evidence/ROUTER/`                             |
| Scoring          | Retrace in any direction, self-touches, spur trimming, path, road and park-path shares                                                                                                                                                                          | `docs/evidence/SCORING/`                            |

**Quality:**

- 1,094 unit tests;
- 304 e2e tests (271 pass, 33 expected skips);
- shell 115 KB gzip (budget 150 KB);
- every branch had an Opus code review, plus Sonnet visual reviews for UI
  and an Opus security audit for the Worker, with all must-fixes made.

## Decisions made during W2 (SPEC §17)

- **45:** self-hosted GraphHopper; ORS as the fallback.
- **46:** share cards trim the route's first and last 200 m.
- **42 (refined):** retrace measured in any direction, after spur trimming.
- **DESIGN.md:**
  - dark-theme hovers lighten;
  - the `segment-thumb` token;
  - the while-walking route rule (remaining loop 45% / 3 px, plus a
    position dot).

## Known gaps carried forward

- **CI:** the share golden images were rendered on macOS and may need
  regenerating on Linux (`.github/workflows/update-share-goldens.yml`).
- **The parks table load** exceeds the D1 free-plan write limit for all of
  GB. Decide before T27.
- **GPS filter weak spots:**
  - a detour plus an excursion during the turn: up to +9%;
  - heavy café drift (6–10 m) can still add distance.
- **Map pan fps on the A15:** not yet measured.
- **Founder pace:** best estimate about 5.7 km/h (filtered). Confirm with a
  route of known length.

## For the founder at this checkpoint

1. Plug in the A15 (Auto Blocker off).
2. I install the Checkpoint B build (with developer pages) and measure the
   map's pan frame rate.
3. Look at Walk, Settings and Developer pages (UI kit, map, share) in light
   and dark. Is it the Friendly Field look you approved?
4. Approve, or list changes. Once the look is approved, Teemo's artwork can
   start.
