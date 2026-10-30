# T36: My places

Private pins ("good bin", "dog-friendly cafe", "gate sticks", or any words) kept
in Dexie on the phone, drawn on the walking and loops maps, written as `<wpt>`
waypoints in the GPX export, listed in Settings and removed by "Delete all
data". Nothing is sent to any server. Captured with
`EVIDENCE_TASK=T36 PORT=5176 pnpm exec playwright test e2e/places.spec.ts --project=mobile-light --workers=3`
(London fixtures: Clapham Common). Pictures are at 375 px; "dark" ones switch
the colour scheme inside the test.

## What was built

- **Schema v3** (owner-approved, additive): one new table `places: '&id, createdAt'`
  in `apps/web/src/lib/db/schema.ts`. No upgrade function, nothing else touched.
  `schema.test.ts` builds a real version 2 database (walks, a draft with its
  chunk, a loop, favourite, park, settings), opens it with the new schema and
  checks every row is unchanged, that `places` is empty and usable, and that the
  rows on disk did not change.
- **Add:** a 48 px map button (walking screen, bottom left above the credits
  "i", only once there is a fix) drops a place at the walker's position;
  press-and-hold (600 ms, 10 px slop; also a right click) on the walking and
  loops maps drops one under the finger. A dialog takes the label, with three
  ideas one tap away. Tap a pin to rename or delete (delete asks once more).
  Settings lists every place with edit and delete, so the pins can be reached
  without the map canvas (keyboard, screen reader).
- **Limits:** label at most 60 characters (whitespace collapsed), at most 500
  places (a calm message, nothing dropped).
- **GPX (decision):**
  - **One walk:** only places within 150 m of that walk's track, whenever they
    were made. A file about one walk, which may be shared, never carries a pin
    from elsewhere (for example near home).
  - **All walks:** every place, oldest first, whether or not a walk passed it:
    that file is the backup. With places but no walks it still makes a file;
    with neither it says there is nothing to export.
  - Waypoint name is the label; waypoint time is when the place was made.
- **Android:** places are added from the UI only, never from location callbacks,
  and the walk's native journal is untouched. Adding while the screen is on
  uses IndexedDB in the page, as the other screens do.

## Files

| File | Shows | Fixed after looking |
| --- | --- | --- |
| `walk-add-button-light--mobile-light.png` | Walking screen with the new map button above the credits "i" | Nothing: 48 px, aligned with the "i" and clear of zoom |
| `dialog-new-light--mobile-light.png` | "Add a place" dialog, light, 375 px: privacy line, field, three ideas, Save, Cancel | Dialog moved to the top of the screen (a phone keyboard can't cover it); first frame was invisible under a held test clock (test, not app) |
| `dialog-new-dark--mobile-light.png` | Same, dark: surfaces, chips and button read as dark-theme tokens | Nothing |
| `dialog-edit-light--mobile-light.png` | "Your place" with Delete place | Nothing |
| `dialog-130pct--mobile-light.png`, `dialog-200pct--mobile-light.png` | Dialog at 130% and 200% text: whole, chips stack, Save reachable and not covered | Nothing (test checks Save is hit-testable) |
| `walk-place-on-map-light/dark--mobile-light.png` | A place dropped at the walker's own position: the pin sits under the position dot, so it is mostly hidden | Not good evidence of the pin; added the next two |
| `map-place-pin-light/dark--mobile-light.png` | A place dropped by press and hold, away from the dot: green disc, white ring, map-pin glyph; dark uses the light-green tokens | Nothing: clearly unlike the dog pins |
| `settings-places-light/dark--mobile-light.png` | Settings "My places": intro, count, list with edit buttons | Nothing (the intro is long, but it states where places go) |
| `settings-places-130pct/200pct--mobile-light.png` | List at 130% and 200% text with a very long name: wraps, edit button stays 48 px inside the screen | Nothing |
| `sample-walk-with-places.gpx` | One walk's file: only the cafe (120 m off) and the gate (on the route) | Far place correctly absent |
| `sample-all-walks-with-places.gpx` | All walks: all three places, oldest first, before the track | |

## Tests

- core: `places.test.ts`, `gpx.test.ts` (waypoints).
- web: `schema.test.ts` (v2 to v3 upgrade), `lib/db/places.test.ts`,
  `gpxExport.test.ts` (which places go in which file),
  `settings.test.tsx` and its "Delete all data" tests (places table emptied),
  `placeImage.test.ts`, `placesLayer.test.ts`, `features/places/places.test.tsx`.
- e2e: `e2e/places.spec.ts` (add, see, tap to rename, delete, hold, drag, cancel,
  130% and 200% text, axe in light and dark, Settings list, exports, "Delete all
  data"). `j2-walking.spec.ts` now expects IndexedDB version 30 after the
  upgrade of a version 1 draft.
