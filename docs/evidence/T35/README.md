# T35: nearest bin and fix the map

Walking screen, `mobile-light` project (375 x 740 phone). Dark and text-size shots come from
`e2e/bin.spec.ts`; run with
`EVIDENCE_TASK=T35 PORT=5175 pnpm exec playwright test e2e/bin.spec.ts --project=mobile-light`.
The test has a dog bin 180 m north-east of a Clapham start and a plain bin 40 m away (never chosen
while a dog bin is mapped).

| File | Shows | Fixed after reviewing it |
| --- | --- | --- |
| `bin-found--mobile-light.png` | "Dog bin 180 m north-east.", a dashed line from the walker to the bin, "Hide bin" | The bin was off the top of the map under the screen-on notice: the camera now frames walker and bin clear of the notices |
| `bin-none--mobile-light.png` | Nothing mapped within about 1 km, with "Add one on OpenStreetMap" | none |
| `bin-no-location--mobile-light.png` | No fix yet: the calm "Location's off..." message | none |
| `fix-map-credits--mobile-light.png` | Credits "i" panel: OSM credit, one-line how, "Fix the map here", when fixes reach everyone | The panel opened to the left of the "i" and ran off the screen (anchored right on a left-hand button): `align="left"` |
| `bin-130--mobile-light.png`, `fix-map-130--mobile-light.png` | 130% text | The panel's last line ("next weekly build") was cut off: taller panel, shorter copy |
| `bin-200--mobile-light.png`, `fix-map-200--mobile-light.png` | 200% text: the note wraps to two lines inside the numbers' scroller; the credits panel scrolls | The note was squeezed to one clipped line ("north-"): `not-empty:min-h` let a flex item shrink; now `shrink-0` and scrolled into view |
| `dark-bin-{100,130,200}--mobile-light.png` | The same in the dark theme | none (colours are tokens) |
| `dark-fix-map-{100,130,200}--mobile-light.png` | Credits panel in the dark theme | none |

Known: at 130% and 200% the web-only "Keep this screen on" notice covers much of the map, so the
line to the bin can run under it until it is dismissed. The words are always in the panel. The
notice is not shown in the Android app.
