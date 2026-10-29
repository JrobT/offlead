# D67 web: loops by grid square, no install id

Decision 67, web side. The app now sends its ~500 m grid square (`cellOf`) instead of its
position. It sends no install id on loops, reports or events, and it starts each loop at
the loop's point nearest the walker. The screenshots were captured at 375 × 812 with
`EVIDENCE_TASK=D67-web PORT=5175 npx playwright test e2e/loops-by-square.spec.ts --project=mobile-light`.
The real loops hook ran against a stubbed `POST /loops` (three 360 m squares on Clapham
Common, a public place) and the fixture basemap.

| File                                        | What it shows                                                                                                                                                                                                                    | Fixed after review                                                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `loops-starts-away-light--mobile-light.png` | The third loop's card, with "Starts 220 m away" under the name. The loop and its thumbnail start at the midpoint of the loop's east side (the dot), the point nearest a walker 220 m to the east. 1.4 km and 20 min are the loop's own figures. | Nothing to fix. Checked that the text is `small` and `text-muted`, sits under the name and leaves room for the stats. |
| `loops-starts-away-dark--mobile-light.png`  | The same card in the dark theme: dark surfaces, light text, and the muted line is readable.                                                                                                                                       | Nothing to fix.                                                                                                        |

The same spec checks two more things. Every `/loops` body holds only `cell`, `targetMeters`
and `requestId` (no coordinates, no install hash). Only the loop that starts more than 150 m
away shows the line.

`e2e/j3-report.spec.ts` checks that the report body is `{ parkId, answer }`. Opening the same
summary again on the same day doesn't ask the question again, and a record from an earlier
day doesn't block it.

Not captured: 130% and 200% text. The line is one `small` row in the card's heading block,
which already wraps. The fixture loops that the text-scale spec uses never show the line.

Open: the loops map doesn't show where the walker is. When a loop starts 220 m away, the map
shows the loop but not the walk to its start.
