# Checkpoint A · live loop-quality runs (2026-10-27)

All three runs are against real openrouteservice through the local Worker:
5 London parks × (20, 40, 60 min, 5,000 steps).

| File | Shows | Review notes |
| --- | --- | --- |
| `summary-uncalibrated.csv` | Run 1: 6 candidates, raw lengths | 5/20 sets had ≥ 3 loops in ±10%. ORS overshoots: median 1.21×, 1.40× at 1.4 km |
| `summary-calibrated-6.csv` | Run 2: request `target ÷ (1.025 + 0.54/km)` | 15/20 in window; median ratio 0.99–1.06 |
| `summary-calibrated-8.csv` | Run 3: calibrated, 8 candidates | 18/20 in window; 12/20 show 3 loops after the quality bar; median pick 41% green |
| `clapham-common-40min.jpg`, `hampstead-heath-5000steps.jpg` | Uncalibrated live picks | Picks cross the Common and the Heath (Hampstead pick #1: 70% green, 0% retraced). Rejected loops are street loops: the scoring is right |
| `calibrated/victoria-park-40min.jpg` | Calibrated, 8 candidates | 3 loops within ±5%, 62/60/43% green, 0% retraced, round West Lake and the canal |
| `calibrated/greenwich-park-40min.jpg`, `calibrated/wandsworth-common-60min.jpg` | Calibrated, 8 candidates | For the founder to compare |

**Run it again:**
```
WORKER_URL=http://localhost:8787 pnpm --filter @offlead/pipeline exec tsx spikes/loop-quality.ts --calibrate --count 8
```
