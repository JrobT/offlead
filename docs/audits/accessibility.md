# Accessibility audit

Two passes, newest first: **A1** (2026-10-30, the app after T34 to T41, the motion pass, S1 and
B1; audited and fixed) and **pass A** (T26, 2026-10-28, report only; its findings are all marked
fixed or partly fixed in place). Standard for both: **WCAG 2.2 Level AA**.

## Pass B (2026-10-31): the brand site

Scope: the one-page brand site (`apps/web/brand`, built by `build:site`) and its legal pages
(`/privacy/`, `/terms/`). Standard: WCAG 2.2 Level AA. The app was not part of this pass; it has
changed since pass A1 (see "Open" below).

**Method:** axe-core 4.14 (tags wcag2a, wcag2aa, wcag21aa, wcag22aa) through Playwright against the
built `dist-site`, on `/`, `/privacy/` and `/terms/`, in light at 1280 px, dark at 390 px and with
reduced motion; entrance animations switched off so contrast is measured at rest.

**Result: PASS, 0 violations** after one fix:

| Severity | ID   | Finding                                                                                                                                                                              | WCAG  | Status                                                                           |
| -------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- | -------------------------------------------------------------------------------- |
| Serious  | B-C1 | The phone caption ("Welcome to Offlead" and seven more) used the page's muted text colour on the dark phone body and the screenshots, 8 nodes under the 4.5:1 minimum in both themes | 1.4.3 | Fixed: the caption is a pill with the dark theme's text on its background (16:1) |

**Brand site (V3 to V6, 2026-11-01):** the page was rebuilt as "the living map", and
`e2e/brand-site.spec.ts` now runs axe (WCAG 2.2 AA) on it with the live map and part-way down each
section, in light and dark, with reduced motion, on the poster (no WebGL), on `/privacy/` and
`/terms/`, and with the phone menu open: 0 violations. It also checks the keyboard order (skip link,
then the navbar, with a visible focus ring), the phone menu (Escape closes it and returns focus, the
page behind it is `inert`), no horizontal scroll at 375, 768, 1440 and 1920 px and at 200% text, and
that nothing is hidden with no script. Details in `docs/evidence/V6/`. **Still to check by hand:** a
screen reader read-through.

**Open: the app's new parts are built and not yet audited.** Since pass A1 the app gained the
Offlead Unlock paywall (a lazy-loaded modal sheet), the lock chips on locked features, the summary
nudge and the shared-link banner. None has had an axe run, a keyboard and focus pass, a 200% text
check or a TalkBack read. Audit them (as an A2 pass) before the closed test.

## Pass A1 (2026-10-30)

Audited and fixed on branch `worktree-agent-a61de4fbb23cdc704`, from main at `16b4624` (the S1
merge). Evidence: [`docs/evidence/A1/`](../evidence/A1/README.md).

**Verdict: PASS for AA in the browser, with the TalkBack run still to
do on the A15.** The pass found 11 issues: 5 Serious, 6 Minor, no Blocker. all are fixed (A1-M6 on
2026-10-31). Nothing the motion pass added breaks contrast at rest, focus or reduced motion; the
regressions were all of one kind: a control that had focus was swapped for another element, or
removed, and focus fell to the top of the page.

| Severity | ID    | Finding                                                                                                                           | SC           | Where                         | Status |
| -------- | ----- | --------------------------------------------------------------------------------------------------------------------------------- | ------------ | ----------------------------- | ------ |
| Serious  | A1-S1 | Focus falls to the page when a shuffle comes back busy (Shuffle is replaced by "Try again in N s")                                | 2.4.3        | Loops                         | Fixed  |
| Serious  | A1-S2 | Focus falls to the page after "Find a way home from here" and after "Not now" on the off-route card                               | 2.4.3        | Walking                       | Fixed  |
| Serious  | A1-S3 | Focus falls to the page after a place is deleted from its own dialog (its row and edit button leave)                              | 2.4.3        | Settings, My places           | Fixed  |
| Serious  | A1-S4 | The open loop options panel (and the credits panel) cover the sheet handle, the dots and "Add a place here"; Tab moves under them | 2.4.11       | Loops, Walking                | Fixed  |
| Serious  | A1-S5 | "All your data is deleted." is never heard: the page reloads and the message is in a live region at load                          | 4.1.3        | Settings                      | Fixed  |
| Minor    | A1-M1 | Static pages' header runs 30 px off a 375 px screen at 200% text (B1's open item)                                                 | 1.4.10       | /landing/, /privacy/, /terms/ | Fixed  |
| Minor    | A1-M2 | A long word in a heading ("responsibility") pushes the in-app terms 4 px sideways at 320 px and 200%                              | 1.4.10       | /terms (in-app)               | Fixed  |
| Minor    | A1-M3 | The loop options count badge is a fixed 12 px and does not grow with the text size                                                | 1.4.4        | Loops                         | Fixed  |
| Minor    | A1-M4 | The off-route card stays readable and focusable while it fades out (a leaving copy)                                               | 1.3.1, 2.4.3 | Walking                       | Fixed  |
| Minor    | A1-M5 | The tab pill makes the page 23 to 42 px wide for a frame when the screen is resized (a phone turned)                              | 1.4.10       | Walk, Walks, Stats            | Fixed  |
| Minor    | A1-M6 | A place can only be added at an arbitrary spot by a long press on the map; the keyboard can add one only where the walker stands  | 2.1.1        | Loops, Walking map            | Fixed  |

### How it was measured

The T26 driver, `apps/web/e2e/a11y-audit.spec.ts`, extended (not part of CI; `A11Y_AUDIT=1`):

```sh
cd apps/web
A11Y_AUDIT=1 A11Y_OUT=/some/dir PORT=5174 pnpm exec playwright test e2e/a11y-audit.spec.ts \
  --project=mobile-light --workers=3
```

- **States:** 77 (was 60): the T26 states and B1's in-app legal pages, plus the first-run intro (3 steps), the loop options
  panel, "Send this loop", a shared loop and a broken link, "Bin" found and none, the walking
  credits with "Fix the map", the off-route offer dismissed from the keyboard, My places, a place's
  dialog, a place deleted from the keyboard, and the static landing, privacy and terms pages. The
  two recovery states had silently opened Walk since T34 (a draft seeded as `recording: true` is
  not in the schema-2 index); the seed now writes `recording: 1`.
- **Each state, 10 settings:** 375 px light and dark at 100% and 200%, reduced motion, WCAG 1.4.12
  text spacing, 320 px at 200%, and 1280 px light, dark and 200%. Each runs axe 4.14
  (`wcag2a/aa`, `wcag21a/aa`, `wcag22aa`, best practice) and the DOM checks (targets, covered
  controls, sideways scroll, clipped text, measured contrast, live regions, running animations),
  then a Tab walk at 375, 375/200% and 1280, and a dialog or focus probe where the state has one.
  Where focus is after the state's last press (`activeAfterOpen`) is recorded for every state.
- **Mid-animation (new):** eight `moment-*` tests freeze an animation part-way, right after a
  key press (`hold-support.ts`), in light, dark, 200% and reduced motion, and record axe colour
  contrast in that frame, where focus is, where Tab goes next and which properties are moving.
- **Keyboard journeys** J1 to J3 and J4, at 375 and 1280 (unchanged, re-run).
- **By hand:** close-ups of the on-card focus ring, reflow of the static pages, the probes'
  JSON read for every focus change.

Limits as in pass A: Chromium only, no assistive technology was run (what a screen reader says is
read from the accessibility tree), "200% text" is `html { font-size: 200% }`, and the map is
rendered in software. The A15 was not attached at the start and was then in use for the
pre-deploy check, so TalkBack is left for the owner (below).

### Findings

