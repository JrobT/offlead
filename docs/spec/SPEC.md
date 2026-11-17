# Offlead: Product Spec

> **Status:** approved; living spec · **Updated:** 2026-11-01
> **Design system:** [`/DESIGN.md`](../../DESIGN.md) · **Moodboard:**
> https://claude.ai/artifact/YA8gU9WgaUu44MEygsVZDJ
> (source: [`design-directions.html`](design-directions.html))

---

## 1. Summary

**Pitch:** Offlead finds dog walks that fit the time you have, starting from
your front door. Tell it "40 minutes" or "6,000 steps" and it gives you three
loops through parks, trees and off-lead-friendly green space in seconds. Then
it guides and records the walk, and turns it into an Instagram Story worth
posting.

**How might we** give a dog owner in an unfamiliar place a walk of exactly
the time they have, through the greenest, most dog-friendly ground nearby,
in seconds?

**Platforms:** Android (Google Play) is the product; the website is a brand page that sends people to it (decision 74), from one
codebase. iOS is out of scope (App Store cost).

**Stage:** a public product, built solo by an engineer with 10+ years'
experience, with AI writing the code. Running costs use free tiers only.

- **Build time:** release 1 is about 1–2 weeks of AI-assisted build.
- **Public Android release:** about 3–4 weeks away, because of the Play
  closed test.

**Origin:** the founder moved to London with Teemo, a 3-year-old black
Labrador. They couldn't recreate their usual 40-minute green, off-lead loop
without planning it by hand in a maps app.

### Goals (release 1)

- From a time or step goal, offer 3 green loops from the user's location in
  under 10 seconds.
- Guide and record the walk, including with the phone in a pocket (Android).
- Turn every walk into a shareable Instagram Story card.
- Keep a history and stats of walks on the device.

### Non-goals (release 1)

- Accounts, sync, social features, iOS, a hosted web app (see §6 Not doing and decision 74). Payments: only the one-time Offlead Unlock on Google Play (decision 75).
- Tracking individual dogs: Offlead records walks, not dogs.

---

## 2. Problem and users

### Personas

- **The new arrival:** has just moved to a city with their dog and doesn't
  know the area. This is the founder and Teemo.
- **The professional dog walker:** walks several dogs and needs reliable
  routes of a set length. (Pro features come later; they use the core app
  today.)
- **The holidaymaker:** staying somewhere unfamiliar with their dog.

**Their morning:** they open the app that morning, find a walk, go on it, and
post it to Instagram.

### How they solve it today

| Tool                               | What fails                                                                                                                                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Maps / online mapping tools | Planning is manual; there's no way to ask for "a 40-minute loop through green space".                                                                                                     |
| AllTrails                          | Community-posted routes only, so few in cities and never from your door. Shows estimated time but can't filter by it; no step goals.                                                      |
| Strava routes                      | Great Instagram sharing, but built for running; doesn't look for parks or dog-friendly ground. Crowded with legacy features.                                                              |
| Pawmi                              | Plans 3 dog loops, but from a breed goal, not time or steps. The off-leash filter is paid, the free tier allows 3 routes a month, and it asks for breed, age and weight before first use. |
| Daily Wander, Amble, Trail Router  | Timed or green loops, but nothing for dogs (and Daily Wander and Amble are iPhone-only).                                                                                                  |

**Positioning:** time or steps in, dog-first green loops out, from your door,
free, no forms.

### Why now

The founder has the problem first-hand and the skills to build it. No app
combines timed loops from your door, dog-first routing and Strava-quality
sharing, and none does it in the UK.

---

## 3. Success metrics

| Metric        | Target                                                                                     | How measured                                                                     |
| ------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Founder habit | Founder walks an Offlead loop ≥ 5 days a week for 4 weeks in the first month               | `walk_completed` events from the founder's install                               |
| Friends       | ≥ 3 friends active weekly within 3 months                                                  | Not measured: counters are plain daily tallies, with no install id (decision 67) |
| Loops walked  | ≥ 40% of shown loop sets lead to a walk                                                    | `walk_started` ÷ `loops_shown`                                                   |
| Share rate    | ≥ 1 in 10 completed walks shared                                                           | `share_sent` ÷ `walk_completed`                                                  |
| Speed         | Loops on screen in < 10 s (p90, 4G)                                                        | `loops_shown.latencyMs`                                                          |
| Fit           | ≥ 90% of shown loops within ±10% of the target time when walked                            | Recorded duration vs. target                                                     |
| 1-year goal   | At least 100 weekly walkers, and the owner still walking with Offlead weekly (decision 54) | —                                                                                |

---

## 4. Direction chosen

**A: a loop-first walk journal, with dog pins.**

- Generate great green loops from your door, then follow, record and share
  them in the app.
- Suggest fresh routes by default; favourites repeat with one tap.
- Dog places (water, dog bins, dog parks, dog-friendly pubs) appear as pins
  on and around the loop.

### Variations considered

| #   | Variation                                              | Outcome                                                                                                              |
| --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 1   | 10x simpler: generate a loop, hand off to Google Maps  | Rejected as a hand-off: the loop _is_ the product and must be followed in the app (a hand-off also breaks tracking). |
| 2   | Opposite: "spots, not routes", a map of dog places     | Folded in as pins on and around loops.                                                                               |
| 3   | Pro dog walkers (multi-dog, client reports)            | Later: a different business; prove the consumer app first.                                                           |
| 4   | "Strava for dogs": track, stats, share                 | The core of the chosen direction.                                                                                    |
| 5   | "New sniffs every day": prefer unwalked, varied routes | In: variety is the default, with favourites.                                                                         |
| 6   | Quiet mode for reactive dogs                           | Later, as a route option. A possible way to stand out.                                                               |
| 7   | "Arrive anywhere": holiday mode, short drive           | Later, as a route option.                                                                                            |

### Directions compared

|                      | A. Loop-first walk journal                                                    | B. Dog map                                         | C. Pro walker tool                                     |
| -------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| Value                | Daily habit for every owner                                                   | Strong for newcomers, fades once you know the area | Painkiller with willingness to pay, but a small market |
| Hardest part         | Loop quality; background GPS on Android                                       | Patchy off-lead data                               | Business software                                      |
| Why switch           | Nothing else makes a timed loop from your door; Strava-grade sharing for dogs | Replaces Googling and Facebook groups              | Replaces WhatsApp photos and manual logs               |
| Fit for a solo build | Good                                                                          | Medium                                             | Poor                                                   |

**Why A won:**

- It serves every persona every day.
- Its core, a timed green loop from your door, is something no current tool
  does well.
- Sharing gives built-in growth.
- B's best part costs little to include, because the same map data contains
  dog places.

---

## 5. Assumptions to validate

| #   | Assumption                                                                                      | Cheap test                                                                       | Status                                                               |
| --- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | Open map data supports green loops within ±10% of target time in UK cities                      | Spike: 20 loops from 5 London addresses; founder walks 3                         | To test (first build task)                                           |
| 2   | Off-lead suitability can be estimated from map data (park size, distance from roads, dog parks) | Score 10 parks the founder knows; compare with the founder's judgement           | **Highest risk:** only 13 London features are tagged `dog=unleashed` |
| 3   | Users keep using generated loops after week 1                                                   | Founder's 4-week usage, with variety on                                          | To test                                                              |
| 4   | People share walks to Instagram Stories                                                         | Share rate among friend testers ≥ 1 in 10 walks                                  | To test                                                              |
| 5   | A step goal converts to distance accurately enough (0.7 m per step)                             | Compare with the phone's step counter on 5 walks                                 | To test                                                              |
| 6   | Free tiers cover the first ~1,000 users                                                         | Count openrouteservice calls per generation and Worker requests during the spike | Likely; see §16                                                      |
| 7   | Background recording survives Samsung battery optimisation on the A15                           | One 40-minute walk with the screen off                                           | To test early                                                        |

---

## 6. Scope

### Jobs to be done

1. **Get a walk now:** "I have 40 minutes" or "I want 6,000 steps" → loop
   options from here.
2. **Walk it:** follow the loop without getting lost, with dog spots along
   the way.
3. **Remember it:** the walk is recorded, with time, distance, steps and
   route.
4. **Show it off:** an Instagram Story card that looks great.
5. **See the pattern:** history and stats of my walks.

### Release 1

**The Android app** (decision 74: the hosted web app is retired; the same code
still runs the app, it is just no longer published as a site):

- Time goal (20 / 40 / 60 / custom minutes) or step goal → 3 green loops
  from your current location or a typed postcode.
- Loop cards: time, distance, estimated steps, % green, off-lead estimate,
  dog pins. Shuffle for a new set. Fresh loops are preferred by default.
  **Unlock:** off-lead likely badges and dog-spot pins are locked; loop
  options (well-lit, paved, hot day, fewer likely meeting points) are locked;
  the free tiers are always available.
- Guided walk: live position, progress, an off-route nudge, and "Find a way
  home from here".
  **Unlock:** loop options (well-lit, paved, hot day, fewer likely meeting
  points) are locked; the base loops (time or steps, three with green scores
  and the map) are free.
- Recording, a walk summary and an anonymous off-lead report.
  **Unlock:** locked badges and pins are hidden; loop options are hidden.
- Share composer: graphic and photo styles, shared through the system share
  sheet.
  **Unlock:** share-card layouts 2 and 3 and the photo on the card are
  locked; layout 1 is free.
- History, favourites and stats (steps, distance and time by walk, week,
  month and year; a map of all your walks; favourite spots; new parks
  discovered), all stored on the device.
  **Unlock:** history beyond the last 5 walks is locked; the last 5 walks are
  free. The free Stats tab shows this week's own walks, distance and time and
  one card for what Unlock adds (month and year, averages, the map of all
  walks, favourite spots, new parks); the rest of the stats screen is locked
  (decision 79). Favourites beyond 3 are locked; 3
  favourites are free.
- My places: the walker's own pins (a good bin, a gate that sticks), added by
  pressing and holding on the map or with the "Drop a place here" control;
  they stay on the phone and go into GPX files as waypoints.
  **Unlock:** places beyond 3 are locked; 3 saved places are free.
- Teemo mascot moments, light and dark themes, reduced-motion support.
- Settings: units (km default, miles option), theme, pace calibration,
  delete all data, map credits, legal pages.
- Free to download, with one optional one-time in-app purchase, "Offlead
  Unlock" (£4.99, Google Play Billing; decision 75).
  - A single non-consumable in-app purchase, product ID `offlead_unlock`.
  - Google Play Billing only (no web checkout, no accounts, no ads, no
    subscription).
  - Restore via the Google Play account that made the purchase.
- Recording continues with the screen off (a foreground service started by
  "Start walk").
- **Unlock:** GPX export (one walk and all walks from Settings) and
  send-a-loop links are locked; the 3 saved places are free.

**Unlock flow:** tapping a locked control opens the Offlead Unlock bottom
sheet (DESIGN.md §11). It shows what is included, the real price from Google
Play, and a single "Unlock for £4.99" button. On success, the feature
unlocks immediately; the sheet closes, and the user carries on where they
tapped.

