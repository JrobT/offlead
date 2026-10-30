# T35 lessons

| Task | What went wrong / what we learned | Rule from now on |
| --- | --- | --- |
| T35 | `not-empty:min-h-[...]` on a flex-column child switched off its automatic minimum size, so the note shrank to one line inside a scroller at 200% text. A Playwright "in viewport" check passed because the box was still inside the viewport. | In a flex column that scrolls, give a message `shrink-0`, and test it against its scroller's box (and its line count), not the viewport. |
| T35 | `MapCredits` anchors its panel with `right-0`; on the walking screen the "i" is at the left, so the panel ran off the screen. It showed only in a screenshot. | A popover next to an edge button needs an `align` for that edge; check every host of a shared component in a screenshot. |
| T35 | `pinsFromTile` keeps only dog pin types, so plain bins never reach the app; a feature that needs another type has to decode the tile itself (`binsFromTile`). | Check what a decoder drops before relying on it. |
| T35 | Two fixture pins 0.012 degrees apart were in the same z14 tile (0.022 degrees wide), and one tile overwrote the other in a Map keyed by tile. | Key test archives by tile, and check which tile each pin is in. |
