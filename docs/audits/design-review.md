# Design review: the app and the site (X0, 2026-11-01)

Read-only review for the design overhaul (`tasks/plan.md` §3, X0). It feeds X1
(the direction in DESIGN.md); nothing in the app, the site or DESIGN.md changed.

- **Evidence:** `docs/evidence/X0/` (`app/`: 94 screenshots, `site/`: 52).
  File names below are relative to it. `README.md` there says how they were
  made and what they do not cover.
- **Method:** every app screen and forced state at 375 px, light and dark,
  with the free app (locked) as the default and the unlocked app where it
  differs; 200% text on the main screens; the brand site at 375 px and
  1440 px, light and dark, scrolled in viewport steps. I looked at the
  pictures (as light/dark contact sheets) and compared them with DESIGN.md
  §1 to §3, §6, §10 and §11.
- **Data:** London fixture data only. The route "blob" in the summary, the
  share card and the walk detail is the fixture walk, not a real route; see
  finding 12 for what that does and does not tell us.
- **Severity:** **High** = hurts the first impression, the Play listing or
  the paywall, or breaks a screen at a size people use. **Medium** = clearly
  weaker than it should be. **Low** = polish.

## Ranked findings

| #   | Sev    | Screen               | Finding (short)                                                   |
| --- | ------ | -------------------- | ----------------------------------------------------------------- |
| 1   | High   | Site, footer         | Teemo is drawn without a body                                     |
| 2   | High   | Site, header, 375 px | Three-row sticky header eats 16% of the phone and its CTA is dead |
| 3   | High   | Site, hero           | The hero does not show the product or give an action              |
| 4   | High   | Loops, 200% text     | Card title clipped behind the buttons, map shrinks to a strip     |
| 5   | High   | Paywall              | Price button below the fold at 200%; carousel text cut off        |
| 6   | High   | Stats, free          | The whole tab is one sentence and a button                        |
| 7   | Medium | Home                 | A poster, not a launcher; title under the §2 scale                |
| 8   | Medium | Loops card, free     | The lock chip replaces content, so the card reads as an advert    |
| 9   | Medium | Summary              | Nudge copy and placement; confetti over text                      |
| 10  | Medium | Walks                | Rows say nothing; meta text is tiny; header wraps at 200%         |
| 11  | Medium | Settings             | Sparse, and the Unlock row is not an action                       |
| 12  | Medium | Walk detail          | Outline on empty space instead of the route on a map              |
| 13  | Medium | Walking              | Web notice, far-in zoom, an unexplained "Bin"                     |
| 14  | Medium | Site                 | Phones are always dark; page is 12 screens long at 375 px         |
| 15  | Medium | Loops error states   | Four states, one picture; the map says nothing                    |
| 16  | Low    | Loops, dark map      | Near-black map; roads and labels barely read                      |
| 17  | Low    | Loops sheet          | Instruction as heading; quiet "Send this loop" row; tiny dots     |
| 18  | Low    | Stats, unlocked      | Orphan card; "average" of one walk; streak line is faint          |
| 19  | Low    | Intro                | Dead gap above Next; illustration reused from Home                |
| 20  | Low    | Shared loop          | Credits cover the lower map                                       |
| 21  | Low    | Legal pages          | A very long single column at 375 px                               |
| 22  | Low    | Desktop width        | App is a narrow column on a white page                            |

## High

### 1. Site footer: Teemo has no body

- **Where:** the "Built for Teemo's walks" block, 375 px and desktop
  (`site/home-375-light-11.jpg`, `site/home-375-light-12.jpg`,
  `site/home-1440-light-08.jpg`).
- **What:** the head and collar float over a dark oval and a vertical bar.
  The haunch and legs are there; the chest and body are not. It reads as a
  rendering bug on the one place the mascot's story is told. DESIGN.md §7 and
  the brief forbid a changed Teemo, so this is a fault, not a style.
- **Direction:** find why the shared `teemo-art` symbol loses its body on the
  site (viewBox or `<use>` clipping, or a missing path in the sprite), and
  add a visual test of the site Teemo at 300 and 120 px in both themes, as
  the app's Teemo has (lessons, T25).