**The website** (Cloudflare Pages at https://offlead.uk, decision 76):
a one-page brand site with a WebGL "living map" hero that markets the app
and sends people to Google Play (F12, decision 81), plus the privacy policy and terms the Play
listing links to. It has no app, no accounts and no checkout.

**Coverage:**

- Loops and % green work worldwide wherever OpenStreetMap has walkable paths.
- Dog pins and off-lead estimates: the UK at launch.
- Elsewhere, cards say "Dog spots aren't mapped here yet."

**Data design:** local walks use stable IDs (UUIDv7) and a versioned schema
that can be uploaded unchanged in release 2.

### Release 2

- Accounts (Google or email link). On first sign-in, all local walks upload
  automatically.
- Synced history.
- Shareable public walk links.
- Dog data for more countries (one config line each).

### Later

- Short-drive start points and holiday mode.
- Quiet mode for reactive dogs.
- Pro-walker features (multi-dog, client reports).
- Free additions (nearest bin, fix-the-map link to OpenStreetMap, private pins, lit and paved loops, open access land, anonymous place reports): `tasks/plan.md` (local only, not in git) §3.

### Not doing (with reasons)

| Feature                                                          | Why not                                                                                                                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS                                                              | App Store cost.                                                                                                                                                            |
| Social feed, followers, likes, comments                          | Instagram is the social layer; our own would need moderation and would start empty.                                                                                        |
| User-submitted routes or reviews                                 | That's AllTrails' model; it needs moderation and scale. Our value is _generated_ routes.                                                                                   |
| Turn-by-turn voice navigation                                    | A line on the map plus an off-route nudge is enough for a 40-minute loop.                                                                                                  |
| Wearables / Health Connect step sync                             | Step goals convert to distance; reading real step counts comes later, if ever.                                                                                             |
| Dog profiles                                                     | Offlead records walks, not dogs.                                                                                                                                           |
| Hosted web app                                                   | Android is the product; the website is a brand page that sends people to Google Play (decision 74).                                                                        |
| Offline maps                                                     | A large job, and city parks almost always have signal. Walks still record offline.                                                                                         |
| Reminders and marketing notifications                            | Against "never demanding"; the only notification is the walk-in-progress one.                                                                                              |
| Admin UI                                                         | Bad reports are removed in the Cloudflare D1 console.                                                                                                                      |
| Reports about individual dogs or people (e.g. "a bully XL here") | Targets an owner or breed type in a real place: harassment, wrong accusations, stale in minutes, constant moderation. Places (bins, hazards) are fine: `tasks/plan.md` §3. |

### Accounts and roles

- Release 1: no accounts; a single user per device.
- Release 2: optional sign-in to save and sync. No teams, no roles, no
  multi-tenancy.

---

## 7. User journeys

### J1: Find a loop (first visit to "got value")

1. Open Offlead.
   - **First run only: a short intro** (`/welcome`, full screen, no tab
     bar; T34). Three steps, each with "Skip" and a "1 of 3" marker:
     1. What Offlead does: "Walks that fit your morning", Teemo on the
        illustrated map with a loop drawing itself.
     2. The privacy line (decision 67): the server only sees a ~500 m
        square and a distance bucket; your exact spot and your walks stay
        on the phone. The map shows one grid square picked out.
     3. The location explainer of step 2, so the system prompt comes with
        its reason. "Use my location" asks once, then goes home; "Type a
        postcode instead" goes home, and a chip then opens the postcode
        field straight away.
   - Skip or the last step lands on Walk and the intro never shows again
     (a `localStorage` flag, `offlead.introSeen`; "Delete all data" clears
     it with the other `offlead.` keys). Android Back on the intro leaves the
     app, as on Walk. Deep links (a loop link, Settings) skip it.
   - **Walk (home).** Teemo stands on an illustrated map (a drawing in the
     map style's colours: park, wood, water, roads and a berry loop; not a
     real map, because nothing is known about where you are yet, and no
     tiles are fetched). The map fills the height the controls leave, so the
     screen is never empty and the controls sit lower, nearer the thumb;
     it never shrinks below 176 px, and the page scrolls instead.
   - Teemo greets you by the time of day: "Morning! How long have you got?"
     (Morning from 4:00, Afternoon from 12:00, Evening from 17:00).
   - Time chips: 20 / 40 / 60 / custom. They share the row's width and
     wrap at large text sizes.
   - A Time / Steps toggle.
   - The last goal is preselected on later visits.
   - Under the chips, while nothing is chosen, a quiet privacy line: "Loops
     are planned round a ~500 m square. Your walks stay on this phone."
2. **First run only:** a location request with a one-line reason (in the
   intro, or on Walk after a chip if the intro was skipped). If you
   refuse, a postcode field appears ("No problem. Type a postcode and we'll
   start from there.").
3. Tap a chip. Teemo sniffs ("Teemo's sniffing out loops near you…") and
   **3 loop cards** appear over the map within 10 s.
   - The first loop's route draws itself.
   - Swiping between cards flies the map to each loop.
4. **Edge cases:**
   - Fewer than 3 good loops: show what was found, plus "Try 30 or 50
     minutes for more."
   - No signal: a banner with Retry.
   - Routing limit hit: "Busy morning. Try again in a minute."
   - Outside the dog-data coverage: loops show without pins, with "Dog spots
     aren't mapped here yet."
5. Tap **Start walk** (3 taps from opening the app: chip, choose card,
   start).

### J2: Walk with live guidance

1. Android starts a foreground service and shows a persistent notification
   with elapsed time and distance. In the web build (dev and e2e only;
   decision 74), the screen is kept awake if the browser allows it.
2. The map follows the walker, the walked part of the loop fills, and the
   progress bar advances.
3. More than ~40 m off the loop: a soft vibration and a "Back this way"
   arrow.
4. Off the loop for more than ~1 min: offer "Find a way home from here",
   which is worked out on the phone and leads back to the start. Recording continues either way.
5. **Problems along the way:**
   - Signal lost: recording continues; map tiles for the loop area were
     cached before the start.
   - Weak GPS: "GPS is weak here. We'll keep recording."
   - Permission revoked: pause the recording and explain how to restore it.
   - Battery saver on: warn that recording may stop.
6. Within ~30 m of the start after at least 50% progress, or after tapping
   **End**: go to the summary.

### J3: Summary, off-lead report and share

The summary is the share card (S1, decision 72): the screen is for looking back
at the walk and sharing it.

1. The walk is saved before anything else (it is finished as the walk ends).
   Teemo celebrates and confetti fires once (static pose and no confetti with
   reduced motion). A close (X) at the top goes back to Walk.
2. **The card leads:** the live story-sized share card, drawn by the share
   renderer and scaled to fit (the same pixels that are shared). Its route
   draws in and its numbers count up. Swipe between its 3 layouts (or tap the
   dots, or use the arrow keys).
   - **Add a photo** on the card puts the walker's own photo behind it (the
     photo style); **Remove photo** goes back to the graphic card.
   - **Heart** on the card saves the loop to favourites, and takes it out
     again. Walks under 5 minutes ask "Save anyway?" first. A free walk (no
     loop) has no heart.
3. **Achievement chips** under the card: at most 3, worked out on the phone
   from its own walks (no server), and only when true: "First walk",
   "3 new parks", "Longest walk this month", "Greenest walk this week". A
   short line under them gives the parks passed and says steps are estimated.
4. **Share to stories** (the one primary action) opens the system share sheet
   with the story-sized card (Instagram, WhatsApp and the rest appear in it).
   On Android this is `@capacitor/share`; the web build (dev and e2e only;
   decision 74) uses Web Share with files, or downloads the image. **Save
   image** saves the card to the device.
5. **Optional, one park at a time:** "Was off-lead OK in [park]?"
   (Yes / No / Not sure), sent as an anonymous report. Then: "Thanks, that
   helps the next walker."

### J4: History and stats

1. **Walks** tab: favourites at the top, then history grouped by month.
2. Tap a walk to see its recorded track on a map, its stats and **Walk this
   loop again**.
3. **Stats** tab: steps, distance and time per walk, week, month and year;
   a map of all your walks; favourite spots (most-visited parks); new parks
   discovered.
4. Empty states: Teemo, "Your walks will live here.", and **Find a walk**.

### J5: Unlock Offlead

> **Decision (2026-11-01, U3 review):** the paywall is a centred modal (a
> lazy-loaded React Aria modal, at most 420px wide, scrolling past 85svh), not
> a bottom sheet. DESIGN.md §11 describes it as built.

1. Tap a locked control (off-lead badges, dog-spot pins, loop options,
   share-card layouts 2 or 3, the photo on the card, history beyond 5 walks,
   the stats screen, favourites beyond 3, saved places beyond 3, GPX export,
   a send-a-loop link), or the "Offlead Unlock" row in Settings.
   - A small pill "Unlock" with a Phosphor `Lock` glyph appears on the
     control (a **lock chip**). The control works as normal; it is not
     greyed out.
   - The lock chip has an accessible name:
     "`<feature>`, locked. Opens Offlead Unlock."
   - `<feature>` is always the feature's one name (decision 82): Off-lead
     spots, Loop options, Share cards, Full history, Stats, Unlimited places,
     GPX export, Loop links. A lock that is a line of text says
     "`<Name>` comes with Offlead Unlock" ("come" for the plural names).
2. The Offlead Unlock modal rises (DESIGN.md §11). Opened from a lock, it
   says "`<Name>` comes with Offlead Unlock" above the headline:
   - Teemo sits beside the headline.
   - Headline: "Unlock all of Offlead."
   - Sub-headline: "One payment. Yours for good. No subscription."
   - A swipeable row of feature cards (a name and a line each), opening on
     the feature the user tapped.
   - An "Everything included" list of 6 ticked rows.
   - A full-width price button "Unlock for £4.99" (price from Google Play).
   - Text buttons: "Restore purchase" and "Not now".
   - A Terms link.
3. Tap "Unlock for £4.99":
   - State changes to "Waiting for Google Play…".
   - On success: "Unlocked. Thank you, Teemo says woof." Teemo celebrates,
     lock chips turn into open locks and fade, the sheet closes after about
     1.2 seconds, and the user carries on on the feature they tapped.
   - On cancel: silent (no state change).
   - On failure: "That didn't go through. You haven't been charged." with
     "Try again".
   - On pending: "Your payment is pending. We'll unlock Offlead as soon as
     Google confirms it."
4. **Restore purchase** from a new phone:
   - Checks the Google Play account for the `offlead_unlock` purchase.
   - If found: "Welcome back. Offlead is unlocked." and unlocks everything.
   - If not found: "We couldn't find a purchase on this Google account."
     with "Not now" and "Try again".
5. **Summary nudge:** after walks 3, 10 and 25, if the user has not yet
   unlocked, a single summary appears: "You've walked a lot. Unlock
   everything, one payment." At most one per 14 days; never again after two
   dismissals.

---

## 8. Features

Each feature lists its acceptance criteria. "Reference phone" means the
founder's **Samsung Galaxy A15** on 4G.

### F1. Goal input

_As a dog owner, I want to say how long I have, or how many steps I want, so
the walk fits my morning._

- Chips 20 / 40 / 60 min are visible on open; "custom" opens a picker
  (10–120 min in steps of 5).
- The Steps toggle switches the chips to 3,000 / 5,000 / 8,000 / custom
  (1,000–20,000).
- The last goal is remembered and preselected.
- **Conversion:** target distance = minutes × calibrated m/min (default 72)
  or steps × calibrated m/step (default 0.7). Results are accepted if they
  are within 0.9–1.1 × the target. Unit-tested in `packages/core`.
- No form or sign-up appears before the first loop.

### F2. Start point

_As a newcomer, I want loops from where I am, or from an address I type._

- First run explains location use in one line before the system prompt.
- If permission is refused or fails, a UK postcode field appears and is
  validated. The app looks it up on the phone, in the file for its area
  (`/pc/<release>/SW.json`, from OS Code-Point Open; Northern Ireland by
  sector, from OpenStreetMap) fetched from our own site or built into the
  Android app, so the postcode never leaves the phone (decision 67;
  runbook, "Postcode data").
- On Android, "Start walk" uses precise location. The goal screen works
  with approximate location.

### F3. Loop generation and scoring

_As a walker, I want three good loops, not "go to the nearest park"._

- The client calls `POST /loops {cell, targetMeters}`, where `cell` is the
  ~500 m grid square the walker is in, never a position, and `targetMeters`
  is the Worker's distance bucket (`targetBucket`), never the walker's own
  target (decision 67). The park-scores box and the dog-data reads for
  scoring are built from the square and the bucket too. The
  Worker plans loops from the square's centre, so a loop starts at its point
  nearest the walker. It fans out 6–8 round-trip foot requests with different
  seeds and returns the candidates.
- **Worker cache:** results are cached for 24 h, keyed by grid
  square plus distance bucket (a step of about 5% of the target, at least
  50 m), so every walker in a square shares them.
- **Client scoring** (`packages/core`) weighs:
  - % of length inside green polygons (OpenMapTiles `park`/`landcover`,
    plus OS Greenspace in GB);
  - the off-lead estimate or park score;
  - dog pins within 50 m;
  - a penalty for overlap with walks from the last 7 days, unless the loop
    is a favourite;
  - a penalty for out-and-back sections (shape check). The strict shape filter is on, with the road limit at 50%
    (decision 57).
- **Quality bar:** a loop that is mostly retraced (≥ 25% of its length walked
  over again, in any direction, after dead-end spurs are trimmed) or barely green (< 15%) is **never shown**, even if that means
  fewer than 3 loops (decision 42; 10% for walks up to 45 minutes, decision 48).
  Where the ground within 500 m of the start is less green than that, the bar
  is that share, never under 3%, and loops up to 60% on roads may fill a gap;
  loops that clear the usual bars are always picked first (decision 70).
- The best 3 within ±10% of the target that pass the bar are shown. If fewer
  than 3 clear the usual bars, the client requests top-up batches of fresh
  seeds (two up to 45 minutes, one above), each at the length that centres the
  loops already received on the target (decision 70), before showing fewer. It
  then shows what passed and says why, including a "no good loops from here"
  state with alternatives.
- p90 time from tap to cards shown is < 10 s on the reference phone.
- **Shuffle** requests new seeds and excludes the loops already shown.
- Each loop gets an auto-name from the parks it passes ("Common & Pond
  loop").

### F4. Loop options UI

- Each card shows: title, time, distance, estimated steps, % green badge,
  off-lead badge ("Off-lead likely" / "Unlikely" / "Unknown", plus an
  "Estimate" or "Walkers say" label), and pin summary.
- Swiping cards flies the map to that loop (600 ms) and draws its route
  (1.6 s; instant with reduced motion).
- The route line meets ≥ 3:1 contrast against park green in both themes
  (DESIGN.md §1).

### F5. Guided walk and recording

_As a walker with a lead in one hand, I want the app to keep recording with
my phone in my pocket._

- **Starting:** "Start walk" starts
  `@capacitor-community/background-geolocation` as a foreground service
  (`foregroundServiceType="location"`). The manifest must not contain
  `ACCESS_BACKGROUND_LOCATION`.
- **Screen-off accuracy:** a 40-minute screen-off walk on the reference phone
  records a continuous track, with recorded distance within ±5% of the loop
  length.
- **Battery:** a 40-minute walk uses ≤ 8% on the reference phone.
- **Off route:** >40 m off the loop for 10 s gives a haptic and an arrow.
  More than 60 s off offers "Find a way home from here". It is worked out on the
  phone (`packages/core/src/wayHome.ts`): no request, so it is instant, works
  offline and has no loading or failed state (decision 67).
- **Pause and end:** pause stops the distance and time counters. End asks
  for confirmation if under 50% of the loop is done.
- **Offline:** the track is written to IndexedDB at least every 10 s, so a
  crash or kill loses at most 10 s. Map tiles for the loop's bounding box
  are prefetched on start.
- **Web build** (dev and e2e only; decision 74): recording works with the
  screen on. A wake lock is requested and a notice explains the limit.
- **Unlock:** loop options (well-lit, paved, hot day, fewer likely meeting
  points) are locked; the base loops (time or steps, three with green scores
  and the map) are free. Way home is never locked (safety).

### F6. Summary and off-lead report

- The summary leads with the share card (F7), which shows time, distance,
  estimated steps and % green. Under it, achievement chips and a line with the
  parks passed (and "steps are estimated").
  **Unlock:** locked badges and pins are hidden from the summary; loop
  options are hidden.
- **Achievement chips** (S1) come from the phone's own Dexie data, never a
  server, and show only when true; at most 3, in this order:
  - **First walk:** no other finished walk on this phone started before it, and
    no park was first seen before it.
  - **New parks:** "1 new park" or "3 new parks", the walk's `newParks` (first
    visit by this install).
  - **Longest walk this month:** at least one other finished walk started in
    the same calendar month, and this one is longer than each of them at the
    shown precision (0.1 km or mi).
  - **Greenest walk this week:** the green share was measured (not 0), at least
    one other walk in the same Monday-to-Sunday week has a measured share, and
    this one is greener than each of them in whole percent.
  - Weeks and months are the walker's local ones. The walks are read once,
    after the card has started to draw, so the summary never waits for them.
- The off-lead question appears once per park per walk and is skippable.
- `POST /reports {parkId, answer}` carries nothing about the sender. The app
  asks once per park per day, and the Worker caps each park at 20 reports a
  day from everyone (decision 67). A report past the cap gets 409 `conflict`:
  the app counts the park as reported today and says so calmly.
- A park's score uses reports only once it has at least 3. Below that, the
  estimate is shown.

### F7. Share card

- Cards are rendered with Canvas 2D at 1080×1920 after fonts load, in
  3 layouts × 2 styles (graphic / photo).
- **On the summary** the live card is the preview: each layout is rendered
  once per style or photo change (the one shown first, the others when the
  phone is idle) and the same canvas is what Share and Save image export. The
  opening draw-in renders the card once without its route and numbers, then
  animates only those on top of it. The controls on the card (heart, Add a
  photo) are page elements over its empty top and bottom bands, never part of
  the image.
- **Android:**
  - `@capacitor/share` opens the system share sheet with the full 1080×1920
    card PNG. There is no Instagram-specific intent (decision 49).
- **Web build** (dev and e2e only; decision 74): `navigator.share({files})` if
  supported, otherwise download.
- The card shows the "offlead" wordmark, date, time, distance, steps,
  % green, the route shape and Teemo. It never shows the start coordinates
  or a map with streets near home. The route shape is only an abstract line.
- **Unlock:** share-card layouts 2 and 3 and the photo on the card are
  locked; layout 1 (graphic style) is free.

### F8. History and favourites

- Walks are listed newest first and grouped by month; favourites are pinned
  at the top.
  **Unlock:** history beyond the last 5 walks is locked; the last 5 walks are
  free. The free Stats tab shows this week's own walks, distance and time and
  one card for what Unlock adds (month and year, averages, the map of all
  walks, favourite spots, new parks); the rest of the stats screen is locked
  (decision 79). Favourites beyond 3 are locked; 3
  favourites are free.
- Walk detail shows the recorded track, stats and "Walk this loop again"
  (starts F5 with the saved loop geometry, no new generation).
- History of 500 walks scrolls at 60 fps on the reference phone (virtualised
  list).

### F9. Stats dashboard

- Totals and averages for steps, distance and time, by week, month and year,
  with a period switcher.
- A heat-style map of all recorded tracks.
- **Favourite spots:** the 5 most-visited parks.
- **New parks discovered:** a count and list.
- A streak is shown neutrally ("12 days in a row"), with no warnings about
  losing it.
- The empty state appears until the first walk.
- **Unlock:** the full stats screen is locked; the free Stats tab shows this week's walks, distance and time (no steps, no streak, no period switcher) and one card for what Unlock adds (decision 79, as shipped in X1); the last 5 walks are free.

### F10. Settings and privacy

- Units (km / mi), theme (system / light / dark), pace calibration (auto
  from the last 10 walks, or manual), map credits, privacy policy, terms.
- **Delete all data:** a confirm dialog, then IndexedDB is wiped. Server
  reports stay anonymous and are not linked to the user.
- **Unlock:** GPX export (one walk and all walks from Settings) and
  send-a-loop links are locked; the 3 saved places are free.

### F11. Teemo

- Hand-made SVG drawn by the builder from black Labrador references, animated
  with Motion (decision 50, which replaces the Rive plan of decision 34). The
  drawing is path data in `apps/web/src/ui/teemo/art.ts`; the same paths are
  drawn on the share card with Canvas `Path2D`.
- Poses: `idle` (home: breathes, blinks, one wag; still within 5 s), `sniff`
  (loading loops; loops while loading), `celebrate` (walk summary: one hop on
  `spring-teemo`), `rest` (empty states: lying down), `oops` (errors and not
  found: a head tilt). Rive's `point` and a separate `wag` are not drawn:
  loops ready shows the cards, and the wag is part of idle and celebrate.
- Reduced motion shows each pose still. No runtime to lazy-load: a pose is a
  few KB of markup.

### F12. Brand site and legal pages

> **Status (2026-11-01):** the design below ("the living map", decision 81)
> is approved from the V1 mock-up and built (V3 to V6 in `tasks/plan.md`,
> checks in `docs/evidence/V6/`). Google's official badge is not in yet, and the
> QR code shows once Play is live.

- **One page at `/`** (the old `/landing/` redirects to it), built as
  DESIGN §10: a fixed navbar with anchors (How it works · Features · Privacy
  · Pricing) and the Play button; a full-screen hero whose WebGL2 map of a
  real London park (Clapham Common, from OpenStreetMap) draws a berry loop
  that the 20 / 40 / 60 min chips redraw; a pinned "How it works" scene
  (not pinned on a phone, where the steps simply follow each other); "Why
  variety" ("New paths, new smells.", decision 83); a features grid of real
  app crops; Share; Privacy; Pricing (Free and
  Offlead Unlock, "£4.99 on Google Play"); a finale with the 2D Teemo; and a
  solid footer that is always at the bottom. The Google Play button (the
  official badge) is in the navbar, the hero and the finale, with a QR code
  for screens with a mouse. Until the listing is live the button reads
  "Coming soon to Google Play".
- **No email address on the website** (decision 81). The contact email is in
  the privacy policy, the terms and the Play listing.
- It works without WebGL, without JavaScript, with save-data and with
  reduced motion (a poster image of the map, the same words and screens, a
  "Pause motion" button, motion off). All the words are real HTML. No
  cookies, no trackers, no forms; the Play link carries a `referrer` tag so
  Play Console shows installs that came from the site.
- **Legal pages, kept at the same addresses:** `/privacy/` and `/terms/`, the
  links the Play listing needs (privacy policy: covers location used on the
  device; anonymous reports; anonymous counters; no crash reporting
  (decision 67); purchases, from decision 75). Also kept as routes inside
  the app (`src/legal`). They share the site's navbar and footer.
- `/.well-known/assetlinks.json` and a "Get Offlead to open this loop" page
  for shared loop links, so a link opens the app, or sends the person to
  Google Play (F-links in plan.md, W6). Shared loop links target
  `https://offlead.uk/` through Android App Links. `assetlinks.json` holds
  the Play app-signing key and the upload key (live 2026-11-02; verified on
  the A15 the same day).
- The old PWA: the site ships a service worker that unregisters itself and
  clears its caches, so installs made from the old site stop serving a stale
  app, and the web manifest is removed.

### F13. Dog-data pipeline

- A weekly GitHub Actions job runs per country in `pipeline/countries.json`
  (`["gb"]` at launch):
  1. Download the Geofabrik PBF.
  2. Run an osmium tag filter.
  3. Build GeoJSON, then tippecanoe, then PMTiles.
  4. Upload to R2.
- GB also includes OS Open Greenspace (refreshed April and October).
- The job fails loudly if the output drops more than 20% in feature count
  compared with the previous build.

### F14. Worker API

- `POST /loops`, `POST /reports`, `GET /park-scores?bbox=`, `POST /events`.
  There is no `/geocode` or `/route-home` (decision 67).
- Every request body is validated with Zod.
- CORS allows only the Capacitor origin (`https://localhost`) and, in dev,
  the local dev servers. `https://offlead.pages.dev` is still allowed, and is
  to be dropped 90 days after the old-PWA cleanup.
- **Limits:** the Worker uses no IP address or install id (decision 67). It
  has only global daily caps with a kill switch per feature, plus 20 reports
  a day per park.
- The Worker never logs coordinates.

### F15. Analytics counters

- Events: `app_open`, `loops_shown {latencyMs, count}`,
  `loop_selected {index}`, `walk_started`,
  `walk_completed {durationBucket, completionPct}`, `share_sent {style}`,
  `offlead_report`.
- Events are plain daily tallies (`events_daily`: a count and a sum per day,
  event and bucket), kept 13 months. No install id, no coordinates, no device
  IDs, no third-party SDK.

---

## 9. Screens and information architecture

**Navigation:** 3 bottom tabs, **Walk · Walks · Stats**, with Settings behind
an icon on Walk.

```
Welcome (first run only) ─▶ Walk
Walk (home: goal) ─▶ Route options ─▶ Walking ─▶ Summary (the share card)
Walks (history + favourites) ─▶ Walk detail ─▶ (Walk this loop again ─▶ Walking)
Stats
Settings ─▶ Privacy · Terms · Map credits
Brand site (`/`, static) · Privacy (`/privacy/`) · Terms (`/terms/`)
```

| Screen        | Shows / does                                                             | Empty, loading and error states                                                                                                                   |
| ------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Welcome       | First run: what Offlead does, the privacy line, the location explainer   | Shown once; Skip on every step. Location refused or postcode chosen: Walk, then postcode entry after a chip.                                      |
| Walk (home)   | Teemo on an illustrated map, greeting, chips, toggle, privacy line       | First run: location explainer (unless given in Welcome). Refused: postcode entry.                                                                 |
| Route options | Map + 3 swipeable loop cards, shuffle                                    | Loading: Teemo sniffs, ≤ 10 s. Fewer than 3: show and explain. No signal: Retry banner. Limit hit: "Busy morning…". No dog data: notice on cards. |
| Walking       | Map, walked-part fill, progress, time and distance, pause/end, nudges    | Weak GPS banner; permission revoked; battery saver warning; offline (keeps recording).                                                            |
| Summary       | The share card (3 layouts, a photo, heart), chips, Share to stories      | Under 5 min: "Save anyway?" Web build without file sharing: download. Photo access refused: graphic card only.                                    |
| Walks         | Favourites, history by month                                             | Empty: Teemo + "Find a walk".                                                                                                                     |
| Walk detail   | Track map, stats, Walk this loop again, delete walk                      | —                                                                                                                                                 |
| Stats         | Period totals and averages, map of all walks, favourite spots, new parks | Empty until the first walk.                                                                                                                       |
| Settings      | Units, theme, pace, privacy, delete all, credits, legal                  | —                                                                                                                                                 |

---

## 10. Design direction

**Vibe:** _effortless, thoughtful, joyful._ **Never:** _crowded, generic,
demanding._
**Closing feeling:** "that was easy, and that walk was genuinely good."

### References

| Reference                                                                                                                       | Borrow                                                                                                                         | Don't copy                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| [Strava](https://www.bikeradar.com/news/strava-sticker-stats-spring-2025-updates)                                               | Map-first routes, history, stats, transparent share sticker, swipeable share layouts                                           | Crowded legacy features, guilt-inducing weekly comparisons, paywalled core, orange |
| [Instagram](https://www.meta.com/design-at-meta/blog/behind-instagrams-brand-evolution-movement-inclusivity-and-a-new-purpose/) | Content first, one strong colour used sparingly, minimal chrome                                                                | —                                                                                  |
| [Spotify](https://principles.design/examples/spotify-design-principles)                                                         | "Relevant, human, unified"; strict button hierarchy; one token layer across platforms                                          | Dark-first look                                                                    |
| [Duolingo](https://blog.duolingo.com/shape-language-duolingos-art-style/)                                                       | Mascot craft: few rounded shapes, geometric eyes, strong silhouette; pressable button lip; mascot at moments; space over boxes | Loudness, multicolour, streak guilt                                                |

**Dislikes:** an unmodified component-library look; the stock Google/Material
look; forms before first use.

**The look in one paragraph:**

- **Canvas:** white, with pine green for every action and berry for the
  route line and anything special.
- **Type:** Nunito 900 for headings and big, friendly numbers; Figtree for
  everything else.
- **Shape:** chunky rounded controls that press down onto a 4px lip.
- **Space:** generous; no card borders; the map is the hero.
- **Teemo:** a geometric black Labrador (hand-made SVG, decision 50), appearing at
  moments: greeting, sniffing out loops, celebrating the walk.
- **Motion:** quick and calm in the UI; expressive only in Teemo; the route
  draws itself.
- **Voice:** warm and brief, e.g. "Three loops ready. The middle one passes a
  pond, so expect a wet dog."

All tokens, components, states, motion and microcopy: **[`/DESIGN.md`](../../DESIGN.md)**.

---

## 11. Data model

### On the device (Dexie / IndexedDB; schema v1, uploadable in release 2)

| Entity       | Fields                                                                                                                                                                                                                                                                                                 | Notes                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `walks`      | `id` (UUIDv7), `startedAt`, `endedAt`, `durationSec`, `movingSec`, `distanceM`, `stepsEst`, `goal {kind: 'time' \| 'steps', value}`, `track` (points: lat, lng, t, accuracy), `greenShare`, `parksPassed[]`, `newParks[]`, `loopId?`, `photoRef?`, `schemaVersion`, `syncState: 'local' \| 'uploaded'` | Indexed by `startedAt`.                                   |
| `loops`      | `id` (hash of geometry), `geometry` (encoded polyline), `distanceM`, `estDurationSec`, `greenShare`, `offLead {score, confidence, source: 'estimate' \| 'reports'}`, `pins[]`, `parksPassed[]`, `autoName`, `seed`, `start`, `createdAt`                                                               | Kept if walked or favourited; others purged after 7 days. |
| `favourites` | `loopId`, `savedAt`                                                                                                                                                                                                                                                                                    |                                                           |
| `parksSeen`  | `parkId`, `firstSeenAt`, `visits`                                                                                                                                                                                                                                                                      | For "new parks" and "favourite spots".                    |
| `settings`   | `metresPerMinute`, `metresPerStep`, `units`, `theme`, `lastGoal`, `paceMode`, `shareUsageCounts`                                                                                                                                                                                                       | No install id (decision 67).                              |

### Server (Cloudflare D1)

| Table             | Columns                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `offlead_reports` | `id`, `park_id`, `answer` (`yes` \| `no` \| `unsure`), `created_at`, `day`                    |
| `park_scores`     | `park_id` (PK), `yes`, `no`, `unsure`, `updated_at`                                           |
| `events_daily`    | `day`, `event`, `dim` (bucket or index), `count`, `value_sum` (plain tallies, kept 13 months) |

### Static data (R2, rebuilt weekly per country)

- **`pins-{country}.pmtiles`:** water, dog bins, dog parks, dog-friendly
  pubs, bins (`id`, `type`, `name`, `source`).
- **`green-{country}.pmtiles`:** green polygons with a stable `park_id` and
  name (OSM, plus OS Greenspace in GB).

**Relationships:**

- A walk may follow one loop.
- A favourite points to one loop.
- A loop passes many parks.
- Reports, scores and `parksSeen` are keyed by `park_id`.

---

## 12. Architecture

**Constraints:**

- A solo engineer, with AI writing the code; comfortable with React +
  TypeScript.
- Free tiers only, for ~1,000 users in year one.
- UK first, with a worldwide base.
- Existing (new) personal Google Play account.
- GitHub, Cloudflare and openrouteservice accounts are fine; the domain is
  `offlead.uk` (decision 76).

```mermaid
flowchart LR
  subgraph Device["Android app"]
    UI["React 19 SPA<br/>(Vite, Tailwind, Motion)"]
    DB[("Dexie / IndexedDB<br/>walks, loops, favourites")]
    GPS["Capacitor background-geolocation<br/>(foreground service)"]
    MAP["MapLibre GL"]
    SCORE["Loop scoring<br/>(packages/core + Turf)"]
    UI --- DB
    UI --- GPS
    UI --- MAP
    UI --- SCORE
  end
  subgraph CF["Cloudflare (free tier)"]
    PAGES["Pages<br/>brand site, legal pages, assetlinks.json"]
    W["Worker (Hono + Zod)<br/>/loops /reports /park-scores /events"]
    D1[("D1<br/>reports, park scores, counters")]
    R2[("R2<br/>dog pins + green PMTiles per country")]
    W --- D1
  end
  GH["GraphHopper (self-hosted)<br/>round trip, path-preferring custom model"]
  ORS["openrouteservice (fallback)<br/>round_trip, directions"]
  OFM["OpenFreeMap<br/>global basemap tiles"]
  GHA["GitHub Actions (weekly)<br/>Geofabrik + OS Greenspace → PMTiles"]
  SHARE["System share sheet<br/>(Instagram is one target; decision 49)"]
  PC["Pages /pc/<release>/AREA.json<br/>(OS Code-Point Open, built by the pipeline)"]
  UI -->|HTTPS| W
  W -->|private network / shared secret| GH
  W -->|API key in secrets, fallback| ORS
  MAP -->|vector tiles| OFM
  MAP -->|range requests| R2
  UI --> PAGES
  GHA --> R2
  UI --> SHARE
  UI -->|postcode area file| PC
```

### Loop generation flow

1. **Client:** the goal and the walker's ~500 m grid square (never a
   position) are sent to `POST /loops`.
2. **Worker:** checks the Cache API. On a miss, it asks self-hosted
   GraphHopper for round trips (decisions 45 and 69). If GraphHopper fails, it
   falls back to 6–8 openrouteservice `round_trip` requests with different
   seeds (the free plan allows 50 subrequests per request). It returns the
   candidates.
3. **Client:** fetches green polygons, pins and park scores for the bounding
   box, scores the candidates in `packages/core`, and shows the best 3. The
   Worker's free plan has a 10 ms CPU limit, which is too little for
   scoring.

### Stack (versions checked on npm, 2026-10-27)

| Area           | Pick                                                                                                                                                                                                                                                                                                                                                   | Why it fits                                                                                                                                                                                                                                                                                                                                                                                                                                         | Rejected                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| App            | React 19.3, TypeScript 7.0 (native compiler; fall back to 6.x if a tool lags), Vite 8.3 SPA, React Router 8.5                                                                                                                                                                                                                                          | One codebase wrapped by Capacitor; no server rendering needed                                                                                                                                                                                                                                                                                                                                                                                       | Next.js: its server rendering is unused under Capacitor                                                                    |
| Android        | Capacitor 8.5 + `@capacitor-community/background-geolocation` 1.3.1, `@capacitor/share` 8.0, `@capacitor/haptics` 8.0, a small custom plugin that writes the share file and saves to Pictures                                                                                                                                                          | Free, MIT, one UI; foreground service avoids the background-location permission                                                                                                                                                                                                                                                                                                                                                                     | Expo/React Native (a second UI); TWA (no background GPS); Transistorsoft (~$399)                                           |
| Styling        | Tailwind CSS 4.3 with DESIGN.md tokens in `@theme`; own components; React Aria Components 1.22 for accessible behaviour; Embla Carousel 8.6 for loop cards                                                                                                                                                                                             | Fully custom look with solid accessibility                                                                                                                                                                                                                                                                                                                                                                                                          | MUI/shadcn defaults (the look the founder dislikes); Vaul (unmaintained since Dec 2024)                                    |
| Motion         | Motion 14.7 (`motion/react`); canvas-confetti 1.9                                                                                                                                                                                                                                                                                                      | Calm UI motion; built-in reduced-motion support                                                                                                                                                                                                                                                                                                                                                                                                     | —                                                                                                                          |
| Mascot         | Hand-made SVG Teemo (`src/ui/teemo`), animated with Motion, which the app already ships; the share card draws the same paths with Canvas `Path2D`. No extra runtime (decision 50).                                                                                                                                                                     | No Rive file can be made without the Rive editor, and the founder asked for Teemo to be drawn for him; one drawing serves the app and the share card                                                                                                                                                                                                                                                                                                | Rive (needs editor-made art and a ~330 KB runtime); Lottie (free plan non-commercial, $19.99/mo; slower on low-end phones) |
| State and data | Zustand 5 (walk session), TanStack Query 5 (server calls), Dexie 4.4 (IndexedDB, `navigator.storage.persist()`)                                                                                                                                                                                                                                        | One storage path for web and Android                                                                                                                                                                                                                                                                                                                                                                                                                | Capacitor SQLite (two storage implementations)                                                                             |
| Maps           | MapLibre GL JS 6.16 + OpenFreeMap tiles (global, free, commercial OK, no key) with forked light/dark styles. Fallback: Protomaps PMTiles extract on R2.                                                                                                                                                                                                | Worldwide; no basemap hosting                                                                                                                                                                                                                                                                                                                                                                                                                       | Mapbox (proprietary, paid past 50k loads); MapTiler/Stadia (free tiers non-commercial); London-only self-hosting           |
| Geo            | Turf 7.4 (modular imports) in `packages/core`                                                                                                                                                                                                                                                                                                          | Pure, testable scoring                                                                                                                                                                                                                                                                                                                                                                                                                              | Scoring in the Worker (CPU limit)                                                                                          |
| Routing        | **Self-hosted GraphHopper** (open source, Apache-2.0) with a path-preferring foot custom model: footways, paths and tracks in parks are strongly preferred, main roads penalised, tuned towards the founder's own recorded route. Round trips with about 20 candidates per request. **openrouteservice** hosted API (`api.heigit.org`) as the fallback | Founder approved after the router spike (decision 45). On a fair comparison (8 seeds each, London), GraphHopper's shown loops have 56–69% park paths vs ORS 16–43%, and 27–40% roads vs 55–82%. Its higher pass rate comes from a free length retry, which self-hosting allows; on a first attempt it is level with ORS. Generate rounder loops at source (`round_trip.points` > 2); roundness floor about 0.12. ORS ignores green/quiet weightings | ORS as primary (can't be steered onto paths); BRouter (no loop passed the checks); park-waypoint loops (few pass, spurs)   |
| Backend        | Cloudflare Worker + Hono 4.13 + Zod 4.6; D1                                                                                                                                                                                                                                                                                                            | Free: 100k requests/day, 5M rows read/day, 100k rows written/day, 5 GB                                                                                                                                                                                                                                                                                                                                                                              | Firebase (Functions need the Blaze billing plan); AWS (more setup, download fees on tiles)                                 |
| Hosting        | Cloudflare Pages at `offlead.uk` (decision 76); `offlead.pages.dev` is the project's own address                                                                                                                                                                                                                                                       | Free, same platform                                                                                                                                                                                                                                                                                                                                                                                                                                 | —                                                                                                                          |
| Data pipeline  | GitHub Actions + osmium + tippecanoe + `pmtiles` CLI                                                                                                                                                                                                                                                                                                   | Filters others' data; no mapping by us                                                                                                                                                                                                                                                                                                                                                                                                              | Live Overpass (usage policy)                                                                                               |
| Errors         | None: no crash reporting (Sentry removed, decision 67). Android vitals in the Play Console                                                                                                                                                                                                                                                             | Nothing of ours to collect; Play shows crashes                                                                                                                                                                                                                                                                                                                                                                                                      | —                                                                                                                          |
| Tooling        | Node 24 LTS, pnpm workspaces, ESLint 10 + Prettier 3.9 (`eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`), Vitest 5.0 (+ `@cloudflare/vitest-pool-workers`), Playwright 1.64 (+ `@axe-core/playwright`)                                                                                                                                           | Familiar from Verity; strong guardrails on AI-written code                                                                                                                                                                                                                                                                                                                                                                                          | Biome 2.6 (only partial coverage of the React Hooks and a11y rules)                                                        |

### Integrations and accounts

- openrouteservice (API key in Worker secrets)
- OpenFreeMap (no key)
- Cloudflare (Pages, Workers, D1, R2)
- GitHub (repo, Actions)
- Google Play Console (existing)
- OS Code-Point Open (postcode positions, downloaded by the pipeline; no key)
- Geofabrik and OS Open Greenspace (data downloads)

---

## 13. Non-functional requirements

| Area                                                      | Requirement                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Accessibility**                                         | WCAG 2.2 AA. axe checks clean in Playwright. Works with TalkBack and keyboard (web). Usable at 200% system text. 48px touch targets. Reduced motion honoured everywhere (DESIGN.md §5). Contrast as per DESIGN.md §1.                                                                                                                               |
| **Performance** (reference phone: Samsung Galaxy A15, 4G) | Cold start to an interactive goal screen < 2.5 s. Loops shown < 10 s p90. App shell JS ≤ 150 KB gzip (map and the share renderer are lazy chunks). Map pans at ≥ 50 fps. A 40-minute recording uses ≤ 8% battery. Recorded distance within ±5% of the loop.                                                                                         |
| **Reliability**                                           | The track is persisted every ≤ 10 s. The app survives being killed mid-walk and offers to resume or save. If the OpenFreeMap basemap fails, switch to the Protomaps fallback.                                                                                                                                                                       |
| **Security**                                              | No accounts in release 1. The openrouteservice key lives only in Worker secrets. Zod validation on every endpoint. CORS allowlist. Global daily caps and kill switches (F14). No secrets in the repo (CI secret scanning). Dependency audit in CI.                                                                                                  |
| **Privacy (UK GDPR)**                                     | Walks and locations stay on the device in release 1. The Worker gets only a ~500 m grid square, never a position, and uses no IP address or install id (decision 67). Reports and counters carry nothing about the sender. No crash reporting. Share cards never show a street map around home. Privacy policy page. "Delete all data" in Settings. |
| **i18n**                                                  | UK English only, with all strings in one module. `en-GB` dates. km default, miles option. (Other languages were considered and dropped, decision 47.)                                                                                                                                                                                               |
| **SEO**                                                   | The brand site at `/` is indexed (title, description, OG image, sitemap), with `/privacy/` and `/terms/`. No app routes are deployed (decision 74).                                                                                                                                                                                                 |
| **Analytics**                                             | Anonymous first-party counters (F15); the success metrics in §3 come from them.                                                                                                                                                                                                                                                                     |
| **Play compliance**                                       | Target API 36. Foreground-service (location) declaration with a demo video. Health apps declaration. Precise-location declaration (mandatory from 27 Jan 2027). Data safety form matching the privacy policy.                                                                                                                                       |

---

## 14. Engineering conventions

### Commands (repo root)

| Command                               | What it runs                                                           |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm install`                        | Install everything (`pnpm install --frozen-lockfile` in CI)            |
| `pnpm dev`                            | `vite --host` for `apps/web` (port 5173)                               |
| `pnpm dev:worker`                     | `wrangler dev` for `apps/worker` (local D1)                            |
| `pnpm build`                          | `pnpm -r build` (Vite production build; Worker dry-run bundle)         |
| `pnpm test`                           | `vitest run` across the workspace                                      |
| `pnpm test:watch`                     | `vitest`                                                               |
| `pnpm test:e2e`                       | `playwright test` (web, mocked GPS and `/loops`)                       |
| `pnpm lint`                           | `eslint . --max-warnings=0`                                            |
| `pnpm format` / `pnpm format:check`   | `prettier --write .` / `prettier --check .`                            |
| `pnpm typecheck`                      | `tsc -b`                                                               |
| `pnpm android:sync`                   | `pnpm --filter web build && cap sync android`                          |
| `pnpm android:run`                    | `cap run android` (USB device, e.g. the A15)                           |
| `pnpm pipeline:build -- --country gb` | Build dog-data PMTiles locally                                         |
| `pnpm db:migrate`                     | `wrangler d1 migrations apply offlead --local` (CI applies `--remote`) |

### Project structure

```
offlead/
├── DESIGN.md
├── docs/spec/            SPEC.md, design-directions.html
├── apps/
│   ├── web/              React SPA + Capacitor
│   │   ├── android/      Capacitor Android project (committed)
│   │   ├── src/
│   │   │   ├── app/          routes, layout, providers
│   │   │   ├── features/     walk/, loops/, walking/, summary/, share/, history/, stats/, settings/
│   │   │   ├── ui/           design-system components (Button, Chip, Sheet, ...)
│   │   │   ├── lib/          db/ (Dexie), map/, platform/ (Capacitor bridges), api/
│   │   │   ├── styles/       tokens.css (from DESIGN.md), global.css
│   │   │   └── assets/       fonts/ (Teemo is code: src/ui/teemo/)
│   │   └── e2e/          Playwright specs
│   └── worker/           Cloudflare Worker (Hono), migrations/, src/
├── packages/
│   └── core/             pure TS domain logic + tests: goal, scoring, offRoute, stats, ids
└── pipeline/             countries.json, build scripts, GitHub Action workflow
```

### Code style

- TypeScript `strict`, no `any`. Named exports only. One component per file,
  in a PascalCase filename. Hooks are `useX`.
- Domain logic is pure and lives in `packages/core`, with `*.test.ts` next
  to it. UI code calls into it, never the other way round.
- Styling uses token classes only (`bg-surface`, `text-primary`); no raw
  hex, px colours or one-off shadows.
- User-facing strings come from `src/strings.ts`, never inline.
- Errors at boundaries (Worker, Capacitor, IndexedDB) are typed results;
  they're shown with the copy in DESIGN.md §9.

```ts
// packages/core/src/goal.ts
export type Goal = { kind: 'time'; minutes: number } | { kind: 'steps'; steps: number };

export interface Pace {
  metresPerMinute: number;
  metresPerStep: number;
}

// Dog walks average 4.3 km/h including sniff stops (PMC11002884).
export const DEFAULT_PACE: Pace = { metresPerMinute: 72, metresPerStep: 0.7 };

/** Target loop length for a goal, plus the ±10% window we accept. */
export function goalToDistance(goal: Goal, pace: Pace = DEFAULT_PACE) {
  const target =
    goal.kind === 'time' ? goal.minutes * pace.metresPerMinute : goal.steps * pace.metresPerStep;
  return { target, min: target * 0.9, max: target * 1.1 };
}
```

```ts
// packages/core/src/goal.test.ts
import { describe, expect, it } from 'vitest';
import { goalToDistance } from './goal';

describe('goalToDistance', () => {
  it('turns 40 minutes into a 2.88 km target', () => {
    expect(goalToDistance({ kind: 'time', minutes: 40 }).target).toBe(2880);
  });
});
```

### Boundaries

- **Always:**
  - Run `pnpm lint && pnpm typecheck && pnpm test` before committing.
  - Use design tokens.
  - Check light, dark, reduced motion and 375px width.
  - Add tests for new `packages/core` logic.
  - Keep location data on the device.
  - Write copy in the DESIGN.md voice.
- **Ask first:**
  - New dependencies.
  - Dexie or D1 schema changes (they need migrations).
  - Android permissions or manifest changes.
  - Play Console declarations.
  - CI/CD changes.
  - Anything that costs money.
  - Changing a performance budget.
- **Never:**
  - Commit secrets.
  - Put the routing key in the client.
  - Log coordinates on the server.
  - Add `ACCESS_BACKGROUND_LOCATION`.
  - Skip, delete or weaken failing tests.
  - Add third-party tracking SDKs.
  - Ship default component-library styling.
  - Show Teemo guilt-tripping the user.

---

## 15. Testing and release approach

### Testing

- **Unit (Vitest):** `packages/core`: goal conversion, loop scoring,
  out-and-back detection, off-route detection, stats aggregation, new-park
  detection, pace calibration.
- **Worker (Vitest + `@cloudflare/vitest-pool-workers`):** validation, rate
  limits, cache keys, report thresholds, CORS, and no coordinates in logs.
- **End-to-end (Playwright, web):** J1–J4 with mocked geolocation and
  recorded openrouteservice fixtures; axe on every screen; light and dark;
  reduced motion.
- **Android manual checklist** (A15):
  - a 40-minute screen-off walk;
  - kill the app mid-walk, then resume;
  - airplane mode mid-walk;
  - revoke permission mid-walk;
  - battery saver on;
  - the share sheet fallback.
- **Spike first:** the loop-quality spike (assumption #1) and the screen-off
  recording test (assumption #7) come before UI polish.

### Definition of done (per feature)

- The acceptance criteria in §8 are met.
- Lint, typecheck, unit and end-to-end tests pass, and axe is clean.
- It's checked in light and dark, with reduced motion and at 375px width.
- No console errors.
- Copy follows DESIGN.md.

### Environments and deploys

| Env        | Web + Worker                                                                                                            | Android                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Local      | `pnpm dev` + `pnpm dev:worker` (local D1)                                                                               | `pnpm android:run` on the A15                                                     |
| Preview    | Cloudflare Pages preview for each PR; Worker `--env preview`                                                            | Play internal testing track                                                       |
| Production | After CI passes on `main`, `deploy.yml` deploys Pages (the brand site, `dist-site`) + Worker; D1 migrations stay manual | Closed test (12 testers, 14 days) → production with a staged rollout (20% → 100%) |

- **CI (GitHub Actions):** lint, typecheck, unit, Worker and end-to-end tests
  on every PR, plus secret scanning and a dependency audit.
- **Rollback:**
  - Pages: instant rollback to the previous deployment.
  - Worker: `wrangler rollback`.
  - D1: migrations are forward-only, with paired down-migration scripts.
  - Android: no rollback is possible. Halt the staged rollout, then ship a
    fix.

---

## 16. Risks and open questions

| Risk                                                                                                                                                                                    | Impact                                                                                        | Mitigation                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Name conflict:** "offlead \| Dog Field Finder" is a live UK dog app (Google Play `com.fieldfinder.offlead_android`, App Store) that owns offlead.app. Founder chose to keep the name. | Search confusion, mixed-up reviews, possible trademark takedown                               | The owner searched the [UK IPO register](https://www.gov.uk/search-for-trademark) for "offlead" on 2026-10-30: no clash in software or app classes (`docs/audits/trademark.md`). The remaining checks move to after release (decision 66). |
| **Off-lead data is sparse** (13 `dog=unleashed` features in London)                                                                                                                     | Off-lead badges feel unreliable                                                               | Label them as estimates; anonymous reports; park score only after ≥ 3 reports                                                                                                                                                              |
| **openrouteservice limits:** 40 requests/min ≈ 5–6 generations/min worldwide; 2,000/day; commercial terms unconfirmed                                                                   | Morning-peak failures; licence risk                                                           | Cache; 6 seeds instead of 8 under load; the "Busy morning" state. Confirm the terms of service after release (decision 66). Self-hosted GraphHopper is now the primary router, with ORS as the fallback (decisions 45 and 69).             |
| **Self-hosted GraphHopper (decision 45)** is Offlead's first always-on server                                                                                                           | Outage means no loops; ops burden for a solo founder                                          | Keep ORS as an automatic fallback in the Worker; health check plus alert; weekly graph rebuild in CI; prefer a host that won't reclaim idle machines, or keep it warm                                                                      |
| **Parks table must be loaded before off-lead reports work** (Worker W2)                                                                                                                 | London alone is 68k parks; a whole-GB load exceeds the D1 free plan's 100k row writes per day | Load incrementally over several days; only reload changed parks weekly; or move park lookups to a static file on R2 keyed by tile. Decide before T27                                                                                       |
| OpenFreeMap has no SLA                                                                                                                                                                  | Map outage                                                                                    | Protomaps PMTiles fallback on R2                                                                                                                                                                                                           |
| **Samsung battery optimisation kills the foreground service**                                                                                                                           | Lost walks                                                                                    | Test on the A15 in week 1; guide users to exclude the app from sleeping apps; persist every 10 s                                                                                                                                           |
| Teemo is drawn by the builder, not an illustrator (decision 50)                                                                                                                         | He may not match the founder's picture of Teemo                                               | The founder reviews `docs/evidence/T25`; the drawing is one file of path data (`src/ui/teemo/art.ts`), so a redraw touches nothing else                                                                                                    |
| "Teemo" is also a League of Legends character (Riot)                                                                                                                                    | Minor trademark risk for the mascot name                                                      | Use it only inside the app, never as the product name; review before marketing                                                                                                                                                             |
| Local-only data in release 1                                                                                                                                                            | Walks lost on uninstall or phone change                                                       | Release 2 accounts with auto-upload. GPX export in release 1 (decision 55).                                                                                                                                                                |
| TypeScript 7 tooling lag                                                                                                                                                                | Build friction                                                                                | Pin TS 6.x if a tool breaks                                                                                                                                                                                                                |
| Phosphor's release cadence is slow (last npm publish May 2025)                                                                                                                          | Icon gaps                                                                                     | Tabler as the fallback set                                                                                                                                                                                                                 |
| Step estimate accuracy (0.7 m per step)                                                                                                                                                 | Step goals feel off                                                                           | Calibrate from recorded walks; label steps as "~"                                                                                                                                                                                          |

### Open questions

1. **One-year success goal:** what would make year one a success (users,
   countries, revenue or none)? (Answered: decision 54.)
2. Release 1 **walk export** (JSON/GPX) as cheap insurance before accounts
   exist? (Answered: GPX export is in, decision 55.)
3. When to buy a domain (needed before the Play listing for a stable privacy
   policy URL). (Answered: `offlead.uk`, decision 76.)

---

## 17. Decision log

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Reason                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Standalone project, not part of Verity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Founder's call.                                                                                                                                                                                                                                                                                                                                                          |
| 2   | Name: Offlead (kept despite the existing app; risk accepted)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Founder's choice; see §16.                                                                                                                                                                                                                                                                                                                                               |
| 3   | (Superseded by 74.) Website + Android via Google Play; no iOS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | App Store cost.                                                                                                                                                                                                                                                                                                                                                          |
| 4   | (Superseded by 74.) One codebase for web and Android                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A solo build can't support two.                                                                                                                                                                                                                                                                                                                                          |
| 5   | Free tiers only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Founder's budget.                                                                                                                                                                                                                                                                                                                                                        |
| 6   | Direction A: loop-first walk journal with dog pins                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Serves every persona daily; unique core; sharing drives growth.                                                                                                                                                                                                                                                                                                          |
| 7   | Routes are followed in the app, never handed off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | The loop is the product; a hand-off breaks tracking.                                                                                                                                                                                                                                                                                                                     |
| 8   | Variety by default; favourites with one tap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | New sniffs plus reliable favourites.                                                                                                                                                                                                                                                                                                                                     |
| 9   | Pro walkers, quiet mode and short drive come later                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Focus on the consumer core.                                                                                                                                                                                                                                                                                                                                              |
| 10  | (Superseded by 74.) Release 1 = find, walk, record, share, history + stats, web + Android                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Founder wants the full loop in v1; accepts 1–2 weeks.                                                                                                                                                                                                                                                                                                                    |
| 11  | Android records with the screen off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Phone in pocket, lead in hand.                                                                                                                                                                                                                                                                                                                                           |
| 12  | (Superseded by 74.) Web: same flow, screen-on recording, browser-local history                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | One codebase, one experience.                                                                                                                                                                                                                                                                                                                                            |
| 13  | No accounts in release 1; release 2 auto-uploads local walks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Fastest morning flow; no lost streaks.                                                                                                                                                                                                                                                                                                                                   |
| 14  | No dog profiles                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | "It's the walks."                                                                                                                                                                                                                                                                                                                                                        |
| 15  | Short-drive start moved to Later                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Needs parking data and a different start-point search.                                                                                                                                                                                                                                                                                                                   |
| 16  | Rounded display + neutral body type (Nunito + Figtree)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Mascot friendliness with Instagram/Spotify calm.                                                                                                                                                                                                                                                                                                                         |
| 17  | Light and dark from day one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Founder's choice.                                                                                                                                                                                                                                                                                                                                                        |
| 18  | Calm UI motion, expressive Teemo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Smooth, uncluttered; personality lives in the mascot.                                                                                                                                                                                                                                                                                                                    |
| 19  | Voice: warm and brief                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Founder's pick.                                                                                                                                                                                                                                                                                                                                                          |
| 20  | Teemo, a black Labrador, in Duolingo's style                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Founder's reference.                                                                                                                                                                                                                                                                                                                                                     |
| 21  | Share card: graphic and photo styles                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Founder wants both.                                                                                                                                                                                                                                                                                                                                                      |
| 22  | WCAG 2.2 AA, UK English, low-end Android budget                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Public product, wide device range.                                                                                                                                                                                                                                                                                                                                       |
| 23  | No UXKIN; open-web research                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | UXKIN is paid.                                                                                                                                                                                                                                                                                                                                                           |
| 24  | Design: Friendly Field base + Quiet Morning spacing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Most life in Teemo without crowding.                                                                                                                                                                                                                                                                                                                                     |
| 25  | Off-lead: labelled estimate + anonymous reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Map data is sparse; reports cost nothing on Cloudflare.                                                                                                                                                                                                                                                                                                                  |
| 26  | Notifications: walk-in-progress only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | No reminders or guilt.                                                                                                                                                                                                                                                                                                                                                   |
| 27  | Off route: nudge, then "Find a way home from here"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Help without nagging.                                                                                                                                                                                                                                                                                                                                                    |
| 28  | Small serverless backend on Cloudflare Workers (free)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The routing key can't ship in the client; it also hosts reports.                                                                                                                                                                                                                                                                                                         |
| 29  | Tabs: Walk · Walks · Stats                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Founder approved.                                                                                                                                                                                                                                                                                                                                                        |
| 30  | Stats: steps, distance, time by walk/week/month/year, walk map, favourite spots, new parks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Founder's priorities.                                                                                                                                                                                                                                                                                                                                                    |
| 31  | km default, miles option                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Founder's choice.                                                                                                                                                                                                                                                                                                                                                        |
| 32  | Cloudflare over GCP/AWS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Free download traffic for map data; Firebase Functions need billing; least setup.                                                                                                                                                                                                                                                                                        |
| 33  | React + Vite SPA, wrapped by Capacitor 8                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | One codebase; reliable background GPS through a free plugin.                                                                                                                                                                                                                                                                                                             |
| 34  | Teemo in Rive, drawn by the founder, placeholder first (replaced by 50)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Founder rejected code-drawn SVG on quality; Rive is Duolingo's approach.                                                                                                                                                                                                                                                                                                 |
| 35  | Global basemap (OpenFreeMap) + per-country dog data (UK first)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | A wider base without being responsible for mapping.                                                                                                                                                                                                                                                                                                                      |
| 36  | ESLint + Prettier over Biome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Familiar; official React Hooks and a11y rules.                                                                                                                                                                                                                                                                                                                           |
| 37  | Play closed test applies (new personal account)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Founder confirmed.                                                                                                                                                                                                                                                                                                                                                       |
| 38  | Instagram sticker via a free Meta App ID (superseded by 49)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Founder agreed.                                                                                                                                                                                                                                                                                                                                                          |
| 39  | Reference phone: Samsung Galaxy A15                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | The founder's device; a realistic mid/low-end target.                                                                                                                                                                                                                                                                                                                    |
| 40  | GitHub for repo, CI and the data pipeline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Founder agreed; free.                                                                                                                                                                                                                                                                                                                                                    |
| 41  | Conventions and boundaries in §14                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Founder approved ("Go").                                                                                                                                                                                                                                                                                                                                                 |
| 42  | Quality bar: hide loops that are mostly retraced (≥ 25%, any direction, after spur trimming; refined 2026-10-27 after the founder's "folds back on the same path" feedback, so repeated laps are hidden too) or barely green (< 15%), and show fewer                                                                                                                                                                                                                                                                                                                                                                                                                            | Checkpoint A, founder approved. "Considered loops, never 'walk to the park and back'."                                                                                                                                                                                                                                                                                   |
| 43  | T14: the GPS journal moves inside the native location service (fork the 1.3.1 background-geolocation plugin into the app)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Checkpoint A, founder approved. T5 found the WebView freezes 300 s after screen-off; native persistence can't lose points.                                                                                                                                                                                                                                               |
| 44  | `proj4` approved as a pipeline-only dependency                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Checkpoint A, founder approved; converts OS British National Grid coordinates; never shipped in the app.                                                                                                                                                                                                                                                                 |
| 45  | Self-hosted GraphHopper with a path-preferring custom model is the loop router; openrouteservice becomes the fallback; tune towards loops like the founder's own route                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Founder approved 2026-10-27 after side-by-side maps of their area. First always-on server: about 2.4 GB RAM for a UK graph, weekly rebuild; hosting (Oracle Always Free vs a small paid VPS) to be chosen before deploy                                                                                                                                                  |
| 46  | Share cards and stickers trim the first and last 200 m of the route and draw no start dot (configurable)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Code review found that the true-shape, north-up route plus a start dot can reveal home. Privacy-first default, as Strava does; the founder can loosen it                                                                                                                                                                                                                 |
| 47  | UK English only (French, Spanish and Portuguese considered and dropped). Before launch, audit accessibility, privacy and GDPR, security, SEO, and rate limits and spend guards everywhere                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Founder, 2026-10-28. Launch quality gates (plan T26, T30–T33). R2 must never run up a bill.                                                                                                                                                                                                                                                                              |
| 48  | Short walks (up to 45 min) use a 10% green bar instead of 15%; loops over 15% are always picked first, so the less green ones only fill gaps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Founder, 2026-10-28 (C6): suburban 20-minute loops showed 3 options in only 45% of loads at 15%.                                                                                                                                                                                                                                                                         |
| 49  | Instagram direct sharing (the `ADD_TO_STORY` sticker intent) dropped: a Meta App ID could not be obtained. Sharing goes through the system share sheet with the full story-sized card; Instagram stays one of its targets. Supersedes 38.                                                                                                                                                                                                                                                                                                                                                                                                                                       | 2026-10-28, founder.                                                                                                                                                                                                                                                                                                                                                     |
| 50  | Teemo is hand-made SVG animated with Motion, drawn by the builder from black Labrador references; this replaces Rive (34). Poses: idle, sniff, celebrate, rest, oops                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Founder, 2026-10-28 (T25): the founder won't draw him and asked for him to be drawn; no Rive file can be made without the Rive editor. Motion is already a dependency, and one set of path data serves the app and the share card                                                                                                                                        |
| 51  | (Superseded by 68.) Privacy contact: a personal Gmail for now (replaced by `propaapps@gmail.com`, decision 73)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Owner, 2026-10-28.                                                                                                                                                                                                                                                                                                                                                       |
| 52  | Aggregate daily counters are kept 13 months, then deleted by the daily cron                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Owner, 2026-10-28: year-on-year comparison, defensible under UK GDPR.                                                                                                                                                                                                                                                                                                    |
| 53  | (Superseded by 67.) Sentry native Android crash reports back on, with a Java `BeforeSendCallback` that scrubs coordinates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Owner, 2026-10-28: the native recorder is where a crash loses a walk.                                                                                                                                                                                                                                                                                                    |
| 54  | One-year goal: at least 100 weekly walkers, and the owner still walking with Offlead weekly                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Owner accepted the proposal, 2026-10-28.                                                                                                                                                                                                                                                                                                                                 |
| 55  | Release 1 includes a GPX export of a walk (and of all walks from Settings)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Owner accepted, 2026-10-28: walks live only on the phone, so export is the backup.                                                                                                                                                                                                                                                                                       |
| 56  | (Superseded in practice: `deploy.yml` already deploys after CI on `main`; see §15.) CI: security hardening now; automatic deploy and the weekly parks refresh after release, with the domain (each needs a scoped Cloudflare token)                                                                                                                                                                                                                                                                                                                                                                                                                                             | Owner accepted, 2026-10-28.                                                                                                                                                                                                                                                                                                                                              |
| 57  | Strict loop-shape filter on, with the road limit at 50% (hide loops with more than 2 self-touches or over 50% road)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Owner, 2026-10-28.                                                                                                                                                                                                                                                                                                                                                       |
| 58  | Dexie index on `walks.recording` (schema version bump) so lists skip drafts without reading every walk                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Owner approved, 2026-10-28.                                                                                                                                                                                                                                                                                                                                              |
| 59  | UI copy is signed off automatically; legal text still needs the owner's facts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Owner, 2026-10-28.                                                                                                                                                                                                                                                                                                                                                       |
| 60  | (Partly superseded by 67: no rate limiting by person, no crash reports.) Lawful bases: legitimate interests for rate limiting, security, crash reports, anonymous counters and off-lead reports; routes and postcode lookups because the user asked; walks stay on the phone                                                                                                                                                                                                                                                                                                                                                                                                    | Decided by the builder at the owner's request, 2026-10-28.                                                                                                                                                                                                                                                                                                               |
| 61  | A short DPIA for location data (`docs/audits/dpia.md`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Decided 2026-10-28.                                                                                                                                                                                                                                                                                                                                                      |
| 62  | Usage counters on by default with the Settings opt-out and a clear notice, under the DUAA 2025 statistics exemption                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Decided 2026-10-28.                                                                                                                                                                                                                                                                                                                                                      |
| 63  | For UK users aged 13 and over; no EU Art. 27 representative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Decided 2026-10-28.                                                                                                                                                                                                                                                                                                                                                      |
| 64  | Transfers covered by each provider's standard UK transfer terms, stated plainly in `/privacy`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Decided 2026-10-28.                                                                                                                                                                                                                                                                                                                                                      |
| 65  | Terms: plain UK consumer liability wording that never excludes liability the law forbids excluding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Decided 2026-10-28.                                                                                                                                                                                                                                                                                                                                                      |
| 66  | UK IPO trademark search and openrouteservice's commercial terms move to post-release                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Owner, 2026-10-28.                                                                                                                                                                                                                                                                                                                                                       |
| 67  | No personal data on the server: loops requested by ~500 m grid square (loop starts at its point nearest the walker), postcode lookup and way home on the phone, no install hash or IP use, plain counters, Sentry off (supersedes 53)                                                                                                                                                                                                                                                                                                                                                                                                                                           | Owner, 2026-10-29: avoid processing personal data, and so the ICO fee; confirm with the ICO's self-assessment before release (dropped by 73).                                                                                                                                                                                                                            |
| 68  | (Superseded by 73 and 74.) Release 1 has no contact address and no closed test. Without a closed test a new personal Play account can't publish, so release 1 is the web app; Play waits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Owner, 2026-10-29: "I'm not doing the testers and I can cut the contact email completely"; the owner's view is that a host seeing IPs to deliver traffic isn't the operator using personal data                                                                                                                                                                          |
| 69  | GraphHopper is hosted on Oracle Cloud Always Free, region UK London (one Ampere A1 VM: 4 OCPU, 24 GB), behind Caddy with a bearer token and no logs, under a free `<ip>.sslip.io` hostname until the app has a domain (then a hostname on it). Guardrails: the tenancy quota `always-free-only` (4 A1 OCPU, 24 GB, 200 GB, no other compute shape) and the budget `offlead-any-spend` (1 a month, emails at the first penny); the account is never upgraded to Pay As You Go; the JVM's pre-touched heap keeps the instance from looking idle. openrouteservice stays the fallback. It receives only a square's centre and the rounded walk length, so decisions 67 and 68 hold | Set up 2026-10-29 in the owner's Oracle tenancy `ProperApps` (the option `services/graphhopper/README.md` recommended); the privacy policy names Oracle and London, and the DPIA was re-run (`docs/audits/dpia.md` §9). Operations: `docs/runbook.md`; spend: `docs/audits/spend.md`                                                                                     |
| 70  | Fewer empty searches: where the ground within 500 m of the start is less green than the usual bar (15%, 10% up to 45 min), the green bar is that share, never under 3%; while fewer than 3 loops clear every usual bar, loops up to 60% road (57: 50%) may fill the gap, always after those that clear them, and the app keeps topping up; a top-up asks GraphHopper for the length that centres the loops already received on the target (`lengthPercent`, from the square's loops, never a position: 67 holds). Refines 42, 48, 57                                                                                                                                            | Owner, 2026-10-30: fewer searches with 0 or 1 loops, no bad loops; decide, don't ask. 90 searches, production Worker: none 22% to 8%, 3 loops 54% to 78% (docs/evidence/FEWER-EMPTY).                                                                                                                                                                                    |
| 71  | Free additions are planned in `tasks/plan.md` §3; first picks are on-phone and OSM-based (nearest bin, fix-the-map link, private pins). Community reports, if built, are anonymous place reports (decision 67 rules); reports about individual dogs or people are not done                                                                                                                                                                                                                                                                                                                                                                                                      | Owner, 2026-10-30, after a friend's feedback (poo bins, Waze-style reports, XL bullies). Bins are already in the data. OSM edits reach everyone with no moderation and no server cost.                                                                                                                                                                                   |
| 72  | The walk summary is the share card (S1): the live story card leads (3 layouts, a photo), with one primary action, "Share to stories", then "Save image"; a heart on the card replaces "Save loop" and a close (X) replaces "Done". Up to 3 achievement chips, worked out on the phone only                                                                                                                                                                                                                                                                                                                                                                                      | Owner, 2026-10-30: the old summary (grey tiles, a route in a box, three stacked buttons) looked boring and said nothing about sharing, while the cards were the best visuals in the app                                                                                                                                                                                  |
| 73  | Contact email `propaapps@gmail.com`: on the Google Play listing (Play requires one) and in the privacy policy as its point of contact (Play's User Data policy). Replaces 68's "no contact address"; the ICO self-assessment is dropped from the plan and the audits                                                                                                                                                                                                                                                                                                                                                                                                            | Owner, 2026-10-31: Play needs a contact email; use a PropaApps mailbox, not a personal one                                                                                                                                                                                                                                                                               |
| 74  | (Its three.js look: superseded by 81.) **Android is the product; the hosted web app is retired** (release 1 = the Android app plus a brand site). The website becomes a one-page, three.js brand site that markets the app and links to Google Play, and keeps `/privacy/` and `/terms/` for the Play listing. Replaces decision 68's "release 1 is the web app; Play waits" and the plan to ship the same flow on the web. The app's code is unchanged and is still built, tested (Playwright runs against the dev build) and bundled by Capacitor, but it is no longer deployed as a site                                                                                     | Owner, 2026-10-31: "Fuck the web app altogether. The website will be the brand page for Offlead, a one pager using three.js or similar, marketing the Google Play app, pointing to it to get users to download. It must use the Offlead animations, characters, design spec and colours. Keep the privacy policy and stuff needed for links from the Google Play store." |
| 75  | **Offlead Unlock**: free to download, one non-consumable in-app purchase, £4.99, Google Play Billing only (product `offlead_unlock`), no accounts, no ads, no subscription, no web checkout. Locks per plan.md §3 (off-lead badges and dog-spot pins; loop options; share layouts 2 and 3 and the photo; history beyond 5 walks and stats; places beyond 3; GPX; loop links). Way home stays free (safety). Launch at £4.99 and raise it later. Build before the first Play upload, else replace the build during the closed test; the privacy policy, terms, listing, content rating and Data Safety change with it                                                            | Owner, 2026-10-31 (D1, D3)                                                                                                                                                                                                                                                                                                                                               |
| 76  | **The domain is `offlead.uk`** (bought on Cloudflare Domains, 2026-10-31). The brand site, the privacy policy and terms URLs on the Play listing, shared loop links and the Android App Links file all use it; `offlead.pages.dev` stays as the Pages project's own address and the old-PWA cleanup address. Supersedes the open question about when to buy a domain                                                                                                                                                                                                                                                                                                            | Owner, 2026-10-31                                                                                                                                                                                                                                                                                                                                                        |
| 77  | (Site part superseded by 81.) **The contact email stays** (`propaapps@gmail.com`) on the site footer, in the privacy policy and in the terms, as well as on the Play listing: the owner considered removing it from the site (2026-11-01) and decided against it once the UK GDPR Art. 13 and Play privacy-policy requirements for a named contact were clear. Decision 73 stands unchanged; the C1 task is dropped                                                                                                                                                                                                                                                             | Owner, 2026-11-01                                                                                                                                                                                                                                                                                                                                                        |
| 78  | **The design overhaul comes before the Play release**, and **the X1 direction in DESIGN.md is approved** (modal paywall with a pinned price button, the large-text rule, the squeezed sheet at 78% of the screen). X2 (the site) and X3 (the app, then the Play and site screenshots) are built before the first listing goes live. The access-land e2e floor at 130% text is 70 px (was 100) because of the 78% sheet                                                                                                                                                                                                                                                          | Owner, 2026-11-01                                                                                                                                                                                                                                                                                                                                                        |
| 79  | **The free Stats tab keeps its teaser**: this week's own walks, distance and time, and one card saying what Unlock adds. The month and year views, averages, the map of all walks, favourite spots and new parks stay locked. F9 and decision 75 are read with this                                                                                                                                                                                                                                                                                                                                                                                                             | Owner, 2026-11-01                                                                                                                                                                                                                                                                                                                                                        |
| 80  | (3D art superseded by 81.) **Listing title stays "Offlead"** (the other live UK app, "offlead \| Dog Field Finder", is not renamed around; Play may still ask for a change, answer it then). **The 3D hero is on for launch.** The W2b art pass (brighter toon materials, a closer camera, a bigger Teemo, a camera that follows the scroll, translucent sections) is part of the work before release, checked against DESIGN §7 and §10; the static illustrated page stays only as the fallback for reduced motion, no WebGL, save-data and weak devices (W4). **The walking screen's rise-in may be lightened** (it drops frames on the A15)                                  | Owner, 2026-11-01                                                                                                                                                                                                                                                                                                                                                        |
| 81  | **The website is "the living map"** (DESIGN §10, F12, `docs/evidence/V1/`): one page, a fixed navbar, a full-screen raw WebGL2 map of Clapham Common whose berry loop the time chips redraw, a solid footer always at the bottom, and calm motion with no springs. three.js, the diorama and the 3D Teemo go (reverses BR1 and W2b; 80's WebGL hero stands, as the map); Teemo is 2D only. Headlines in Figtree 700. **No email on the website**: it stays in the privacy policy (UK GDPR Art. 13), the terms and the Play listing (replaces 77 for the site; 73 unchanged). Lazy WebGL budget about 50 KB (was 220)                                                            | Owner, 2026-11-01: the X2 site was "so very poor" (footer short of the bottom, tiny layout, screens always on the right, cartoony-boxy animation, the email given too much weight: "I never see contact emails on websites"). The owner approved the V1 mock-up                                                                                                          |
| 82  | **One name per locked feature, everywhere**: Off-lead spots, Loop options, Share cards, Full history, Stats, Unlimited places, GPX export, Loop links, in the app, the paywall, the site, the Play listing and the screenshots; the product is "Offlead Unlock" and the chip and tags say "Unlock". Every lock message reads "`<Name>` comes with Offlead Unlock", and the paywall opened from a lock says it above the headline (DESIGN §11)                                                                                                                                                                                                                                   | Owner, 2026-11-02: the site said "Full history" and "Unlock", the app other words, and "it's not obvious how you unlocked them"                                                                                                                                                                                                                                          |
| 83  | **Lead with walks that fit your time, and variety.** The listing, its screenshot order (01 to 03 first) and the site lead with loops that fit the time you have and favour paths you haven't walked lately (`variety.ts`); privacy stays a feature, not the headline. Research is quoted only where it was read and checked: Duranton and Horowitz (2019, nosework made pet dogs more optimistic). No study was found that shows route variety beats distance, so that is not claimed. The site drops "tested with a screen reader" (standard practice, not a selling point)                                                                                                    | Owner, 2026-11-02: the best screenshots sat 4th and 5th and privacy had the first slot                                                                                                                                                                                                                                                                                   |
| 84  | **Android Back closes an open dialog first** (`closeTopDialog` in `back.ts`), and only moves the screen when no dialog is open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Found on the A15, 2026-11-02: Back on "Send this loop" threw away the three loops                                                                                                                                                                                                                                                                                        |
| 85  | **The home greeting follows the time of day**: "Morning!" from 4:00, "Afternoon!" from 12:00, "Evening!" from 17:00, then "How long have you got?". The Play screenshot fixes the clock in the morning                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Found on the A15, 2026-11-02: it said "Morning!" at 20:04                                                                                                                                                                                                                                                                                                                |
| 86  | **Fewer empty searches in the suburbs**: while fewer than 3 loops are picked, loops over 60% road may fill the gap if they clear the green bar (`STREET_FILL_MAX_ROAD_SHARE`), and loops up to 20% off the target length may too, closest first (`FILL_TOLERANCE`). Order: the window's loops up to 60% road, then the longer or shorter ones, then the window's mostly-street loops, then the longer or shorter mostly-street ones. Shape and out-and-back limits hold; a loop outside the ±10% window never clears the usual bars, so the app keeps topping up; the card shows each loop's own distance and time. Refines 57, 70                                              | Owner, 2026-11-17: no loops at SM5 3PX with Carshalton Park in walking distance; "lower the bar again". Production Worker, 40 minutes: 67 loops, every one over 65% road, every one in the window over 90%, the greener ones 11 to 21% long; now 3 loops at 40 and 60 minutes, 1 at 20 (was 0)                                                                           |

---

## 18. Research appendix

**References and competitors**

- [Strava Sticker Stats (BikeRadar)](https://www.bikeradar.com/news/strava-sticker-stats-spring-2025-updates): the transparent share sticker we borrow.
- [Strava share layouts (Advnture)](https://www.advnture.com/news/strava-announces-updates-april-2025): swipeable share layouts.
- [Strava AI routes (Endurance.biz)](https://endurance.biz/2025/industry-news/strava-adds-ai-powered-routing-and-leaderboard-updates-for-summer-2025/): competitor routing, behind a paywall.
- [Strava Weekly Snapshot criticism (road.cc)](https://road.cc/content/tech-news/stravas-weekly-snapshot-makes-me-feel-bad-307315): the guilt pattern to avoid.
- [Duolingo illustration: shape language](https://blog.duolingo.com/shape-language-duolingos-art-style/): Teemo's drawing rules.
- [Duolingo: building character](https://blog.duolingo.com/building-character/) and [reshaping Duo](https://blog.duolingo.com/reshaping-duo/): silhouette and proportions.
- [Duolingo: character animation in Rive](https://blog.duolingo.com/world-character-visemes): the state machine approach.
- [Duolingo: core tabs redesign](https://blog.duolingo.com/core-tabs-redesign/): space over boxes; fewer type styles.
- [The Kennel Club: Labrador Retriever breed standard](https://thekennelclub.org.uk/breed-standards/gundog/retriever-labrador) and [UKC standard](https://www.UKCDogs.com/docs/breeds/labrador-retriever.pdf): Teemo's anatomy (broad skull, defined stop, ears close and set back, short-coupled body, otter tail).
- [Creative Bloq: recognisable characters through strong silhouettes](https://www.creativebloq.com/art/character-design/how-to-design-instantly-recognisable-characters-using-strong-silhouettes): the silhouette test at 48 px.
- [Instagram brand evolution (Meta)](https://www.meta.com/design-at-meta/blog/behind-instagrams-brand-evolution-movement-inclusivity-and-a-new-purpose/): content first, colour used sparingly.
- [Spotify design principles](https://principles.design/examples/spotify-design-principles) and [Encore (Figma blog)](https://www.figma.com/blog/creating-coherence-how-spotifys-design-system-goes-beyond-platforms/): one token layer, button hierarchy.
- [Pawmi](https://pawmi.app/): closest competitor.
- [Daily Wander](https://www.dailywander.app/dog-walks-near-me/): timed loops, iPhone only.
- [Amble](https://apps.apple.com/app/id6769104293): timed UK footpath loops.
- [Trail Router](https://apps.apple.com/us/app/-/id1500479574): green-biased running loops.
- [WoofWalk](https://www.hackingwithswift.com/forums/app-announcements/woofwalk-free-uk-dog-walking-app-gps-walk-tracking-140-000-mapped-poo-bins-walks-that-raise-money-for-charity/30985): UK dog bins data.
- [AllTrails filters](https://support.alltrails.com/hc/en-us/articles/37227964040852-How-to-use-filters-to-find-trails): dog-friendly and circular filters.
- [Komoot round trips](https://support.komoot.com/hc/articles/10194270667034): no length target.
- [offlead.app](https://offlead.app): the existing app with the same name.

**Google Play**

- [Closed testing for new personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465): 12 testers for 14 days.
- [Location permissions policy](https://support.google.com/googleplay/android-developer/answer/9799150): rules for background location.
- [Foreground service declaration](https://support.google.com/googleplay/android-developer/answer/13392821): the demo video requirement.
- [Precise location declaration](https://support.google.com/googleplay/android-developer/answer/17033915): mandatory from 27 Jan 2027.
- [Target SDK requirement](https://developer.android.com/google/play/requirements/target-sdk): API 36.
- [Health apps declaration](https://support.google.com/googleplay/android-developer/answer/14738291).

**Routing, maps and data**

- [openrouteservice routing options](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/routing-options): `round_trip`, green and quiet weightings.
- [openrouteservice FAQ / quotas](https://giscience.github.io/openrouteservice/frequently-asked-questions): 2,000/day, 40/min, keep the key server-side.
- [ORS round-trip accuracy note (HeiGIT)](https://giscienceblog.uni-heidelberg.de/?p=13749): loops can overshoot, hence our ±10% filter.
- [GraphHopper pricing](https://www.graphhopper.com/pricing/): why the hosted free plan was rejected.
- [Lewis & Corcoran 2024, fixed-length loop routing](https://link.springer.com/article/10.1007/s42979-024-03223-3): prior work on loop generation.
- [OpenFreeMap](https://openfreemap.org/): free global basemap; commercial use allowed.
- [Protomaps basemaps](https://docs.protomaps.com/basemaps/downloads): fallback basemap.
- [MapLibre GL JS](https://www.npmjs.com/package/maplibre-gl) and its [line-gradient example](https://maplibre.org/maplibre-gl-js/docs/examples/line-gradient/): the route draw technique.
- [Geofabrik taginfo, Greater London](https://taginfo.geofabrik.de/europe:united-kingdom:england:greater-london/): dog-tag coverage counts.
- [Overpass API usage policy](https://wiki.openstreetmap.org/wiki/Overpass_API): why we don't use live Overpass.
- [OS Open Greenspace](https://www.ordnancesurvey.co.uk/business-government/products/open-map-greenspace): OGL v3 green polygons for GB.
- [GiGL access policy](https://www.gigl.org.uk/access-data-policy/): why we avoid GiGL (non-commercial).
- [Dog walk pace study (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC11002884/): 4.3 km/h including stops.

**Platform and tooling**

- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/): 100k requests/day, 10 ms CPU, 50 subrequests.
- [Cloudflare D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/): 5M reads/day, 100k writes/day, 5 GB.
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/index.md): free download traffic.
- [Capacitor 8 update guide](https://capacitorjs.com/docs/updating/8-0): Node 22+, SDK 36.
- [@capacitor-community/background-geolocation](https://github.com/capacitor-community/background-geolocation): foreground-service tracking.
- [Android foreground service types](https://developer.android.com/develop/background-work/services/fgs/service-types): `location` type required.
- [Android location permissions](https://developer.android.com/develop/sensors-and-location/location/permissions): a foreground service counts as foreground access.
- [Instagram Sharing to Stories](https://developers.facebook.com/docs/instagram-platform/sharing-to-stories): `ADD_TO_STORY` intent; App ID required.
- [Rive pricing](https://rive.app/pricing): free exports show a splash; Cadet $9 removes it.
- [Rive canvas vs WebGL runtimes](https://rive.app/docs/runtimes/web/canvas-vs-webgl): runtime choice.
- [LottieFiles commercial-use guide](https://help.lottiefiles.com/commercial-use-guide): the free plan is non-commercial.
- [Callstack: Lottie vs Rive](https://callstack.com/blog/lottie-vs-rive-optimizing-mobile-app-animation): performance benchmark.
- [Motion accessibility](https://motion.dev/docs/react-accessibility): `reducedMotion="user"`.
- [View Transitions API](https://developer.chrome.com/docs/web-platform/view-transitions): screen transitions.
- [NN/g animation duration](https://www.nngroup.com/articles/animation-duration/): timing guidance.
- [WCAG 1.4.11 non-text contrast](https://w3c.github.io/wcag21/understanding/non-text-contrast): 3:1 for the route line.
- [WCAG 2.2.2 pause, stop, hide](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html): Teemo's idle loop limit.
- [Phosphor icons](https://phosphoricons.com/): icon set.
- [Nunito](https://fonts.google.com/specimen/Nunito) and [Figtree](https://fonts.google.com/specimen/Figtree): SIL OFL fonts.
- [Sentry pricing summary (Last9)](https://last9.io/blog/sentry-pricing/): 5k errors/month free.
- [UK IPO trademark search](https://www.gov.uk/search-for-trademark): name check before launch.
- UXKIN wasn't used (paid); the design comparison is based on open-web research only.