**A1-S1. Shuffle turns into "Try again in N s" and focus is lost** (2.4.3, Serious). When a
shuffle came back busy, offline or with an error, the footer swapped the Shuffle button for a
different `RetryButton` element; React removed the focused one and focus went to `<body>`
(`loops-shuffle-busy`: `activeAfterOpen` was `body`). **Fix:** `ui/useFocusRescue.ts`, a hook that
sees the focused control in a region removed with focus on `<body>`, and focuses what took its
place (here the footer's first button). `LoopOptions.tsx`. Test: `LoopOptions.test.tsx` ("keeps
focus on the button when Shuffle turns into Try again", fails without the fix). Re-run: focus is on
"Try again in 3 s".

**A1-S2. The off-route card's buttons lose focus** (2.4.3, Serious). "Find a way home from here"
is replaced by the way-home card, and "Not now" and "Back to the loop" take their part of the card
away; each time the pressed button left and focus fell to `<body>` (`walking-way-home`:
`body`). On a walk, with the phone in one hand, this is the moment a screen reader user most needs
to hear what happened. **Fix:** `ActiveWalk.tsx` uses `useFocusRescue` over the notices column:
focus goes to the card's heading ("Heading home", "Back this way"), marked `data-focus-fallback`
in `OffRouteNudge.tsx`, or else to the walk's title. The live region still says the new state once.
Re-run: `walking-way-home` focus on h2 "Heading home"; `walking-off-route-dismissed` on h2 "Back
this way". Unit test of the hook: `ui/useFocusRescue.test.tsx`.

**A1-S3. Deleting a place loses focus** (2.4.3, Serious). The dialog closes and React Aria returns
focus to the edit button that opened it, but that button is in the deleted row, which is `inert`
while it fades (M7) and then gone; focus ended on `<body>`. **Fix:** `PlacesSection` passes an
`onDone` to `usePlaceTools`; after a delete, `focusAfterClose` (`ui/useFocusRescue.ts`) waits for
the dialog to go and focuses the "My places" heading if focus was lost. "Place deleted." is still
said by the persistent live region. Test: `places.test.tsx`. Re-run: `settings-place-deleted` focus
on h2 "My places", region says "Place deleted.".

**A1-S4. Panels over the map hide what Tab goes to next** (2.4.11 Focus Not Obscured, Serious).
The loop options panel (T39) is open over the sheet: tabbing on past its chips reached the sheet
handle and, at 200%, the "Loop options" body and the three dots, all under the panel. The map
credits panel on Walking covers "Add a place here" (T36) in the same way. **Fix:** both panels
close when focus leaves them for something outside (`onBlur` with a `relatedTarget` outside the
control) in `LoopModesControl.tsx` and `MapCredits.tsx`; Escape and a press elsewhere close them as
before. Tests: `LoopModesControl.test.tsx`, `MapCredits.test.tsx`. Re-run: the Tab walk no longer
reports the handle or dots covered. **Left as it is:** with a panel open and nothing focused, the
DOM check still reports the handle under it, which is what a sighted user sees and can close.

**A1-S5. "All your data is deleted." is not announced** (4.1.3, Serious). Delete all data
reloads the page (S8), and the reloaded Settings screen shows the message in an `aria-live`
region that already holds it, which screen readers do not read; focus starts at the top.
**Fix:** on the reloaded screen the message takes focus once (a landing point, no ring;
`SettingsScreen.tsx`). Test: `settings.test.tsx`. Re-run: focus on the message.

**A1-M1. Static header overflow at 200%** (1.4.10, Minor). B1 reported 14 px; measured here it is
30 px on `/privacy/` (405 px page on a 375 px screen), with "Terms" cut off. **Fix:** `.bar` and its
`nav` wrap (`site/site.css`); the links go under the wordmark. Test: `pages.spec.ts` ("no page
scrolls sideways at 200% text on a 320 px phone"). Evidence: `static-header-375-200--{before,after}.png`.

**A1-M2. Long words** (1.4.10, Minor). "Our responsibility to you" (T41's terms) is wider than a
320 px screen at 200%. **Fix:** `overflow-wrap: break-word` on `body` in the app
(`styles/global.css`) and the static pages; only a word longer than its line breaks. Same test.
Evidence: `terms-heading-320-200--{before,after}.png`.

**A1-M3. Count badge in px** (1.4.4, Minor). The number on the loop options button was
`text-[12px]`; it is now `0.75rem` (and its box in rem), so it grows with the text size. Test:
`LoopModesControl.test.tsx`.

**A1-M4. The leaving off-route card** (Minor). Motion's `AnimatePresence` kept the card readable
and focusable through its 200 ms fade. **Fix:** the card is `inert` while it leaves
(`useIsPresent`, `NudgeCard` in `OffRouteNudge.tsx`), as `Presence` already does everywhere else.
Checked: `SwapIn`'s ghost copies are `aria-hidden` and `inert`, deleted walk rows are an
`aria-hidden` div, `Presence` and the place rows are `inert` while they leave; no state reports
focus inside a hidden copy.

**A1-M5. Tab pill on resize** (1.4.10, Minor). `stats-empty` at 320 px reported 42 px of sideways
scroll: the pill sat where the 375 px layout had put it for one frame. **Fix:** the bar's inner box
is `overflow-x-clip` (`TabBar.tsx`). Re-run: no sideways scroll in any state.

**A1-M6. Adding a place at a chosen spot needs a long press** (2.1.1, Minor, **open**). On the
loops and walking maps a place is added where the map is pressed and held. From the keyboard (and
with a switch or voice control) a place can be added only where the walker stands ("Add a place
here" on Walking), then renamed or deleted in Settings. Not fixed: a "drop a pin at the map's
centre" control with a crosshair is a design change for the owner to decide.

**Fixed (2026-10-31).** A "Choose a spot for a place" button on the left edge of both maps turns on
a crosshair at the centre of the visible map and a "Drop a place here" button under it (focus moves
to it; Escape or the toggle backs out). Pressing it opens the usual add-a-place dialog at that
spot. `DropPlaceControl.tsx`; e2e: `places.spec.ts`, "the crosshair drops a place".

### Mid-animation

Frames held 90 to 150 ms into each animation, right after the key press, at 375 px (light, dark,
200% text, reduced motion). Screenshots: `docs/evidence/A1/moment-*.png`.

| Moment                       | Focus in the frame                     | Tab next            | Moving (motion on)              | Reduced motion                         | Contrast in the frame (light, dark)       |
| ---------------------------- | -------------------------------------- | ------------------- | ------------------------------- | -------------------------------------- | ----------------------------------------- |
| Walk to Walks (tab, VT)      | h1 "Walks"                             | first walk row      | screens crossfade, list rises   | opacity                                | picture only (View Transition)            |
| Walk to Settings (gear, VT)  | h1 "Settings"                          | first control       | new screen slides               | opacity                                | picture only (View Transition)            |
| Intro, Next                  | the new step's h1                      | Next                | transform, opacity              | opacity                                | 4.35:1 on muted text mid-fade; dark clean |
| Delete all data dialog opens | "Keep my walks" (ring visible)         | "Delete everything" | scale, opacity, scrim colour    | opacity, scrim                         | 4.3 and 4.1:1 mid-fade; dark clean        |
| Loop options panel opens     | "Loop options" button                  | "Well-lit"          | scale, opacity                  | opacity                                | clean; 4.29:1 mid-fade under reduce       |
| Shuffle, old cards blur out  | "Shuffle" (busy)                       | "Start walk"        | translate, scale, opacity       | opacity                                | 3.4:1 on the leaving copy (hidden)        |
| Map credits panel opens      | "Map credits" button                   | first credit link   | scale, opacity                  | opacity                                | clean                                     |
| A place's row leaves         | `<body>` for ~100 ms, then "My places" | next place's edit   | the row's space closes, opacity | opacity, then the space closes at once | 2.4 to 3.6:1 on the dialog fading out     |

- **Contrast:** every failure is text inside a fade, in light mode, for 90 to 300 ms; nothing is
  left faded at rest (the per-state runs measure contrast at rest: clean). This is the fade, not a
  failure of 1.4.3, and is recorded so a later change that leaves something half-faded stands out.
- **Focus during screen transitions:** `RouteFocus` focuses the new screen's h1 inside the View
  Transition's update, so even mid-transition focus is on the new heading and Tab moves through
  the new screen (the old one is only a picture). Never in a leaving copy.
- **Reduced motion leaves only fades** (DESIGN.md §5): the only other properties that change are
  a background colour (the scrim), and the `grid-template-rows` step that closes a leaving item's
  space at once after its fade (0 s, delayed). The View Transition group's own size and position
  animations are the browser's defaults between equal boxes: nothing moves.
- **2.2.2, nothing moves over 5 s:** Teemo's idle ends within 5 s (`IDLE_LIMIT_S`); the loading
  dots and Teemo's sniff run only while loops are loading, as a loading indicator, and stop under
  reduced motion; the confetti and the summary's draw-in run once. No flashing.

### What passed (re-run after the fixes)

- **axe:** no violation in any of the 77 states in any of the 10 settings, the new static pages
  included (light and dark). (One run of `goal-postcode-loading` reported no `main` and no h1 in
  one setting: the dev server reloaded the page while fixes were being saved; re-run alone, clean.)
- **Reflow and text size:** no sideways scroll anywhere at 320 px/200% or with 1.4.12 spacing,
  static pages included. T34's open question stands as a design choice: at 200% on a small phone
  the home map keeps its 176 px and the chips are reached by scrolling.
- **Focus:** the intro moves focus to each new step's heading; dialogs ("Send this loop", a
  place's dialog, all confirms) take focus in, trap Tab, close on Escape and return focus; the
  options and credits panels return focus to their button on Escape; Bin keeps focus as it turns
  into "Hide bin"; the summary heart keeps focus as it toggles; "Save anyway?" takes focus and
  gives it back.
- **Focus visible:** every stop has a ring at 3:1 or more. The audit reports 1:1 for the heart and
  "Add a photo" on the share card because it measures against the element's own background; the
  ring is white on a 6 px dark halo and is clear on every card and photo
  (`focus-on-card-pill--{light,dark}.png`).
- **Live regions:** the bin result, the off-route card, the loops status, "Place saved / changed /
  deleted", the share and save notices and "Saved to favourites" are written into regions that
  stay mounted, so each is said once. Regions that open already holding a loading line ("Counting
  up your walk…", the loops status) are as pass A left them.
- **Busy buttons:** "Find loops" while busy keeps its name and hides its label behind the
  loading dots (the audit's 1:1 is that hidden label, not visible text).
- **Targets:** nothing under 24 px; controls are 48 px. Inline links (map credits, "Add one on
  OpenStreetMap", the legal pages' contents list at 30 px) use the inline exception or are over 24 px.
- **2.5.7 Dragging:** the sheet has its handle button, both carousels have dots and arrow keys, the
  map has zoom buttons, Re-centre and arrow keys.
- **Screen reader names (from the ARIA tree):** the summary card is a slider with value text and
  a description, Home and End included; the heart is a toggle ("Save loop", pressed); achievement
  chips are a list; the intro's dots are hidden and "Step 2 of 3" is read; the PropaApps mark is one
  image named "PropaApps".

### Regression checks added

- Unit: `ui/useFocusRescue.test.tsx`, `features/loops/LoopModesControl.test.tsx`, and new cases in
  `LoopOptions.test.tsx`, `MapCredits.test.tsx`, `places.test.tsx`, `settings.test.tsx`.
- e2e (CI): `pages.spec.ts`, one test, four page loads: no page scrolls sideways at 200% on 320 px.
- Audit driver (manual): the new states, the focus probes and the `moment-*` tests above.

### TalkBack on the A15: dropped

**Dropped by the owner (2026-11-01): the TalkBack run will not be done.** The list below is kept as a record of what a screen-reader pass would cover; nothing is waiting on it.

Everything in [TalkBack on the A15](#talkback-on-the-a15) below still applies. New since T26:

- **Intro:** each step's heading is read after Next; "Step 2 of 3" is read once; Skip works.
- **Screen transitions:** after a tab or the gear, TalkBack lands on the new screen's heading,
  not on the old screen's picture; Android Back does the same.
- **Loops:** the options button says how many are on; the chips read as toggles with their
  state; swiping past the open panel closes it. "Send this loop": the privacy line is read before
  the button, then the share sheet.
- **Shared loop:** "A loop from a friend" is read, then the loop and Start walk.
- **Walking:** "Bin" then the result, once ("Dog bin 180 m north-east"); "Fix the map" in the
  credits; after "Find a way home" TalkBack is on "Heading home"; after "Not now" on "Back this way".
- **Summary:** the card slider (swipe up and down to change layout), the heart ("Save loop,
  toggle"), "Add a photo" and the photo picker, the chips, "Share to stories" and the share sheet.
- **Settings:** My places rows ("Edit Good bin"), the dialog, and after a delete, "Place
  deleted." then "My places"; after Delete all data, "All your data is deleted." is read on the
  reloaded screen.
- **Large text on the phone** (1.3 and the largest): the static pages' header, the intro, the
  options panel.

---

# Accessibility audit, pass A (Task 26)

Standard: **WCAG 2.2 Level AA**. Pass A is audit and report only: no app code was changed.
Branch `task/T26-a11y-audit`. Audited on 2026-10-28 against the code at `2172335`.

Pass A covers what runs in a browser. Everything that needs TalkBack on the A15, the Android
notification and the system permission prompts is listed in [TalkBack on the A15](#talkback-on-the-a15)
for the orchestrator to run.

## Summary

|              | Count |
| ------------ | ----: |
| Blocker      |     2 |
| Serious      |     6 |
| Minor        |    11 |
| **Findings** |    19 |

**Verdict: FAIL for AA.** Two blockers stop a keyboard-only or large-text user on the main journeys:
focus is invisible on a dozen controls (B1), and at 200% text the walking screen's notice and
off-route cards cover Pause and End walk (B2). Both are small fixes.

What is already good (details in [What passed](#what-passed)): axe found nothing on 49 of 60 states in
every one of the 10 settings it ran under; no state scrolls sideways; text contrast is fine in both themes;
reduced motion stops every animation; dialogs trap and return focus; J1 to J3 and J4 can be finished with
the keyboard alone.

| Severity | ID  | Finding                                                                                      | SC                           |
| -------- | --- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| Blocker  | B1  | No visible focus on every plain `<button>` and `<a>` (Back, sheet handle, dots, Walks rows)  | 2.4.7, 1.4.11                |
| Blocker  | B2  | Walking, 200% text: notice and nudge cards cover Pause, End walk and the stats               | 1.4.4, 1.4.10, 2.4.11        |
| Serious  | S1  | Loops, 200% text: the sheet fills the screen, controls overlap its heading, buttons overflow | 1.4.4, 1.4.10, 2.1.1, 2.4.11 |
| Serious  | S2  | The remaining route is 2.0 to 2.2:1 against the map in both themes                           | 1.4.11                       |
| Serious  | S3  | Map load failure: the message and Try again hide behind the sheet                            | 2.4.11, 1.3.1                |
| Serious  | S4  | Focus is lost after Start walk, after a walk ends and on opening a walk                      | 2.4.3, 4.1.3                 |
| Serious  | S5  | Focus is lost when a control is swapped or disabled in place                                 | 2.4.3                        |
| Serious  | S6  | Status messages arrive as new live regions, and the way-home offer is never announced        | 4.1.3                        |
| Minor    | M1  | Placeholder text is 3.0:1 (light) and 4.1:1 (dark)                                           | 1.4.3                        |
| Minor    | M2  | Segmented labels break mid-word at 200% ("Wee/k", "Kilometr/es")                             | 1.4.4                        |
| Minor    | M3  | Targets under 44 px, and the custom-minutes field squeezed to 81 px at 320 px/200%           | 2.5.8 (met), project rule    |
| Minor    | M4  | Summary and Walk detail have no `<main>`                                                     | 1.3.1, 2.4.1                 |
| Minor    | M5  | Walking: heading order, the screen's h1 is a 14 px muted line and is cut off at 200%         | 1.3.1, 1.4.4                 |
| Minor    | M6  | On map screens Tab visits the map and its credit links before Back                           | 2.4.3                        |
| Minor    | M7  | Quiet affordances: sheet handle 1.3:1, carousel dots colour-only, info in disabled text      | 1.4.1, 1.4.11                |
| Minor    | M8  | Confirm dialogs: the body text is not the dialog's description                               | 4.1.2, 3.3.4                 |
| Minor    | M9  | Invalid markup: `aria-label` on a `<p>`, `<dd>` before `<dt>`                                | 1.3.1, 4.1.2                 |
| Minor    | M10 | Map: one static label, no on-screen pan or zoom, labels on wood at 4.43:1                    | 2.5.1, 2.5.7, 1.4.3          |
| Minor    | M11 | "Swipe to compare" is a gesture instruction                                                  | 1.3.3                        |

## How it was measured

One Playwright spec drives every screen and state: `apps/web/e2e/a11y-audit.spec.ts`. It is skipped
unless `A11Y_AUDIT=1`, so CI does not run it. Re-run it with:

```sh
cd apps/web
A11Y_AUDIT=1 A11Y_OUT=/some/dir PORT=5181 pnpm exec playwright test e2e/a11y-audit.spec.ts \
  --project=mobile-light --workers=4
```

It writes one JSON file per state and a screenshot per setting to `A11Y_OUT`. It asserts nothing: it
measures. This report was written from its output.

**The matrix.** Each state is opened once per width and then checked under:

| Width   | Settings                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------- |
| 375 px  | light 100%, dark 100%, light 200%, dark 200%, light with reduced motion, light with 1.4.12 text spacing |
| 320 px  | light 200% (reflow, the harshest case)                                                                  |
| 1280 px | light 100%, dark 100%, light 200%                                                                       |

594 runs over 60 states. In each run:

- **axe** 4.14.0, tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` and `best-practice`.
- **DOM checks** (`auditDom` in the spec): real hit area of every control (a `::before` that grows a target counts),
  controls covered by something else, sideways scroll, clipped or ellipsised text, headings, landmarks,
  live regions (a `MutationObserver` logs what changes inside them), text under 12 px, and **text and placeholder
  contrast measured directly**, because axe leaves much of it as "needs review".
- **Tab walk** at 375 and 1280 (and 375 at 200%): focus order, the ring on each stop and its contrast,
  whether the focused control is covered, what Tab never reaches.
- **Dialog probe** on every dialog: focus goes in, Tab stays in, Escape closes, focus comes back.
- **Reduced motion:** every running animation under `prefers-reduced-motion: reduce`.
- **ARIA snapshot** of each state (what is exposed to assistive technology).
- **Two keyboard-only journeys** (J1 to J3, and J4) at 375 and 1280.
- **Map overlay contrast** computed from the design tokens and the paint values in `routeLayer.ts`
  (WebGL pixels cannot be read by axe), and checked by eye on screenshots.

**Limits to keep in mind.**

- No assistive technology was run. Whatever a screen reader says is read from the ARIA tree, not heard.
- "200% text" is `html { font-size: 200% }`, as the other e2e specs do it. Android scales `px` as well
  (docs/evidence/lessons.md), and all type here is in `rem`, so this is a fair stand-in, but check on the A15.
- The map renders in software (SwiftShader). Walking states run on Playwright's fake clock and a fake
  geolocation (`geo-support.ts`), so positions are London fixtures (Clapham) and nothing is anyone's route.
  Motion's opacity animations stall on the fake clock, so the spec finishes finite animations on those states
  before it measures; otherwise the off-route card stayed at opacity 0 in screenshots.
- Chromium only. Desktop means 1280 px wide with a mouse and keyboard.
- Screenshots in `docs/audits/a11y/` are 1x crops or viewports of fixture data, named after the finding they show.

## Coverage

Every screen and state that exists today, in light and dark, at 100% and 200%, at 375 px and desktop width,
and with reduced motion. "axe" lists the distinct axe rules that failed in any of the state's runs.

| State                      | What it is                                                                    | Runs | axe (WCAG 2.2 AA + best practice) | Findings                     |
| -------------------------- | ----------------------------------------------------------------------------- | ---: | --------------------------------- | ---------------------------- |
| `goal-custom-error`        | Custom length, invalid value                                                  |   10 | clean                             | M3                           |
| `goal-custom`              | Custom length field open                                                      |   10 | clean                             |                              |
| `goal-explainer`           | Location explainer, before the permission prompt                              |   10 | clean                             |                              |
| `goal-initial`             | Goal screen, first open                                                       |   10 | clean                             |                              |
| `goal-locating`            | Finding where you are (a fix that never arrives)                              |   10 | clean                             |                              |
| `goal-location-off`        | Location unavailable / off (the web cannot tell them apart)                   |   10 | clean                             | M1                           |
| `goal-location-refused`    | Location refused: postcode field                                              |   10 | clean                             | M1                           |
| `goal-postcode-error`      | Postcode, invalid answer                                                      |   10 | clean                             | M1                           |
| `goal-postcode-loading`    | Postcode lookup in flight (the busy button)                                   |   10 | clean                             | M1                           |
| `goal-steps`               | Steps selected                                                                |   10 | clean                             |                              |
| `loops-busy`               | Loops screen: busy                                                            |   10 | clean                             | B1, S1, M6                   |
| `loops-credits-open`       | Loops: map credits panel open                                                 |   10 | clean                             | B1                           |
| `loops-error`              | Loops screen: error                                                           |   10 | clean                             | B1, S1, M6                   |
| `loops-full-sheet`         | Loops: sheet at the full snap, "About this loop"                              |   10 | clean                             | B1, S1, M7                   |
| `loops-loading`            | Loops screen: loading                                                         |   10 | clean                             | B1, M6, M10                  |
| `loops-map-failed`         | Loops: the map chunk failed to load (map error with Try again)                |   10 | clean                             | B1, S3                       |
| `loops-none`               | Loops screen: none                                                            |   10 | scrollable-region-focusable       | B1, S1, M6                   |
| `loops-offline`            | Loops screen: offline                                                         |   10 | scrollable-region-focusable       | B1, S1, M6                   |
| `loops-partial-one`        | Loops screen: partial-one                                                     |   10 | clean                             | B1, S1, M6                   |
| `loops-partial`            | Loops screen: partial                                                         |   10 | clean                             | B1, S1, M6, M7               |
| `loops-peek-sheet`         | Loops: sheet at the peek snap (body inert)                                    |    7 | clean                             | B1                           |
| `loops-ready`              | Loops screen: ready                                                           |   10 | clean                             | B1, S1, M6, M7, M9, M10, M11 |
| `loops-recentre`           | Loops: map panned away, Re-centre on this loop shown                          |    7 | clean                             | B1                           |
| `loops-shuffle-busy`       | Loops: a shuffle came back busy, loops kept, try again counting down          |   10 | clean                             | B1, M7                       |
| `not-found`                | Not found                                                                     |   10 | clean                             |                              |
| `settings-default`         | Settings                                                                      |   10 | clean                             | B1 (credits), M2             |
| `settings-delete-confirm`  | Settings: "Delete all data?" confirm dialog                                   |   10 | clean                             | M8                           |
| `settings-delete-done`     | Settings: after Delete all data                                               |   10 | clean                             | S5                           |
| `settings-pace-manual`     | Settings: manual pace with an error                                           |   10 | clean                             | B1 (credits)                 |
| `share-composer`           | Share composer (dev page: the in-app entry is not wired yet)                  |   10 | clean                             | M3                           |
| `stats-data`               | Stats with walks, the all-walks map                                           |   10 | clean                             | M2, M3, M9                   |
| `stats-empty`              | Stats, empty                                                                  |   10 | clean                             |                              |
| `summary-free-walk`        | Summary: a free walk (no loop, nothing to save)                               |   10 | landmark-one-main                 | M4                           |
| `summary-missing`          | Summary: walk not found                                                       |   10 | landmark-one-main, region         | M4                           |
| `summary-offlead-failed`   | Summary: off-lead answer failed to send                                       |   10 | landmark-one-main                 | M4                           |
| `summary-offlead-thanked`  | Summary: off-lead answer sent, thanks                                         |   10 | landmark-one-main                 | S5, S6, M4                   |
| `summary-ready`            | Summary of a finished loop walk, with the off-lead question                   |   10 | landmark-one-main                 | S4, S5, M4                   |
| `summary-saved`            | Summary: loop saved to favourites                                             |   10 | landmark-one-main                 | S5, M4, M7                   |
| `summary-short-confirm`    | Summary: short walk, "Save anyway?" group                                     |   10 | landmark-one-main, region         | S5, M4                       |
| `walk-detail-delete`       | Walk detail: delete confirm dialog                                            |   10 | clean                             | M4, M8                       |
| `walk-detail-missing`      | Walk detail: not found                                                        |   10 | landmark-one-main, region         | M4                           |
| `walk-detail`              | Walk detail                                                                   |   10 | landmark-one-main                 | S4, M4                       |
| `walking-end-confirm`      | Walking: "End early?" confirm dialog                                          |   10 | clean                             | M8                           |
| `walking-gps-weak`         | Walking: "GPS is weak here"                                                   |   10 | clean                             | B1, B2, S6, M5               |
| `walking-location-denied`  | Walking: location refused when starting (full-screen failure)                 |   10 | clean                             | S4                           |
| `walking-location-lost`    | Walking: location switched off mid-walk, "We paused your walk" (alert banner) |   10 | clean                             | B1, B2, M5                   |
| `walking-off-route-nudge`  | Walking: off route, "Back this way" nudge                                     |   10 | clean                             | B1, B2, S6, M5               |
| `walking-off-route-offer`  | Walking: far off route, "Find a way home from here" offered                   |   10 | clean                             | B1, B2, S6, M5               |
| `walking-paused`           | Walking: paused                                                               |   10 | clean                             | B1, B2, S2, M5               |
| `walking-recentre`         | Walking: map panned away, Centre on me shown                                  |   10 | clean                             | B1, B2, M5                   |
| `walking-recording`        | Walking: recording, on route                                                  |   10 | clean                             | B1, B2, S4, S2, M5, M10      |
| `walking-recovery-discard` | Recovery: "Delete this walk?" confirm dialog                                  |   10 | clean                             | M8                           |
| `walking-recovery`         | Recovery: "Resume or save your walk?"                                         |   10 | clean                             | S4                           |
| `walking-waiting-gps`      | Walking: recording started, waiting for the first fix (screen-on notice)      |   10 | clean                             | B1, B2, S4, S6, M5, M10      |
| `walking-way-home-error`   | Removed (decision 67): way home lookup failed (alert, retry)                  |   10 | clean                             | B1, B2, M5                   |
| `walking-way-home-loading` | Removed (decision 67): finding a way home (loading)                           |   10 | clean                             | B1, B2, S6, M5               |
| `walking-way-home`         | Walking: heading home (way home active)                                       |   10 | clean                             | B1, B2, S6, M5               |
| `walks-empty`              | Walks list, empty                                                             |   10 | clean                             |                              |
| `walks-favourite-unwalked` | Walks list: a favourite loop not walked yet ("Walk now")                      |   10 | clean                             |                              |
| `walks-list`               | Walks list with favourites and walks by month                                 |   10 | clean                             | B1                           |

Not reachable in a browser, or not built yet (so not covered here):

- **Landing, privacy and terms pages.** They arrive in T27. Settings links to `/privacy` and `/terms` today, and
  they land on NotFound after a full page load.
- **The share composer inside the app.** `ShareComposer` is mounted only on `/dev/share`; the summary does not
  open it yet. The composer and its photo-refused variant were audited on the dev page.
- **Android only:** the battery-saver and Samsung sleeping-apps cards (`PowerNotice`), "Open location settings"
  on the Location-off lead-in, the recording notification and the system permission prompts. On the web
  "Location off" cannot be told from "unavailable", so `goal-location-off` shows the unavailable copy.
- **Walking:** the save-failed and storage-failed variants, and the one-frame "checking" screen.
- **Transient loading text** ("Fetching that walk…", "Counting up your walks…") flashes by too fast to audit.

## Blockers

### B1. No visible focus on plain buttons and links

> **Fixed** in `d408466`: the `focusring:` variant also matches `:focus-visible`; test in `ui/ui.test.tsx`. Re-run: no "no ring" in any state. Plain elements in files owned by the map builder (Sheet, carousel, credits) get the ring through the same class.

- **SC:** 2.4.7 Focus Visible (AA), 1.4.11 Non-text Contrast.
- **Screens and states:** Loops (every state: Back, Map credits, the sheet handle, the carousel, the dots, Re-centre),
  Walking (every state: Dismiss on the screen-on notice, Map credits, Centre on me), Walks (every row and favourite),
  Settings (Map credits).
- **What happens:** `focusRing` in `ui/cx.ts` is built on the `focusring:` variant, which matches
  `[data-focus-visible]`. React Aria sets that attribute on its own components (Button, Chip, Radio, Input),
  which is why the gallery and the existing e2e look fine. The plain `<button>`, `<a>` and `<div tabindex>`
  elements that use the same class never get the attribute, and `outline-none` removes the browser's ring, so
  they show nothing. The Tab walk reported "no ring" on Map credits in 28 states, Back and the sheet handle in 14,
  Dismiss in 11, the carousel in 8, the dots in 6 to 8, Centre on me, and every Walks row and favourite link.
  React Aria controls next to them draw a 2 px accent ring (6.4:1 on `bg`).
- **Why it blocks:** on the Loops screen a keyboard user cannot see where focus is on 7 of the 10 Tab stops
  (Back, Map credits, the handle, the carousel and the three dots), and on Walks on every row. That is the J1 and
  J4 journeys.
- **Evidence:**
  `docs/audits/a11y/B1-focus-loops-back.png`, `B1-focus-loops-sheet-handle.png`, `B1-focus-loops-dot.png`,
  `B1-focus-loops-carousel.png`, `B1-focus-loops-credits.png`, `B1-focus-walking-dismiss.png`, `B1-focus-walks-row.png`.
  Controls that work, for comparison: `B1-focus-loops-shuffle-control.png`, `B1-focus-walking-pause-control.png`.
- **Likely files:** `apps/web/src/styles/global.css:59` (the variant), `ui/cx.ts`,
  `ui/Sheet.tsx:317`, `features/loops/LoopCarousel.tsx:146,177`, `features/loops/MapCredits.tsx:76`,
  `features/loops/LoopOptions.tsx:299`, `lib/map/RecenterButton.tsx:37`, `features/walking/ActiveWalk.tsx:268,436`,
  `features/history/WalksScreen.tsx:21`.
- **Fix:** one line makes every use work, plain elements included:
  `@custom-variant focusring (&:is([data-focus-visible], [data-demo~='focus'], :focus-visible));`
  Then add a test that tabs through each screen and fails on a focused element with no outline. The audit
  spec's `keyboardWalk` is the starting point.

### B2. Walking screen at 200% text: the notices cover the controls

> **Fixed** in `f73ef57` and `cb5c396`: the cards sit in the map's own box (`max-h` the box less the corner buttons) and scroll inside it, so they can no longer reach the panel; the panel is capped at 55dvh, its numbers scroll and Pause / End walk are pinned below them; the screen-on card steps aside while an off-route card shows. Test: `e2e/j2-walking.spec.ts` (320 px, 200%, `elementFromPoint` on Pause and End walk), `ActiveWalk.test.tsx`. Audit re-run: no `obscured` on any Walking state at 375/320 px. **Not done:** the screen-on notice as a one-line chip after the first walk, and a close button on "Back this way"; at 320 px/200% the strip of map is about 100 px, so a tall card scrolls.

- **Update (decision 67):** the way home is now computed on the phone, so `walking-way-home-loading` and `walking-way-home-error` no longer exist; the findings below were made with them and stand for the other states.
- **SC:** 1.4.4 Resize Text, 1.4.10 Reflow, 2.4.11 Focus Not Obscured (AA in 2.2).
- **Screens and states:** Walking at 375 px/200% in `walking-off-route-offer`, `walking-way-home-loading`,
  `walking-way-home-error` (Pause and End walk are covered), and at 320 px/200% in `walking-off-route-nudge`,
  `walking-way-home`, `walking-location-lost`, `walking-recording` (the notice alone covers Time and Distance).
- **What happens:** the cards sit in an absolutely positioned stack over the map (`top-0 z-20`). At 200% the
  panel below takes almost all of the screen, so the map is a few pixels tall and the stack, which has no height
  limit, spills over the panel (z-10). `<main>` is `h-dvh overflow-hidden`, so nothing scrolls. The "Back this way"
  card has no way to dismiss, and on the offer card "Not now" is below the fold. The screen-on notice
  alone (a "Dismiss" works there) hides the walk title and half the stats at 375/200%.
- **Why it blocks:** while a walker is off the route, the one moment they need Pause and End walk, a user on
  large text cannot reach them. (The keyboard walk at 200% reports Pause and End walk as covered.)
- **Evidence:** `docs/audits/a11y/B2-walking-offer-200pct.png` against
  `B2-walking-offer-100pct-control.png`; `B2-walking-way-home-error-200pct.png`;
  `B2-walking-recording-320px-200pct.png`.
- **Likely files:** `features/walking/ActiveWalk.tsx:204` (the overlay stack), `:278` (the panel),
  `OffRouteNudge.tsx`, `PowerNotice.tsx`.
- **Fix:** keep the walker's controls on top. Either put the notices in normal flow inside the panel,
  above the stats, so the layout can never overlap; or cap the stack (`max-h-[40dvh] overflow-y-auto`) and make
  the panel `overflow-y-auto` as a safety net. Make the screen-on notice a one-line chip after the first walk,
  and give "Back this way" a close button. Add a 200% case to `j2-off-route.spec.ts` that checks Pause and End
  are not covered (`elementFromPoint`).

## Serious

### S1. Loops at 200% text: the sheet fills the screen

> **Fixed** in `9221fec`: the sheet never rises into Back and the map controls (`topReserve`, measured from Back) nor past 88%; a card that cannot be whole at any snap leaves the map 35% at half (C1 is kept: a card that fits is never cut); the heading drops a size while squeezed (with hysteresis); the footer wraps instead of overflowing; the body is a named tab stop while it scrolls. Tests: `ui/Sheet.test.tsx`, `LoopOptions.test.tsx`, `e2e/loops-text-scale.spec.ts` (unchanged, passes). Audit re-run: loops states at 375 and 320 px/200% have no axe violation, no overflow and no clipped text; the loop is framed in the map above the sheet at 200%.

- **SC:** 1.4.4, 1.4.10, 2.1.1 Keyboard, 2.4.11.
- **States:** every Loops state at 375 px/200% (`loops-ready`, `loops-partial`, ...); the overlap and overflow
  below at 320 px/200% (`loops-partial-one`, `loops-busy`, `loops-error`, `loops-none`, `loops-offline`).
- **What happens:** the half snap grows to fit its content, capped at 88% of the screen (`FULL_SHARE`), and at
  200% the heading and the footer buttons alone nearly fill that. The map is a strip about 90 px tall, so the
  route is not visible, and the card scrolls in a window a couple of lines high. At 320 px the sheet top
  rises above the Back, Re-centre and credits row, so the buttons sit on top of the heading text. The footer buttons
  run 2 to 5 px past the right edge. In `loops-none` and `loops-offline` the sheet body scrolls but holds
  nothing focusable (axe `scrollable-region-focusable`, serious), so a keyboard cannot scroll it. With the carousel
  focused, its middle is under the footer buttons.
- **Evidence:** `docs/audits/a11y/S1-loops-ready-200pct.png`, `S1-loops-partial-one-320px-200pct.png`,
  `S1-loops-busy-320px-200pct.png`.
- **Likely files:** `ui/Sheet.tsx:24,44` (`FULL_SHARE`, `sheetHeights`), `features/loops/LoopOptions.tsx`
  (header, footer, the controls row), `features/loops/LoopCard.tsx`.
- **Fix:** never let the sheet rise past the map-controls row: cap it at `container - (inset + 72 px)`, not a
  share. At large text show the peek or a smaller header (two lines, not three). Let the footer wrap
  (`flex-wrap`). Give the sheet body `tabIndex={0}` and a name when it can scroll.

### S2. The remaining route is 2.0 to 2.2:1 against the map

> **Fixed** in `a65fb24`: `REMAINING_OPACITY` 0.45 to 0.65, 3.3:1 against `route-casing` in both themes (test reads the tokens). The walked part stays 5 px against 3 px, so the two differ by more than colour (`line-dasharray` cannot be combined with `line-gradient`). DESIGN.md section 1 updated. **Note:** against the bare ground (wood in light, 2.1:1) the line relies on its casing, as the full route does.

- **SC:** 1.4.11 Non-text Contrast (3:1 for graphics needed to understand the content).
- **Screens and states:** every Walking state with a route, light and dark.
- **What happens:** while walking, the loop still to go is drawn at 45% opacity and 3 px on its white
  (dark: near-black) casing. From the tokens and `routeLayer.ts`: that colour against the casing is **2.24:1 in
  light and 2.15:1 in dark**, and against the ground (land, park, wood, water) **1.4 to 2.2:1 light, 1.5 to 2.1:1
  dark**. The walked part against the remaining part is 2.63:1 light and 3.00:1 dark. This is the line the walker
  follows. For comparison, the full-strength route is 3.7 to 5.9:1 (light) and 4.5 to 6.2:1 (dark), the position
  dot and markers are fine, and `route-casing` is only a halo.
- **Evidence:** `docs/audits/a11y/S2-remaining-route-light.png`, `S2-remaining-route-dark.png` (the pale line
  to the left and below the dots).
- **Likely file:** `apps/web/src/lib/map/routeLayer.ts:28-29` (`REMAINING_OPACITY`, `REMAINING_LINE_WIDTH`).
- **Fix:** opacity 0.65 reaches 3.3:1 against the casing in both themes; 0.75 gives 4:1. Keep 3 px against 5 px for
  the walked part, or add a dash, so the difference is not colour alone. Update DESIGN.md section 1, which states 45%.

### S3. Map load failure: the message and Try again are behind the sheet

> **Fixed** in `9221fec`: `WalkMap` takes `onFailure`; the loops screen shows "The map didn't load." and Try again in the sheet header (always visible, even at peek) and the map box keeps only a quiet ground. Test: `LoopOptions.test.tsx`. Other screens keep the original block and copy.

- **SC:** 2.4.11 Focus Not Obscured, 1.3.1 Info and Relationships.
- **State:** `loops-map-failed` (the map chunk is blocked).
- **What happens:** `MapBoundary` shows its error block in the map's box, and on a phone the loops sheet covers
  most of that box. The sighted user sees a blank map and no explanation; the "Try again" button is under the
  loop card, first in Tab order but invisible (the Tab walk reports it covered). A screen reader gets the alert.
  The text also says "No signal. Teemo can't sniff out loops offline", which is wrong for a failed chunk when the
  loops themselves loaded.
- **Evidence:** `docs/audits/a11y/S3-loops-map-failed.png`.
- **Likely files:** `lib/map/index.tsx:22-60` (`MapBoundary`), `features/loops/LoopOptions.tsx` (the map sits
  `absolute inset-0` under the sheet).
- **Fix:** have the loops screen tell the sheet when the map failed and show the notice and Try again in the
  sheet's header. Use copy that matches ("The map didn't load. Try again.").

### S4. Focus is lost after Start walk, after a walk ends and on opening a walk

> **Fixed** in `d408466` and `e7ebf9d`: `RouteFocus` watches for the h1 (5 s) and follows a swapped h1; tests in `app/RouteFocus.test.tsx`. Re-run journeys: Walking opened focuses its h1.

- **SC:** 2.4.3 Focus Order, 4.1.3 Status Messages.
- **States:** Loops to Walking, Walking to Summary, Walks to Walk detail, Recovery.
- **What happens:** `RouteFocus` moves focus to the new screen's `<h1>` on a route change, but it looks for it
  immediately. Walks, Loops and Settings render their h1 at once, so they work (the journeys log
  `h1 "Walks"`, `h1 "Settings"`, `h1 "Three loops ready..."`). Walking (a lazy chunk, then a database check),
  Summary and Walk detail (data loads first) have no h1 yet, so nothing is focused, and the control that was
  pressed is gone. Keyboard focus restarts from the top, and a screen reader says nothing about the new screen.
- **Evidence:** journeys in the spec: "Walking opened after Enter on Start walk: body (nothing focused)",
  "Summary opened: body", "Walk detail opened after Enter: body". The walking states reached through Start
  walk, `walking-recovery`, and every `summary-*` and `walk-detail` state open with focus on `body`.
- **Likely files:** `app/RouteFocus.tsx`, `features/walking/WalkingScreen.tsx`, `useWalkingEntry.ts`,
  `features/summary/SummaryScreen.tsx`, `features/history/WalkDetail.tsx`.
- **Fix:** let a screen say when it is ready. A small `useFocusHeading(ready)` hook called when the data has loaded,
  or have `RouteFocus` observe the DOM until an h1 appears (with a timeout). Test each route change.

### S5. Focus is lost when a control is swapped or disabled in place

> **Fixed** in `d408466`: Summary (save group heading, back to Save loop, `aria-disabled` Saved), `OffLeadQuestion` (thank-you line, `aria-disabled` while sending), Settings Delete all data (`aria-disabled` while working).

- **SC:** 2.4.3 Focus Order.
- **States:** `summary-short-confirm`, `summary-offlead-thanked`, `summary-saved`, `settings-delete-done`.
- **What happens:**
  - "Save loop" on a short walk replaces itself with a "Save anyway?" group; focus goes to `body`.
  - Answering the off-lead question replaces the whole section with a thank-you line; focus goes to `body`.
  - "Delete all data" is disabled while it works; after the dialog closes focus goes to `body`.
  - "Save loop" is disabled once saved (`isDisabled={saved}`), which drops focus off it the same way.
- **Likely files:** `features/summary/SummaryScreen.tsx:112-190`, `features/summary/OffLeadQuestion.tsx:70-107`,
  `features/settings/SettingsScreen.tsx` (the Delete all data button).
- **Fix:** move focus to the new group's heading (give it `tabIndex={-1}`), or to the status line; use
  `aria-disabled` rather than `disabled` so a busy button keeps focus.

### S6. Status messages are inserted with their text, and the way-home offer is silent

> **Fixed** in `f73ef57`: the weak-GPS and screen-on text is written into two live regions that stay mounted; the nudge's one pre-mounted region now says off route, then the offer (once, new copy), then looking and the way home; the cards' own `role=status` are gone. Tests: `OffRouteNudge.test.tsx`, `ActiveWalk.test.tsx`, `e2e/j2-off-route.spec.ts`. Audit re-run: no `region-inserted-with-text` on any Walking state except the `role=alert` ones the audit calls fine. **Leftovers fixed** (`task/a11y-leftovers`): `PowerNotice` is always mounted with one hidden `role=status` region (the saver text is written into it; `suppressed` hides the cards, not the region), its cards are plain boxes; the off-lead thank-you and its failure line are written into one persistent region in `OffLeadQuestion` (focus moves to the persistent wrapper); the share composer's photo-refused line is written into a persistent region (its notice line already was). The Loops h1 is static and a separate hidden live region says the status (below). Tests: `PowerNotice.test.tsx`, `OffLeadQuestion.test.tsx`, `ShareComposer.test.tsx`, `LoopOptions.test.tsx`. **Still a TalkBack check:** that the Loops h1 plus its region speak once on the A15.

- **Update (decision 67):** "Finding a way home…" and the way-home error no longer exist (no loading or failed state); the rest stands.
- **SC:** 4.1.3 Status Messages.
- **What happens:** the audit logged every live region as the page changes. Several are created at the moment they
  have something to say (`region-inserted-with-text`). Screen readers announce changes inside a region that already
  exists far more reliably than a region that appears already full. Affected: the "GPS is weak here" banner and the
  screen-on notice (`Banner`, `role="status"`), "Finding a way home…" and the way-home result (`OffRouteNudge`),
  the off-lead thank-you, and the photo-refused line in the share composer. In the other direction, the
  off-route announcement is pre-mounted and works ("You are off the route. The arrow points back."), but its
  text is set once per episode, so when the card turns into the "Find a way home from here" offer nothing is
  announced. (`role="alert"` regions, such as the location-lost banner and the way-home error, are fine.)
  The Loops `<h1>` is itself `aria-live="polite"` and is also focused on arrival: see TalkBack.
  (Now static; a hidden `role=status` region carries the status. Fixed in `task/a11y-leftovers`.)
- **Likely files:** `features/walking/ActiveWalk.tsx` (`Banner`, near line 405), `features/walking/OffRouteNudge.tsx:99,150,221`,
  `features/summary/OffLeadQuestion.tsx:72`, `features/share/ShareComposer.tsx` (photo-refused `role="status"`).
- **Fix:** mount one `role="status"` container per screen (like `off-route-live`) and write into it. Add
  "Find a way home is available" to the off-route live text when `offerWayHome` turns true.
  Confirm each on TalkBack.

## Minor

### M1. Placeholder text contrast

> **Fixed** in `d408466`: `placeholder:text-text-muted`.

- **SC:** 1.4.3 Contrast (Minimum).
- **State:** the postcode field (`goal-location-refused`, `goal-location-off`, `goal-postcode-*`).
- **What happens:** `placeholder:text-text-disabled` gives "SW4 0AA" 3.04:1 in light and 4.14:1 in dark. Placeholder text is text.
  The label is separate, so nothing is lost.
- **Evidence:** `docs/audits/a11y/M-placeholder-postcode.png`. **File:** `features/walk/Field.tsx:51`.
- **Fix:** `placeholder:text-text-muted` (7.1:1 and 7.6:1 on bg), or drop the placeholder.

### M2. Segmented labels break mid-word at 200%

> **Fixed** in `d408466`: breaks at words only; segments stack in one column when the row overflows.

- **SC:** 1.4.4 Resize Text (nothing is lost, but reading is harder).
- **States:** `stats-data` (Week, Month, Year), `settings-default` (Kilometres).
- **What happens:** `[overflow-wrap:anywhere]` on each segment lets a word break anywhere, so "Week" becomes "Wee"
  and "k", "Kilometres" becomes "Kilometr" and "es".
- **Evidence:** `docs/audits/a11y/M-segmented-midword-stats-dark-200pct.png`, `M-segmented-midword-settings-200pct.png`.
- **File:** `apps/web/src/ui/Segmented.tsx:68`.
- **Fix:** break at words only (`overflow-wrap: break-word`), and when a label does not fit, stack the segments
  in one column. The component already measures nothing; a `ResizeObserver` like `LoopCard`'s `Stats` would do.

### M3. Targets under 44 px, and one squeezed field

> **Fixed** (with `d408466` and `e7ebf9d`) in `9221fec`: the sheet handle's hit area is 48 px, reaching down into the sheet (the old one reached up into its own `overflow-hidden`). Map credits measure 48 px everywhere in the re-run.

- **SC:** 2.5.8 Target Size (Minimum, 24 px) is met everywhere. DESIGN.md asks for 48 px and the brief for 44.
- **Under 44 px:** the sheet handle is 28 px tall (the `::before` that should add 8 px is clipped by the sheet's
  `overflow-hidden`); Stats "Previous period" and "Next period" are 38 to 42 by 46; the share composer's km/mi
  segments are 38 by 50; Map credits is 46 by 38 at 320 px/200% on Walking.
- **Squeezed:** at 320 px and 200% the custom-minutes field is 81 px wide beside "Find loops", so three digits do
  not fit (`goal-custom-error`).
- **Files:** `ui/Sheet.tsx:18,313`, `features/stats/StatsScreen.tsx` (the `‹` and `›` buttons),
  `features/walk/GoalScreen.tsx` (the custom form row).
- **Fix:** make the handle's hit area 44 px (extend it inside the sheet, not above it); `min-w-touch` on the
  period buttons; stack the custom field and its button when narrow.

### M4. Summary and Walk detail have no `<main>`

> **Fixed** in `d408466`: `Screen` takes `as="main"`.

- **SC:** 1.3.1 Info and Relationships, 2.4.1 Bypass Blocks (best practice; headings still give a way through).
- **States:** all seven `summary-*` states, `walk-detail` and `walk-detail-missing` (the delete-dialog variant has the
  same page behind it). axe: `landmark-one-main`, and `region` on the missing and short-walk-confirm variants.
- **What happens:** both screens return a bare `<Screen>` (a `<div>`). NotFound, Walking and Recovery have a `<main>`.
- **Evidence:** `docs/audits/a11y/M-summary-no-main.png` (looks right; the problem is structural).
- **Files:** `app/Screen.tsx`, `features/summary/SummaryScreen.tsx:37,46,112`, `features/history/WalkDetail.tsx:28,37,74`.
- **Fix:** let `Screen` render `<main>` (an `as` prop), and use it on both.

### M5. Walking: heading order, and an h1 that is a small truncated line

> **Fixed** in `f73ef57`: the h1 is first in the page, before any card's h2, and wraps (no ellipsis). Audit re-run: headings are `1, 2` in every off-route state. Test: `ActiveWalk.test.tsx`.

- **SC:** 1.3.1, 1.4.4.
- **What happens:** in the off-route states the card's `<h2>` ("Back this way", "Heading home") comes before the
  screen's `<h1>` in the DOM. The h1 is the loop name in 14 px muted text (`text-small text-text-muted`), and at 200% it is
  cut off with an ellipsis ("Clapham Common and th…", `scroll 425 > client 343`).
- **File:** `features/walking/ActiveWalk.tsx:283`.
- **Fix:** put the h1 first and let it wrap (two lines at most).

### M6. Tab order on map screens

> **Fixed** in `f73ef57` and `9221fec`: on Loops, Back and the map controls come before the map in the page; on Walking the map comes last (on top on screen), so Tab reaches Pause and End walk before the canvas. **Leftover fixed** (`task/a11y-leftovers`): the credit line is now first in the map's DOM (above the canvas on screen by `z-index`), so on a wide screen Tab goes Back, controls, credit links, canvas, then the sheet; nothing sits between the canvas and the sheet. The links stay reachable. Test: `WalkMap.test.tsx`.

- **SC:** 2.4.3 Focus Order.
- **What happens:** on Loops and Walking the first Tab stop is the map, and on desktop the next three are the map's
  own OpenStreetMap, OpenFreeMap and OpenMapTiles links at the bottom, before Back at the top left.
  A keyboard user crosses the map and its credits to reach Back; the tab order jumps down, then back up.
- **Files:** `features/loops/LoopOptions.tsx` (Back comes after `WalkMap` in the DOM), `lib/map/WalkMap.tsx`.
- **Fix:** render Back before the map, and give the map's credits `tabindex=-1` on desktop or a skip.

### M7. Quiet affordances and information in disabled text

> **Fixed** (with `d408466`) in `9221fec`: the handle bar is `border-strong` (3.7:1), the current dot is a wider pill, and "Try again in N s" is `aria-disabled` at body contrast.

- **SC:** 1.4.1 Use of Colour, 1.4.11 Non-text Contrast; 1.4.3 does not apply to disabled controls.
- **What happens:**
  - The sheet's handle bar is `border-subtle` at 1.29:1 (light) and 1.53:1 (dark); it is the only visual sign that
    the sheet resizes.
  - The carousel dots differ by colour only (`primary` against `border-strong`); the ring is invisible too (B1).
  - "Saved" and "Try again in N s" are text in a disabled button at 2.8:1 (light) and 3.7:1 (dark). Disabled is
    exempt, but they carry information.
- **Files:** `ui/Sheet.tsx:320`, `features/loops/LoopCarousel.tsx:184`, `features/summary/SummaryScreen.tsx:181`,
  `features/loops/LoopOptions.tsx:97`.
- **Fix:** handle bar `border-strong` (3.7:1); make the active dot larger or a pill; keep "Saved" and the countdown
  at body contrast (`aria-disabled`, not the disabled style).

### M8. Confirm dialogs: the body is not the description

> **Fixed** (with `d408466`) in `9221fec`: `ConfirmDialog` (walking and recovery) is described by its body and focuses "Keep walking". Test: `ConfirmDialog.test.tsx`.

- **SC:** 4.1.2 Name, Role, Value; 3.3.4 Error Prevention (advisory).
- **States:** `walking-end-confirm`, `walking-recovery-discard`, `walk-detail-delete`, `settings-delete-confirm`.
- **What happens:** the dialogs behave well (focus goes in, Tab stays in, Escape closes, focus returns to the
  button). Each is named from its title, but "This can't be undone" is a plain paragraph with no
  `aria-describedby`, so it is not spoken when the dialog opens. Initial focus is the dialog box, not the safe button.
- **Files:** `features/walking/ConfirmDialog.tsx`, `features/history/DeleteWalkDialog.tsx`.
- **Fix:** give the paragraph an id and set `aria-describedby`; consider focusing the "Keep" button.

### M9. Invalid markup

> **Fixed** (with `d408466`) in `9221fec`: `LoopCard` stats are `<dt>` then `<dd>`, value shown first with `flex-col-reverse`. Test: `LoopCard.test.tsx`.

- **SC:** 1.3.1, 4.1.2.
- **What happens:** the Stats streak is `<p aria-label="Walking streak">2 days in a row`: `aria-label` is not allowed
  on a `<p>` (axe: "needs review"). In `LoopCard` each stat is `<dd>` then `<dt>`, so the value comes before its label,
  the wrong order for a description list. (A screen reader reads "2.9 km, Distance", which happens to read
  naturally.) Stats' previous and next buttons show a bare `‹` and `›` with names "Previous period" and "Next
  period": axe asks to review label in name (2.5.3).
- **Files:** `features/stats/StatsScreen.tsx:96`, `features/loops/LoopCard.tsx:85`.
- **Fix:** drop the `aria-label` (the text is the label), or use `role="status"` and a real label; swap to
  `<dt>` then `<dd>` and reorder visually with `flex-col-reverse`.

### M10. The map for assistive technology and for pointer-only users

> **Partly fixed** in `a65fb24`, `f73ef57`, `9221fec`: the canvas has a description ("Route of 2.9 km, 84% green.", and the walk's progress), and the light `map-label` is `#47554B` (4.9:1 on wood; DESIGN.md noted). Zoom in and out buttons on wide screens. **Leftovers** (`task/a11y-leftovers`): **zoom in and out buttons on phones** (48 px, side by side, named group "Map zoom"): on Loops in the top-right row beside Re-centre and the credits "i" (the sheet never rises into that row); on Walking at the bottom right beside Centre on me, opposite the credits "i". Wide screens keep the pair down the map's right edge. They are in the page before the map, so Tab reaches them before the canvas. **Focus ring:** while the canvas has keyboard focus and a sheet covers its bottom (`coveredBottom`), a 2 px accent ring is drawn round the visible strip. **Pan buttons: not added**; a drag has a single-pointer form, arrow keys pan the focused map, and 2.5.7 is advisory here. The audit's centre-point probe still reports the canvas's centre as covered by the sheet, which is by design; the ring is what is now visible.

- **SC:** 2.5.1 Pointer Gestures and 2.5.7 Dragging Movements (advisory: map pan and pinch are probably essential),
  1.4.3.
- **What happens:** the canvas is `role="region"` with one static name ("Map of your loops", "Map of your walk")
  and `tabindex=0`; arrow keys pan it. It says nothing of what is drawn. The same facts are in the panel (loop name,
  distance, progress), so nothing is lost. There are no zoom or pan buttons. Map labels in the light style are 4.43:1
  on wood (`#4D5C52` on `#B3D5BC`); every other pair is 5.2 or above.
- **Files:** `lib/map/WalkMap.tsx` (the label), `lib/map/style-light.json`, `styles/tokens.css`.
- **Fix:** keep the label and add a short description from the card ("Route of 2.9 km, 84% green"); darken the
  light `map-label` slightly. Consider zoom buttons.

### M11. "Swipe to compare" is a gesture instruction

> **Fixed** in `9221fec`: "Three loops ready. Swipe or tap the dots to compare." (DESIGN.md section 9; the dots are 48 px buttons).

- **SC:** 1.3.3 Sensory Characteristics.
- **What happens:** the Loops heading reads "Three loops ready. Swipe to compare." Dots, arrow keys and (on
  TalkBack) swipes all work, but the instruction names one gesture, and TalkBack users swipe to move between items, which is not what the sentence means.
- **File:** `apps/web/src/strings.ts:62`.
- **Fix:** "Three loops ready. Pick one to compare." or similar; a separate visible hint can keep the swipe.

### Re-run for `task/a11y-leftovers`

`A11Y_AUDIT=1 e2e/a11y-audit.spec.ts --project=mobile-light`: 65 of 65 passed, **axe found nothing on any state in any of the 10 settings**; no touch target under 44 px (the zoom buttons are 48). Tab order, Loops 375 px: Back, Zoom in, Zoom out, Map credits, the map, the sheet. Loops 1280 px: Back, the three credit links, the map, Zoom in, Zoom out, then the sheet (nothing between the canvas and the sheet). Walking 1280 px: Pause, End walk, the credit links, the map, Zoom in, Zoom out. No `region-inserted-with-text` for the off-lead thank-you or its failure line. What is still reported: the new hidden regions that exist when a screen opens already holding text (`loop-status-live`, `share-live-photo` in the forced "refused" state), as for every screen's loading line; the dialogs' Dismiss probe and the credits panel over the sheet handle in `loops-credits-open` (both were there before). Not re-run: desktop and dark projects.

## What passed

- **axe:** 49 of 60 states were clean in all of their runs (10 settings each). The failures are the `landmark-one-main` and
  `region` rules (M4) and `scrollable-region-focusable` (S1).
- **Reflow and spacing:** no state scrolled sideways at 375, 320 or 1280 px, at any text size. Applying the WCAG
  1.4.12 text-spacing overrides clipped nothing that was not already clipped. The only horizontal scroller is the
  loop carousel, which has dots and arrow keys.
- **Text contrast** (measured, light and dark): all text passes 4.5:1 (3:1 large) except the placeholder (M1).
  The focus ring is 6.4:1 on `bg`, 5.9:1 on `surface` (light), above 7 in dark. Map labels 4.4 to 8.1:1.
  Full-strength route 3.7:1 or better on every ground.
- **Reduced motion:** with `prefers-reduced-motion: reduce` nothing animates in any state (the loading dots become
  a static "…"). With motion on, the only continuous animation is those three dots while a request is in flight.
  No flashing, no auto-playing content beyond the 600 ms count-up and the one-off confetti, both off under reduce.
- **Dialogs:** all four confirm dialogs trap Tab, close on Escape and return focus to the button that opened them.
- **Forms:** every field has a visible label; errors are tied to the field (`aria-invalid`, described) and focus
  returns to it; the postcode field has `autocomplete="postal-code"`. The goal screen's status area is a
  pre-mounted live region and announces "Finding where you are…" and each result.
- **Structure:** each screen has a title that changes with the route, `lang="en-GB"`, an h1 (the dialogs aside),
  a tab bar `nav` named "Main", `aria-current` on the active tab, grouped radios with names, a progress bar with
  value text on Walking, and the summary hides its counting numbers from screen readers and reads the final value once.
- **Viewport:** zoom is not blocked (`width=device-width, initial-scale=1`), and no orientation is locked
  (`AndroidManifest.xml` has no `screenOrientation`).
- **Keyboard:** J1 to J3 (Walk, Loops, Walking, End early, Summary, Done) and J4 (Walks, a walk, delete, Settings,
  delete all) can be done with Tab, Enter, Space, Escape and the arrow keys alone, at 375 and 1280 px. No trap,
  nothing unreachable (the hidden "Dismiss" buttons React Aria adds to dialogs are for screen readers on purpose).
  Back on Walk after Done, focus lands on the h1.
- **Target size:** nothing is under 24 px (2.5.8). Chips, tabs, segments and the sheet footer buttons are 48 px or more.

## Keyboard journeys

Logged by the spec (`journey-*` in `A11Y_OUT`), at 375 px; 1280 px matches.

| Step                              | Tabs | Where focus is after       |
| --------------------------------- | ---: | -------------------------- |
| Walk, to the 20 min chip, Enter   |    3 | Loops: the `<h1>`          |
| Loops, to Start walk, Enter       |    6 | **body** (S4)              |
| Walking, to End walk, Enter       |    5 | the dialog                 |
| Dialog, to End walk, Enter        |    2 | Summary: **body** (S4)     |
| Summary, to Done, Enter           |    2 | Walk: the `<h1>`           |
| Walk, to the Walks tab, Enter     |    5 | Walks: the `<h1>`          |
| Walks, to the first walk, Enter   |    1 | Walk detail: **body** (S4) |
| Walk detail, Delete walk, Escape  |    3 | back on Delete walk        |
| Walk, Settings gear, Enter        |    1 | Settings: the `<h1>`       |
| Settings, theme group, arrow key  |    1 | moves the choice           |
| Settings, Delete all data, Escape |    6 | back on Delete all data    |

## TalkBack on the A15

Run each journey eyes closed, with TalkBack on, at the phone's usual text size (1.3) and again at the
largest. Things to listen for, by screen. (`A` is a thing the audit could not hear, `V` is a check of a finding.)

**Everywhere**

- A: tab bar. Does "Walks, tab, selected" or "current page" come through for the active tab (`aria-current`)?
  Is the gear on Walk "Settings, link"?
- A: Android back button and the "Back" buttons: where does TalkBack focus land afterwards?
- A: with TalkBack on, do the 48 px targets work with double tap, and does the bottom sheet stay out of the way of the system gesture bar?
- A: Display, font size 100%, 130%, largest; Display size largest; Bold text. Re-run B2 and S1 here.
- A: system "Remove animations" on: does it reach the WebView as `prefers-reduced-motion`? Confetti, the count-up and the map fly must stop.
- V (S4): after each of Start walk, End walk and opening a walk, where does TalkBack land? It should read the screen's heading.

**Walk (goal) and the start point (J1)**

- A: the chips read as "20 min, radio button, 1 of 4"? The Time/Steps switch as a pair? "Custom" opens a field
  and focus goes to it.
- A: the location lead-in ("Where are you starting from?") takes focus on "Use my location". Then the **system
  permission prompt**: is the lead-in read before it, and does the prompt's answer return focus sensibly?
- A: refused, unavailable and the native-only **Location off** variant with "Open location settings" (not testable on the web).
  Is the postcode field focused, and is the helper text read with it?
- A: an invalid postcode: error read when focus returns to the field. "Find loops" while busy: "busy" or "Loading" announced?

**Loops (J1)**

- V (S6): the heading is `aria-live` and is also focused on arrival. Does it speak twice? Does each state ("Three loops
  ready...", "Busy morning...") speak once?
- A: the map region. Does TalkBack land in it, say "Map of your loops", and can you swipe past it? Does the canvas trap swipes?
- A: the sheet handle: "Resize loop options, expanded, button". Double tap toggles half and full. Does the sheet
  height change speak? In peek the body is `inert`: do Shuffle and Start walk remain reachable?
- A: the carousel group and three cards ("Loop 1 of 3: ...", the stats read as value then label). Do TalkBack scroll gestures move the
  selected loop and update the dots (`aria-current`)? Do "Show loop 2 of 3" buttons work as the alternative?
- A: Shuffle busy, "Try again in N s" (disabled with a countdown), and offline/error: is each message heard?
- V (S3): map load failure on a device with the map blocked.

**Walking (J2), the most important run**

- A: the screen-on notice (web only) and, on Android, the **battery-saver** and **Samsung sleeping-apps** cards
  (`PowerNotice`, not reachable on the web): read, and the buttons reach the system settings and come back.
- V (S6): "GPS is weak here" announced when it appears? "Looking for your location…"? "Paused. Your walk is waiting."?
- A: elapsed time and distance (`0:09`, `10 m`): read in a sensible way ("zero nine"?). The progress bar's "1% of the loop".
- A: Pause becomes Resume in place: does focus stay and the new name get read?
- V (S6): off route: "You are off the route. The arrow points back." once; the arrow "Back this way: west"; the haptic.
  Then the offer ("Find a way home from here"): is anything said? The result (decision 67: there is no "Finding a way home…" or "Try again" any more).
- A: End walk dialog: title read, and is "You're 1% of the way round. Ending now saves the walk as it is." read (M8)?
  Escape (back gesture) keeps walking.
- A: location lost mid-walk ("Location was switched off. We paused your walk..."): an alert, read at once.
- A: **screen off, TalkBack on**, a walk in the pocket: the **recording notification** ("Offlead is recording your walk",
  "0:12:34 · 1.2 km"): is the time read properly, is the middle dot said, does it update, does a double tap open the app?
  There are no action buttons in it. Check on the lock screen.
- A: recovery after the app is killed ("Resume or save your walk?"): heading read, three buttons, "Delete this walk" confirm.

**Summary (J3)**

- A: "Walk done" is read, the stats read once with their final values (not the count-up), the route image says "Your route".
- A: the off-lead group "Off-lead report: Yes, No, Not sure"; after an answer (S5, S6) where is focus and is "Thanks, that helps the next walker." read?
- A: "Save loop", the short-walk "Save anyway?" group (S5), "Saved to favourites."

**Walks, Walk detail, Stats**

- A: row names ("Clapham Common loop Wed 28 Oct, 13:37 2.8 km · 41 min"): are the dot and the minus read well? Month headings, "2 walks".
- A: a long list is windowed (only some rows exist at a time): does TalkBack announce the list size, and can it scroll through 100 walks?
- A: Walk detail ("Walk this loop again", "Delete walk", the dialog), the route image.
- A: Stats: the period radios, "Previous period", the week range heading, "Walking streak" (M9), the all-walks map "image" and its label.

**Settings**

- A: theme, distance and pace groups; the manual pace error. "Map credits" opens a panel: is it read, are its links reachable, does Escape or back close it?
- A: "Privacy policy" and "Terms of use" are plain links to pages that do not exist yet (they load NotFound).
- A: "Delete all data": dialog, then "All your data is deleted." (S5: where is focus?).

**Share composer** (when it is wired in)

- A: the preview is a slider ("Card preview, Route layout, 1 of 3"), its long description, and the layout chips. The alt
  text ("alt" of the card) must say what the card shows. The photo picker, "Save image" and the **Android share sheet** after it.

## Fix order

1. B1 (one CSS line plus a test), then B2.
2. S4 and S5 (focus), S6 (live regions): they share a fix pattern and one TalkBack pass confirms all three.
3. S1, S2, S3.
4. The minors in screen order: M4 and M1 are small; M2, M3 and M6 touch shared components.

Re-run the spec after each batch. A fix is done when the spec's output for the state shows no `no ring`, no
`obscured`, no `clipped` and no axe violations, and the TalkBack item above is ticked.
