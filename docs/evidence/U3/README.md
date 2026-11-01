# U3: Offlead Unlock review, free tier in the browser

Captured with `EVIDENCE_TASK=U3 pnpm test:e2e unlock-evidence` (Pixel 7, 375 px wide; the fake billing
adapter starts locked). Light, dark and (paywall only) reduced motion. Not captured here: the loops
screen and the places map (they need the Worker and WebGL; covered by the unit tests in
`apps/web/src/features/unlock/freeTier.*.test.tsx`), 200% text, and a real device.

| File | Shows | Fixed after looking |
| --- | --- | --- |
| `free-history--*` | 5 newest walks of 7, lock row under them | none needed |
| `free-stats--*` | Stats header with lock chip, dashboard withheld | none needed |
| `free-settings-gpx--*`, `free-walk-detail-gpx--*` | GPX export replaced by text and a lock chip | none needed |
| `free-summary-layout1--*` | Layout 1 free, but the photo is now locked here too (chip beside "Add a photo") | photo was free on layout 1 |
| `free-summary-layout2--*` | Layout 2: chip under the dots, Share and Save open the paywall | no chip before |
| `paywall-from-stats--*` | The paywall modal, from the Stats chip | tick-row typo "Off-likely" |
| `paywall-restore-found--*` | Restore found: "Welcome back", then unlocked | none (note: two near-identical lines show) |
