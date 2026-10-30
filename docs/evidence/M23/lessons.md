# M23 lessons

| What went wrong / what we learned | Rule from now on |
| --- | --- |
| A flex `gap` stays between siblings until the animated item unmounts, so a notice that collapses its space still leaves 8 px behind and then drops out as a jump. | Give the item its own space inside (`pt-`/`pb-`) and cancel the gap with a negative margin on the item (or a zero-height box that always sits behind the gap). |
| A dialog whose state is cleared as it closes (`target = null`, an emptied note) fades out empty. | Keep the last value while it leaves (`ui/useHeld`), keyed so a value rebuilt each render does not loop. |
| A scrim that fades with `opacity` fades the panel inside it too. | Animate the scrim's `background-color` from transparent; put the panel's fade on the panel. |
| The browser reports `animationstart` and `transitionrun` on the next frame, so a test that reads a held animation straight after the click sees it at frame 0. | `held(page)` waits until something is paused before reading a frame (`e2e/hold-support.ts`). |
| axe reads colours mid-fade: j2-walking's GPS-weak test failed on a 3.8:1 contrast once the banner faded in. | `settled()` before any axe run or screenshot that follows something appearing. |
| react-aria's exit waits only for animations on the Modal and the ModalOverlay themselves, not their children. | Put the exit animation on those two elements (`ol-scrim`, `ol-dialog`), never on a child. |