### 2. Site header on a phone: 130 px of 812, with a button that does nothing

- **Where:** every 375 px frame (`site/home-375-light-01.jpg` onward).
- **What:** the sticky header stacks the wordmark, the Privacy and Terms
  links and a "Coming soon to Google Play" pill: three rows, about 16% of the
  viewport, on every scroll position. The pill is not a link yet
  (`PLAY_LIVE = false`), and it repeats in the hero, mid page and the foot
  (four times in total). A button that cannot be pressed, shown four times,
  is the loudest thing on the page.
- **Direction:** one row on a phone (wordmark left, one action right); legal
  links to the footer only. While Play is not live, show one honest line
  ("Coming soon to Google Play") as text, once, in the hero, not as a button.
  When it is live, the official badge replaces it.

### 3. Site hero: no product, no action

- **Where:** `site/home-375-light-01.jpg`, `site/home-1440-light-01.jpg`.
- **What:** at 375 px the first screen is a headline, a paragraph and a
  disabled pill; the phone is below the fold. On desktop the hero is a left
  text column and a small phone with a lot of empty page. The line "A walk that
  fits the time you have" is good; nothing around it shows that this is a
  map app, a dog, or what you get in 30 seconds. "Dog walks, sorted" (the
  eyebrow) is the only dog word above the fold.
- **Direction (for X2):** the real app on a device in the first viewport at
  375 px, Teemo with it, one action. Larger type than the 16 px body on
  desktop, and a measure of 65 characters (§2) that fills the column.

### 4. Loops at 200% text: the card is cut off

