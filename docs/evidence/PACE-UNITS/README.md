# PACE-UNITS: walking pace in mph and inches when units are miles

Bug: switching Distance to Miles left the manual Walking pace fields in metres. Now, with
Miles, the fields read "Miles per hour" (one decimal) and "Inches per step" (whole number);
with Kilometres they stay "Metres per minute" and "Metres per step". Storage is still metres.

Captured by `apps/web/e2e/j4-settings.spec.ts` ("walking pace shows mph and inches in miles")
on mobile-light at 375 px wide, with the colour scheme emulated for light and dark:
`EVIDENCE_TASK=PACE-UNITS PORT=5178 pnpm exec playwright test e2e/j4-settings.spec.ts --project=mobile-light`.

| File | What it shows | What I checked / fixed after looking |
| --- | --- | --- |
| `settings-pace-miles-light--mobile-light.png` | Settings in miles, light, Manual pace: "Miles per hour" 2.7 and "Inches per step" 28 (the form was open in kilometres at 72 and 0.7 and converted when Miles was picked). | Labels and values are right; no metre labels left. Spacing and tokens match the other fields. |
| `settings-pace-miles-error-light--mobile-light.png` | A metric number (72) typed in miles, then Save: "Pick 1.5 to 5.2 miles per hour and 16 to 43 inches per step." | The limits are derived from 40 to 140 m/min and 0.4 to 1.1 m, rounded inwards. The error wraps to two lines at 375 px without clipping. |
| `settings-pace-miles-saved-dark--mobile-light.png` | Dark, 3 mph saved ("Pace saved."). | Genuinely dark; the first take was held back until the theme transition settled. |

The e2e also reloads and checks the saved 3.0 mph reads 80.4672 m/min in kilometres.

## Other places that showed metres or km while units were miles

- Way-home card and the off-route nudge (`offRouteStrings.formatDistance`, always "m"/"km"):
  fixed, they follow the setting now ("0.8 mi to the start, about 17 min.").
- `strings.summary.done` in `src/strings.ts` hard-codes " km": not used by any screen (the
  summary uses `summaryStrings.line` with a formatted distance), only by a test. Left alone.
- Stats, summary, walk detail, loop cards, "Starts ... away", share cards, recovery prompt and
  the GPX export copy were already unit-aware or carry no distances. `src/spike/` and `src/dev/`
  are developer pages.