- **Where:** `app/03-loops-ready-200pct--light.jpg` and `--dark.jpg`.
- **What:** the loop name wraps to four lines ("Clapham / Common / and / the
  ponds") and runs under the Shuffle and Start walk buttons; the stats, badges
  and Send link are not on screen, and the map is a strip about a quarter of
  the screen. DESIGN.md §2 says the scale is tested at 200%. Checkpoint C fixed
  130% only. The card is the product's main screen.
- **Direction:** at large text, the sheet should snap to full height and
  scroll its card, with the buttons pinned; the name uses `subtitle`, not
  `title`, and stops at two lines with the full name in the details. Add the
  200% check to the loops e2e and to the evidence run.

### 5. Paywall: price below the fold, carousel text cut off

- **Where:** `app/09-paywall-open--light.jpg` (375 px) and
  `app/09-paywall-200pct--light.jpg`.
- **What:** at 375 px the modal fits, but the carousel cards show one cut-off
  line each ("History. Every walk you have"), so the carousel shows nothing a
  tick row below does not say, twice. At 200% the headline, sub-headline and
  first ticks fill the modal and "Unlock for £4.99" is not in the first view
  (I did not confirm it can be scrolled to; §11 says it scrolls past 85svh).
  The screen that takes the money must always show the price and the button.
- **Direction:** pin the price button and "Not now" to the bottom of the
  modal and scroll only the middle; drop the carousel or make each card a
  real component preview (§11 asked for that); keep Teemo at the size §11
  gives, or update §11 to the modal. Decide sheet or modal in X1 (§11 status
  box).

### 6. Stats, free version: a whole tab with nothing on it

- **Where:** `app/07-stats-locked--light.jpg` and `--dark.jpg`.
- **What:** "Stats are part of Offlead Unlock" and a button, on an otherwise
  empty screen, even when the free user has seven walks. There is nothing to
  want. The paywall's sales pitch is strongest where the user sees their own
  numbers.
  The unlocked screen (`app/14-stats-tall-unlocked--light.jpg`) is the
  opposite: the range selector, totals, averages, an all-walks map, favourite
  spots and new parks. The gap between the two is the largest on any screen.
- **Direction:** show the real stats for this week (they are on the phone
  already) and lock only the month and year ranges and the map; or show the
  unlocked layout blurred with the user's own totals. Same idea for the Walks
  cap (finding 10).

## Medium

### 7. Home is a poster, not a launcher

- **Where:** `app/02-home-empty--light.jpg`, `app/02-home-with-history-unlocked--light.jpg`,
  `app/02-home-200pct--light.jpg`, `app/13-home-desktop-1280--light.jpg`.
- **What:** the illustration takes about 40% of the height and the title
  "Morning! How long have you got?" is set well below `display-l` (32/38 in
  §2; the screenshot is about 24 px). There is no primary button, so the
  screen has four chips and a segmented control and no "Start". With 8 walks
  seeded, the screen is identical: no last walk, no streak, no way back to the
  loop you walked yesterday. The lock note ("Loops are planned round a ~500 m
  square...") is the same size as the caption text and is easy to miss, but is
  the privacy promise. At 200%, the tab bar and the chips crowd.
- **Direction:** the title at `display-l`; the illustration smaller or
  tied to time of day; "Your last walk" and "Walk it again" when there is one;
  the privacy line as a proper row. Compare with the intro, which uses the
  same illustration at the same size.

### 8. Loop card, free version: the lock replaces the information

- **Where:** `app/03-loops-ready-locked--light.jpg` against
  `app/03-loops-ready-unlocked--light.jpg`.
- **What:** on the free card, the "Off-lead likely" and "Estimate" badges and
  the dog-spot line are gone and a lock chip "Unlock" takes their place, on
  every card. The user sees "84% green" and an advert, three times. The
  unlocked card is dense (badges, estimate, a sentence). So the free card feels
  like it is selling, and the paid card feels crowded.
- **Direction:** show the free card with a short, honest line ("Dog-spot
  info is part of Unlock") only on the selected card; let the unlocked card
  drop the "No dog spots mapped" line when there are none.

### 9. Summary: nudge copy, placement and confetti

- **Where:** `app/05-summary-nudge-walk3--light.jpg`, `app/05-summary-top--light.jpg`.
- **What:** the nudge reads "You've walked a lot. Unlock everything, one
  payment." after the third walk, which is not "a lot" and sounds like a
  reprimand. It sits between the chips and the Share button and pushes the main
  action down. The confetti falls over the heading, the stats line and the
  card's text for the first seconds, so the heading is hard to read in the
  first frame (and the share card has "offlead" crossed by pieces). The
  share card is the first thing on the summary, which is right, but the
  walk's own numbers are only on the card.
- **Direction:** move the nudge below Save image; rewrite it in the §9 voice
  ("Enjoying it? Unlock keeps all your walks."); confetti behind the
  content, shorter, off under reduced motion (already) and skipped at 200%.

### 10. Walks list

- **Where:** `app/06-walks-locked--light.jpg`, `app/06-walks-200pct--light.jpg`.
- **What:** every row is a card with the same name ("Clapham Common loop"),
  a date at about 12 px and "2.8 km · 41 min"; no route thumbnail, no way to
  tell two walks apart. The month header's "1 walk" count wraps into two lines
  at 200%. The free cap is an inline "Unlock to see all your walks" row after
  the fourth walk, the same weight as the rows around it.
- **Direction:** a small route thumbnail on each row (the app draws the
  route already); date first, name second; the count on the same line as the
  month or under it; the cap as a dim row that shows how many are hidden.

### 11. Settings: one long scroll, and the Unlock row is not an action

- **Where:** `app/14-settings-tall--light.jpg` (the whole screen on a tall
  viewport), `app/08-settings-locked--light.jpg`,
  `app/08-settings-unlocked--light.jpg`.
- **What:** ten sections in one column, about 2.5 screens at 375 px: Theme,
  Distance, Walking pace, Offlead Unlock, usage counts, About, My places,
  Export, Your data, and a "Developer pages" link at the foot. Three of them
  open with a paragraph of five to seven lines (My places is the longest) and
  the sections look alike, so nothing says what matters. The Unlock row sits
  fourth, as a quiet pill labelled "Offlead Unlock: £4.99" (it reads as a
  price tag, not as an action) above "Restore purchase". Unlocked, it is one
  line: "Unlocked. Thank you." "Delete all data" is a full-width mint button
  styled like the Unlock pill, so a destructive action and the purchase look
  the same. (The 375 px viewport shots in `08-*` cut the page off at the first
  screen; use `14-settings-tall`.)
- **Direction:** Unlock first, in a card with a one-line promise and a real
  button; group into Walking, Appearance, Privacy and data, About; one-line
  helper text with the rest behind "Learn more"; Delete in the danger style
  and last; confirm "Developer pages" cannot ship in the release build.

### 12. Walk detail shows an outline, not a route

- **Where:** `app/06-walk-detail--light.jpg`, `app/05-summary-full--light.jpg`.
- **What:** the route preview on the walk detail and in the summary card is a
  thick outline floating on a plain panel: no streets, no park, no start
  marker. **Caveat:** the fixture walk is a synthetic rounded shape, so I
  cannot say what a real walk looks like; but even so, there is no map under
  it, and the unlocked Stats screen does have a map. The Time stat is a card
  of its own with a third of the height of the screen; Delete walk is a small
  centred text link.
- **Direction:** the route on the same map style as the loops screen, in a
  fixed-height frame with the start dot; the four stats as one 2 x 2 grid.
  Re-capture with a real London route.

### 13. Walking screen

- **Where:** `app/04-walking-start--light.jpg`, `app/04-walking-midway--light.jpg`.
- **What:** (a) the "Keep this screen on" notice is the web build's; it does
  not exist in the Android app (the Play-screenshot spec dismisses it), so it
  should not be in the evidence or the web demo; (b) midway the map is
  zoomed so close that the loop is a diagonal line ("70% of the loop"); (c) a
  bare "Bin" link sits under the buttons with no icon or explanation; (d) Time
  and Distance are good, large and legible, but the "Clapham Common and the
  ponds" title and "70% of the loop" are small and low-contrast.
- **Direction:** zoom to show the next stretch and the way back, not the
  position only; replace "Bin" with a labelled "Mark a bin" or move it into the
  map controls; give the progress bar its label at `small`. Walking states
  other than recording were not captured (see README).

### 14. Site: dark phones on a light page, and a long page

- **Where:** `site/home-375-light-02.jpg` to `-09.jpg`; heights in
  `site/home-375-light-height.txt`.
- **What:** every phone mock-up is the dark theme, even on the light site,
  so the page never shows the light app that most people will see. At 375 px
  the page is 9,586 px, twelve screens, for eight beats of the same layout: a
  heading, a paragraph, and a phone. The headings ("Three steps. Zero
  sign-up.") are good; the paragraphs are long (Loops: six lines, with a
  magenta aside on "estimate").
- **Direction (X2):** swap the phone's screenshots with the page theme; cut
  the paragraphs to two lines; one beat can carry two phones.

### 15. Loops: four problem states, one picture

- **Where:** `app/03-loops-none--light.jpg`, `-offline-`, `-busy-`, `-error-`,
  `-loading-` (and `-dark`).
- **What:** the four failure states all show the same map, the same sitting
  Teemo and one sentence; only the words differ. The map is empty apart from a
  start dot, with no hint of what the user can do other than two buttons. The
  loading state clips the sniffing Teemo at the bottom edge. The "none" state
  swaps which button is primary compared with "offline" and "busy" (Try again
  is secondary there).
- **Direction:** a different Teemo pose for offline (no signal) and for
  "none" (shrug); put "Change time" first in the states where the cause is the
  time or place, "Try again" first where the cause is the network; keep the
  words (they are on voice).

## Low

### 16. Dark map

- **Where:** `app/03-loops-ready-locked--dark.jpg` and the other dark loops
  shots.
- **What:** the basemap is near-black and the roads and park shapes are only a
  few percent lighter, so the route is clear but the place is not: no sense of
  where the park is. Light is much better.
- **Direction:** lift the dark map's land and park fills one step (§1 "Map
  style"), and the label colour.

### 17. Loops sheet details

- **Where:** `app/03-loops-ready-locked--light.jpg`.
- **What:** the sheet heading ("Three loops ready. Swipe or tap the dots to
  compare.") is an instruction in `subtitle` size across two lines; the dots
  are about 6 px (the tap area is not visible); "Send this loop" is a quiet
  text row between the dots and the buttons; the map controls (back, options,
  zoom, info) are five floating circles on the map's top edge.
- **Direction:** a short heading ("3 loops, 40 min"); the hint only for the
  first view; move Send into the card's menu.

### 18. Stats, unlocked

- **Where:** `app/07-stats-unlocked--light.jpg`.
- **What:** the five stat cards sit in two two-column grids and leave one cell
  empty each time (Time); "Average per walk" repeats the same numbers when
  there is one walk; "2 days in a row" is a faint line at `small` under the
  title; the "all walks" map (the thing that makes Stats worth having) is
  below the first screen, followed by Favourite spots and New parks as plain
  list rows (`app/14-stats-tall-unlocked--light.jpg`).
- **Direction:** four cards or a full-width one; hide averages under three
  walks; the streak as a chip; the map directly under the range selector.

### 19. Intro

- **Where:** `app/01-intro-step1--light.jpg`, `app/01-intro-step2--light.jpg`.
- **What:** about a fifth of the screen is empty between the paragraph and
  Next; step 1 uses the same illustration as Home. Step 3 was captured but not
  reviewed in detail.
- **Direction:** move the copy to the middle or make the picture larger; a
  different picture from Home.

### 20. Shared loop

- **Where:** `app/12-shared-loop--light.jpg`.
- **What:** the two-line underlined map credits sit over the lower map edge and
  the top of the sheet. The sheet itself is clear ("A loop from a friend",
  "Start walk" and "Not now"). The invalid-link state
  (`app/12-shared-loop-bad-link--light.jpg`) was captured and not reviewed.
- **Direction:** the "i" credits control the loops screen has (C3).

### 21. Legal pages

- **Where:** `site/privacy-375-light.jpg` (about 12,000 px tall at 375 px).
- **What:** a single column with a table of contents at the top; no
  collapsing, no back-to-top. I looked at the proportions, not the text.
- **Direction:** collapsible sections, "Back to top", a short summary box at
  the top (it has one: "The short version").

### 22. Desktop width of the app

- **Where:** `app/13-home-desktop-1280--light.jpg`.
- **What:** the web build is a 400 px column in a white page. The release is
  Android-only (decision 74), so this only matters to people who open a loop
  link on a computer.
- **Direction:** leave, unless the shared-loop page gets a desktop treatment.

## Across the whole app

- **Colour and contrast:** light and dark tokens are applied consistently, and
  the mint primary with dark text in dark mode works. The weak spots are the
  dark map (16), the small low-contrast secondary lines on the walking screen
  (13), and the faint streak line (18). No measurements were taken; X1 should
  run the axe and contrast pass again over the new tokens.
- **Type scale:** headings sit lower than §2 asks on Home (7); the `caption`
  size is used for the walk-row metadata and the summary footnote, which §2
  says is for badges and tab labels, "never paragraphs".
- **Consistency, app and site:** same fonts, colours and Teemo, but the site
  shows only dark phones (14) and its footer Teemo is broken (1). The site's
  "Instagram Story card" and the app's "Share to stories" name the same thing
  differently.
- **Empty states:** Walks and Stats have one (Teemo lying down, a sentence and
  "Find a walk"); both are good. Free Stats has none worth the name (6).
- **Copy:** warm and short, on the §9 voice, except the nudge (9) and the
  "Offlead Unlock: £4.99" label (11).

## What X1 should decide first

1. Paywall: modal or sheet, and what the carousel shows (5, and §11's status box).
2. What the free user sees on Stats, Walks and the loop card (6, 8, 10): this is
   the whole conversion story.
3. The site's first viewport at 375 px: header, action, product (2, 3).
4. A large-text rule for the loops sheet and the paywall (4, 5).
5. Home: launcher or poster (7).
