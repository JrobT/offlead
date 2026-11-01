# Play release (Task 28)

> **Started (2026-10-30).** The PropaApps developer account passed Google's
> identity check on 2026-10-31. The listing's contact email is
> `propaapps@gmail.com` (decision 73).
>
> **Where it got to (2026-11-01).** The owner has finished the Play Console
> dashboard checklist in 4.3 (privacy policy, App access, ads, content rating,
> target audience, Data safety, financial features, health apps, category and
> contact details). **Only the store listing is left (4.3 step 11, sections 5
> and 12), and it waits for the up-to-date screenshots and assets**, which wait
> for the design and UX overhaul (`tasks/todo.md`, X1 approval, X2, X3) and a
> fresh screenshot run. Not confirmed here: the Unlock product and promo code
> (4.4), the permission declarations, the first upload and the closed test.

Everything needed to put Offlead 1.0.0 on Google Play, in the order you do it.
Parts 1 and 2 are done on this Mac. Parts 3 to 12 are for you, in Play
Console. The PropaApps account exists: identity and contact phone were
verified on 2026-10-31.

Text marked `[OWNER: …]` is yours to fill in. Nothing in this file is legal
advice. Play Console's wording and limits change, so where a step says "check
the screen", trust the screen over this file.

**Contents**

1. [Release signing](#1-release-signing)
2. [Versioning and building](#2-versioning-and-building)
3. [Before you start](#3-before-you-start)
4. [First Play Console setup, step by step](#4-first-play-console-setup-step-by-step)
5. [Store listing text](#5-store-listing-text)
6. [Data safety answers](#6-data-safety-answers)
7. [Foreground-service (location) declaration and demo video](#7-foreground-service-location-declaration-and-demo-video)
8. [Precise-location declaration](#8-precise-location-declaration)
9. [Health apps declaration](#9-health-apps-declaration)
10. [Content rating answers](#10-content-rating-answers)
11. [Closed-test plan](#11-closed-test-plan-12-testers-for-14-days)
12. [Screenshots and graphics](#12-screenshots-and-graphics)
13. [Open decisions](#13-open-decisions)

---

## 1. Release signing

Play wants every upload signed with an **upload key**. Google keeps the real
**app signing key** (Play App Signing, on by default for new apps) and re-signs
what users download.

| What                        | Where                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| Upload keystore             | `~/.android/offlead-upload.jks` (PKCS12, RSA 4096, valid about 27 years)                      |
| Key alias                   | `offlead-upload`                                                                              |
| Passwords                   | `~/.gradle/gradle.properties` (mode 600), never in the repo                                   |
| Certificate subject         | `CN=ProperApps, O=ProperApps, C=GB` (the old spelling; Play never shows it, so the key stays) |
| Certificate SHA-256 (check) | `6d2d0050aa4fcabb9625ad25fb71943bf2c9f0e4fd7fc2fe11be5a47c766c7df`                            |

`~/.gradle/gradle.properties` holds four properties. Their values are not in
this file or the repo:

```properties
offleadUploadStoreFile=/Users/<you>/.android/offlead-upload.jks
offleadUploadStorePassword=…
offleadUploadKeyAlias=offlead-upload
offleadUploadKeyPassword=…
```

`apps/web/android/app/build.gradle` reads them. If any is missing, or the file
isn't there, `assembleRelease` and `bundleRelease` still run but produce an
**unsigned** build, and Gradle prints a warning that names what's missing.
Debug builds are unaffected. CI can pass the same four as
`ORG_GRADLE_PROJECT_<name>` environment variables.

### Back up the keystore (do this before your first upload)

If you lose the keystore or its password, you can't sign updates with it. Play
App Signing means you can ask Google to reset the upload key (below), but it
takes days and needs a support request, and the reset is not guaranteed to be
quick. Treat the keystore like the keys to the shop.

1. Copy `~/.android/offlead-upload.jks` to **two places that aren't this Mac**:
   a password manager's file attachment, and an encrypted USB stick or an
   encrypted cloud folder.
2. Save the **password** in the password manager. To read it once, in your
   own terminal (it prints it):
   `grep offleadUploadStorePassword ~/.gradle/gradle.properties`.
   The key password is the same value.
3. Check the copy opens, using the password from the manager (prompts for it):
   `keytool -list -keystore <copy>.jks`. The alias is `offlead-upload`, and
   the SHA-256 should match the table above.
4. Never commit it. `.gitignore` already excludes `*.jks`, `*.keystore` and
   `local.properties`.
5. Put a reminder in your calendar to re-check the backups once a year.

### If the upload key is lost or leaked

1. Make a new keystore the same way (see the command below), but with a new
   file name.
2. Export its certificate:
   `keytool -export -rfc -keystore <new>.jks -alias offlead-upload -file upload_certificate.pem`.
3. Play Console, the app, **Test and release → Setup → App signing →
   Request upload key reset**, and attach the `.pem`. Google confirms by email
   and gives a date from which the new key works.

The command that made the current key, for reference (it reads the password
from an environment variable so it never appears on screen):

```sh
keytool -genkeypair -v -keystore ~/.android/offlead-upload.jks -storetype PKCS12 \
  -alias offlead-upload -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=ProperApps, O=ProperApps, C=GB" \
  -storepass:env OFFLEAD_KS_PW -keypass:env OFFLEAD_KS_PW
```

---

## 2. Versioning and building

**One source of truth:** `apps/web/android/variables.gradle`.

```groovy
appVersionCode = 1        // an integer; Play rejects an upload that isn't higher than the last
appVersionName = '1.0.0'  // what people see
```

- Bump `appVersionCode` for **every** upload, including internal-test ones.
- Application id is `app.offlead`. It can never change after the first upload.
- `compileSdk` and `targetSdk` are 36 (the SPEC's Play target). `minSdk` is 24
  (Android 7.0): 24 is Capacitor 8's default floor, and nothing in the app needs more. That covers effectively every phone still in use.

### Build

Needs Java 21 and the SDK (see `docs/evidence/lessons.md`). From the repo root:

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=$HOME/Library/Android/sdk

# The postcode files the app looks postcodes up in (the build refuses to run without them).
pnpm --filter @offlead/pipeline postcodes:build

# Build the web app against the live Worker (loops and dog data) and copy it into the Android project.
VITE_API_BASE=https://offlead-worker-production.offlead-worker.workers.dev \
VITE_DATA_BASE=https://offlead-worker-production.offlead-worker.workers.dev/data \
  pnpm android:sync

cd apps/web/android
./gradlew --no-daemon bundleRelease assembleRelease   # the .aab to upload, and a .apk to try
cd ../../..
scripts/release-check.sh                              # signature, ids, permissions, R8
```

(`--no-daemon` leaves no Gradle process behind.)

Outputs, in `apps/web/android/app/build/outputs/`:

- `bundle/release/app-release.aab`: **upload this to Play.** The R8 `mapping.txt`
  is inside it, so Play shows readable crash stack traces.
- `apk/release/app-release.apk`: for installing on a phone or emulator.
- `mapping/release/mapping.txt`: also keep a copy of this for each release you
  upload (it's regenerated every build).

`scripts/release-check.sh` fails if the build is unsigned or debug-signed, the
id, version or target API are wrong, `ACCESS_BACKGROUND_LOCATION` appears,
`FOREGROUND_SERVICE_LOCATION` or `com.android.vending.BILLING` is missing, the
web bundle was built with the fake billing adapter (`VITE_BILLING=fake`,
`apps/web/src/lib/entitlement/index.ts`), or R8 has removed what the plugins
need (below).

### What was built and checked (2026-10-28, before decision 67)

This build is out of date: it predates decision 67, the Unlock (Play
Billing), the motion pass and the summary redesign. **Make a fresh build**
(above) and run `scripts/release-check.sh` on it before the first upload.

| Check                                                 | Result                                                                                                                                                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bundleRelease` and `assembleRelease`                 | Build successful, signed with the upload key                                                                                                                                                        |
| Package, version, target                              | `app.offlead`, versionCode 1, versionName 1.0.0, minSdk 24, targetSdk 36                                                                                                                            |
| Size                                                  | **AAB 4,809,042 bytes (4.6 MiB). Release APK 5,671,088 bytes (5.4 MiB).** Largest parts: the map code and Sentry's four native libraries (about 2.9 MB; Sentry has since been removed, decision 67) |
| Not debuggable; no `ACCESS_BACKGROUND_LOCATION`       | Confirmed with `aapt2`                                                                                                                                                                              |
| Installed and run on an emulator (Android 15, API 35) | Yes. Home screen, "Use my location", three live loops from the production Worker with the map, Start walk                                                                                           |
| Foreground service while recording                    | Running, type `location` (`types=0x8`), notification channel `walk_recording`, 40 m recorded with the screen turned off and on                                                                      |

Not yet done (it needs the phone): the
**A15 smoke test** of the signed release APK (a real screen-off walk), which
the security audit (`docs/audits/security.md`, L-2) also asks for. Do it before
the first upload: `adb install -r app-release.apk`, start a walk, screen off
for a few minutes, back on, finish, share.

### R8 (minify and shrink)

R8 is on for release (`minifyEnabled`, `shrinkResources`). The release build
was run and this was found and fixed:

- **Bug found: "Use my location" failed in every release build.** Capacitor's
  consumer rules keep the plugin classes but not the annotation types, and R8
  removed `@CapacitorPlugin` from `WalkRecorderPlugin`. The page's first call,
  `WalkRecorder.checkPermissions()`, then failed with "missing @CapacitorPlugin
  annotation for plugin WalkRecorder" and the app showed "We couldn't find you
  just now". The same APK worked with R8 off. **Fix:** keep
  `com.getcapacitor.annotation.**` and `@PluginMethod`
  (`app/proguard-rules.pro`). `scripts/release-check.sh` now checks it.
- Explicit keep rules, so a library upgrade can't quietly drop them: every
  `Plugin` subclass and its `@PluginMethod`s (the app's `WalkRecorder`,
  `OffleadNative` and `ShareFiles`), `MainActivity`, `WalkRecorderService` and
  its binder, `@JavascriptInterface` methods, and (at the time) Sentry's
  Capacitor plugin package and options class. Sentry is removed (decision 67).
- Stack traces stay readable: line numbers kept, source file names hidden.
- No "missing class" warnings from R8. (Sentry's rules are gone with it, decision 67.)

If a future change breaks something only in release, reproduce it with
`debuggable true` temporarily added to the release build type (the WebView can
then be inspected), and with `loggingBehavior: 'production'` in
`capacitor.config.ts` (never commit that; it logs coordinates).

---

## 3. Before you start

- **Name check (SPEC risk).** "offlead | Dog Field Finder" is a live UK dog app
  (Play id `com.fieldfinder.offlead_android`). The SPEC says search the
  [UK IPO register](https://www.gov.uk/search-for-trademark) **before creating
  the listing**, and rename if it's registered for software. Play also rejects
  confusingly similar names. The listing title below works for Offlead; change
  it if the check says so.
- **A privacy policy URL that stays put.** Play needs a public page. Today
  that is `https://offlead.uk/privacy/` (domain bought 2026-10-31, decision
  76, and attached to the Pages project `offlead`). The
  `SITE_URL` constant (`apps/web/site.config.ts`) already points at it. The policy has no `[OWNER: …]` placeholders
  left (effective 1 November 2026). It names the GraphHopper host: Oracle Cloud,
  London (decision 69).
- **A contact email for the listing:** `propaapps@gmail.com` (decision 73).
  Play shows it on the store page, and it is the address in the privacy policy.
- ~~Identity documents and the registration fee~~ Done: the account passed
  the identity check on 2026-10-31.
- **12 or more testers** with Android phones and Gmail addresses (section 11).
  Start asking now: it is the slow part.

---

## 4. First Play Console setup, step by step

Check each step on screen. Play changes its layout and rules often.

### 4.1 Create the developer account

Steps 1 to 4 are done: the **Personal** account, developer name `PropaApps`,
passed the identity check, and its contact phone was verified, on 2026-10-31.
Contact email: `propaapps@gmail.com`.

1. ~~Sign up at <https://play.google.com/console/signup> with the Google
   account that will own the app, secured with 2-step verification.~~ Done.
2. ~~Choose **Personal** ("PropaApps" is a trading name, not a registered
   business).~~ Done.
3. ~~Legal name and address, the agreement and the registration fee.~~ Done.
4. ~~Verify identity, contact phone and email.~~ Done (2026-10-31).
5. Verify an Android device if asked (the A15 with the Play Store app signed
   in to the same account).

   Personal accounts made after November 2023 have to run the closed test in
   section 11 before they can apply for production.

### 4.2 Create the app

1. **Create app**. App name: the title in section 5. Default language:
   **English (United Kingdom)**. App (not game). **Free**. Tick the
   declarations (policies, US export laws).
2. Don't set a price. A free app can never be made paid later.

### 4.3 Set up the app (the dashboard checklist)

Work down Play's **Set up your app** list. **Done 2026-11-01: steps 1 to 10.
Left: step 11 (the store listing), which needs the new screenshots and assets
(section 12).** The answers below are what was entered, so they stay as the
record.

1. **Privacy policy**: `https://offlead.uk/privacy/`.
2. **App access**: **Yes, part of the app is restricted** (the Unlock is a
   one-time product). There is no login. Add one set of access details, named
   `No sign-in needed (free version)`, leave username and password blank, and
   paste the text below into **Any other information required to access your
   app** (483 of 500 characters). It needs the promo code from the Unlock
   checklist in 4.4:

   ```text
   No account or sign-in exists; leave the login fields as they are. Open the app, tap through the intro, and everything core works at once. Location is optional: if you are outside the UK, type a UK postcode (e.g. SW4 9DE) to see loops. The free version caps history at 5 walks and saves at 3, and locks stats and GPX export. Tapping a lock opens Offlead Unlock (one-time in-app product offlead_unlock). Promo code for the unlocked version: OFFLEAD3DKVHBKT, redeemed in the Play Store.
   ```

   Reviewers can't buy, use their own accounts or contact you, and the form
   says the details should open paid content too. Licence testers don't help
   here (they are your testers, not Google's reviewers), so the promo code is
   how a reviewer sees the unlocked app. The code `OFFLEAD3DKVHBKT` is made up: it
   only works once you create it in Play Console as a custom code (4.4). Before
   pasting, check `SW4 9DE` really returns loops in the app (swap in one that
   does). The code unlocks a £4.99 product and sits in git, so cap its
   redemptions and set an expiry when you create it.

3. **Ads**: **No**, the app contains no ads.
4. **Content rating**: section 10.
5. **Target audience and content**: section 10 (adults and teens, not
   children). Doing this wrongly pulls in the Families policy.
6. **Data safety**: section 6.
7. **Government apps**: No. **Financial features**: none. **Health apps**:
   section 9. **News app**: No.
8. **Advertising ID**: the app does not use it (answer No).
9. **Permissions declarations** (appear once a build is uploaded):
   foreground service (location) in section 7, and precise location in
   section 8.
10. **App category and contact details**: category **Health & Fitness** (the
    app records walks) or **Maps & Navigation**; either is acceptable, but
    Health & Fitness matches the Health declaration. Tags: Walking, Dogs.
    Email: `propaapps@gmail.com`. Website:
    `https://offlead.uk/` (the brand site; `/landing/` redirects to it).
11. **Store listing**: section 5, plus the graphics in section 12. **Open,
    and blocked on the screenshots and assets:** do not upload the 2026-10-28
    screenshots, they predate the Unlock and the redesign. Do it last, once
    section 12's "Open: regenerate all of them" is finished.

### 4.4 First upload: the internal testing track

1. **Test and release → Testing → Internal testing → Create new release.**
2. When asked about **Play App Signing**, accept it (Google holds the app
   signing key; you keep the upload key from section 1).
   - **Then (open):** copy the **app signing key** certificate's SHA-256 from
     **Test and release → Setup → App signing** into
     `apps/web/brand/public/.well-known/assetlinks.json`, beside the upload
     key's (the only one there today), and redeploy the site (runbook,
     "Deploy"). Without it, `https://offlead.uk/` loop links don't open the
     app installed from Play.
3. Upload `app-release.aab`. Release name: `1.0.0 (1)`. Release notes (en-GB):

   > First release. Pick a time, get three green loops from where you're
   > standing, and record the walk.

4. Add yourself as an internal tester (a list of email addresses; up to 100).
   Save, then **Review release → Start rollout to internal testing**.
5. Open the opt-in link on the A15 and install from Play. This is the first
   test that the **Play-signed** build works.
6. Pre-launch report: Play runs the build on test devices and lists crashes
   and accessibility issues. Read it.
7. **Acceptance:** the build is accepted on the internal track, with no policy
   warnings. If Play raises a warning, it is usually about the permissions
   declarations (sections 7 and 8): fix the text and resubmit.

#### Offlead Unlock in Play Console (open)

Play lets you create in-app products only once a build that uses Billing has
been uploaded (step 3). Then, in order:

- [ ] **Payments profile:** set one up (**Settings → Payments profile**) so
      Play can pay you. Check the tax questions and what a personal account
      shows as its address.
- [ ] **In-app product:** **Monetise → Products → In-app products → Create
      product**. Product ID `offlead_unlock` (it can never change), name
      "Offlead Unlock", price **£4.99** for the United Kingdom (let Play convert
      other countries), then **Activate**.
- [ ] **Licence testers:** **Settings → License testing**: add your own
      account and the closed-test group (section 11). Their purchases are
      test purchases, with no real charge.
- [ ] **Promo code for Play's reviewers:** **Monetise → Promotions → Create
      promo code**, type **One-time product**, product `offlead_unlock`.
      Choose a **custom code** and type `OFFLEAD3DKVHBKT` exactly (the one in the App
      access text, 4.3 step 2), with a cap of about 10 redemptions and an
      expiry a few months out. If Play refuses custom codes or the characters,
      generate codes instead and paste one into the App access text. A code is
      redeemed in the Play Store (**Redeem code**), so raise the cap or make a
      fresh code if a review fails and gets resubmitted. Check the screen for
      the current limits and expiry. This is not confirmed to be accepted by
      reviewers: if Play comes back asking for more access, answer there.
- [ ] **Test it** on the A15 with the build from the internal track: buy the
      Unlock (everything opens), refund it in **Order management** (it locks
      again), then buy again, clear the app's data or reinstall, and restore
      it from Settings.

### 4.5 Closed test, then production

1. Section 11: run the closed test for 14 consecutive days with at least 12
   opted-in testers.
2. **Dashboard → Apply for production** (it appears once the closed test
   conditions are met). Answer the questions honestly: how you recruited
   testers, what feedback you collected and what you changed.
3. Once access is granted: **Production → Create new release**, choose the
   build, and set **Staged rollout: 20%**. Watch crashes and ANRs in
   **Android vitals** (the app has no crash reporting of its own). Raise the
   rollout to 100% when it looks clean. To stop: **Halt rollout**.
4. The SPEC says the production rollout waits for the launch audits
   (T30 to T33: privacy, security, accessibility, spend).

### 4.6 Later updates

Bump `appVersionCode` (and `appVersionName` if it's a new version), rebuild,
run `scripts/release-check.sh`, upload to internal testing first, then promote.
There's no rollback on Android: halt the staged rollout and ship a fix.

---

## 5. Store listing text

Voice from `DESIGN.md` section 9: warm and brief, UK English, second person,
plain words, at most one light dog joke, no exclamation-mark spam, no guilt.
Teemo can be mentioned; he doesn't speak. Claims match the app: off-lead
badges are **estimates**, and everything stays on the phone.

Limits (Play): title 30 characters, short description 80, full description
4,000.

**Title** (23 characters)

```
Offlead: Dog Walk Loops
```

**Short description** (73 characters)

```
Green loops for your dog walk, to the minute. Record it, even screen off.
```

**Full description**

```
How long have you got?

Tell Offlead, and it finds three green loops that start where you're standing and fit your time. Pick one, press Start walk, and put your phone in your pocket. It keeps recording with the screen off, and a gentle nudge brings you back if you wander off the route.

Made for dog walks. Offlead was started by someone who moved to a new city with a black Labrador called Teemo and couldn't plan their usual 40-minute loop without an hour of map-fiddling. Now it takes seconds.

WHAT YOU GET
• Three loops that fit your time, or your step goal, each with a green score so you can pick the leafy one
• Off-lead likely badges, clearly marked as estimates. Walkers' answers make them better over time
• Your route on the map, an arrow back if you stray, and "Find a way home from here" if you need it
• Recording that carries on with the screen off. A notification shows while it runs
• A summary of every walk, plus history and stats, kept on your phone
• A share card for the walks worth showing off, with no map of where you live (the first and last 200 m are cut)
• Light and dark mode, large text, and a screen reader that has been tested

YOUR WALKS STAY YOURS
There are no accounts, no ads and no tracking. Your walks, tracks and favourites live on your phone and are never uploaded. Offlead uses your location only when you ask it to find loops and while a walk is recording. It never asks for "all the time" location. To find loops, only the rough area you're in (a square about 500 m across) goes to our server, never your exact position, and nothing that identifies you. You can switch off the anonymous usage counts in Settings, and "Delete all data" clears everything.

GOOD TO KNOW
• Loops need a data connection. Recording, and the map of a loop you've started, work offline
• Off-lead and park information is incomplete in places. Check the signs where you walk, and keep your dog under control
• Free to download, with one optional unlock: a one-time purchase that opens everything. No subscription and no ads.

Offlead is made by PropaApps. Questions or ideas: propaapps@gmail.com
```

(Check "a screen reader that has been tested" against the T26 accessibility
audit before publishing; delete the clause if you'd rather not claim it. Check
"Loops need a data connection" and "the map of a loop you've started works
offline" still hold at release: the T14 evidence shows both.)

**Release notes, 1.0.0:** see 4.4.

---

## 6. Data safety answers

For the design of **SPEC decision 67** (2026-10-29): no identifier anywhere,
loops by ~500 m grid square, postcode lookup and the way home on the phone,
plain daily counters, no crash reporting. The privacy policy
(`apps/web/src/legal/content.ts`) says the same; `docs/audits/dpia.md` and
`docs/audits/privacy.md` §0 have the detail.

**Play's definitions that decide the answers** (Play Console Help, "Provide
information for Google Play's Data safety section", read 2026-10-29):

- **Collected** means "transmitting data from your app off a user's device".
  It does not matter that the data identifies no one: anything the app sends
  off the phone is collected, including what goes straight to a third-party
  service. Only end-to-end encrypted data that nobody but sender and
  recipient can read is left out.
- **Shared** means transferring collected data to a third party, except to
  a **service provider** that "processes user data on behalf of the
  developer and based on the developer's instructions", for legal reasons,
  on a user-initiated action, or when the data is fully anonymised.
- **Precise location** is "user or device physical location within an area
  less than 3 square kilometers"; **approximate location** is an area of 3
  km² or more.
- **Processed ephemerally** means the data is "only stored in memory" and
  "retained for no longer than necessary to service the specific request in
  real-time". Ephemeral data is still declared in the form, but is not shown
  in the store listing's Data safety section.

**Is the grid square precise or approximate?** **Precise.** A square is
0.0045° by 0.0075°: about 500 m by 460 to 530 m in Great Britain, so 0.23 to
0.27 km², far under Play's 3 km² line. The park in an off-lead answer is
smaller still. (A typed postcode is looked up on the phone, in files built
into the app, so it sends nothing: since 2026-10-30.) That the
square names an area and not a point does not change Play's category.

**Does "processed ephemerally" apply to loop requests?** **No.** The Worker
uses the square to plan loops and then **keeps the loops in a cache keyed by
that square** (Cloudflare's Cache API, up to 24 hours): the square is stored
beyond the request, and not only in memory. That the cache is not linked to
anyone does not matter to Play's test. Answer **No**,
so location shows in the listing's Data safety section, which is accurate.

**Top-level questions**

| Question                                                                      | Answer                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does your app collect or share any of the required user data types?           | **Yes** (collected; nothing shared)                                                                                                                                                                                                                                                                                                                               |
| Is all of the user data collected by your app encrypted in transit?           | **Yes**. HTTPS to the Worker and to `tiles.openfreemap.org`; release builds block cleartext                                                                                                                                                                                                                                                                       |
| Which methods of account creation does your app support?                      | **None**: the app has no accounts                                                                                                                                                                                                                                                                                                                                 |
| Do you provide a way for users to request that their data is deleted?         | **No**. Nothing that leaves the phone is linked to a person, so there is nothing per person to delete; off-lead answers are deleted after 90 days and daily tallies after 13 months anyway. Everything the app keeps on the phone is deleted with Settings → **Delete all data**: say so if the form offers a free-text field. Check the screen's current wording |
| Has your app's data been independently validated against a security standard? | **No**                                                                                                                                                                                                                                                                                                                                                            |
| Families policy                                                               | Not applicable: the target audience is 13 and over (section 10, decision 63)                                                                                                                                                                                                                                                                                      |

**Data types the app collects** (none is shared)

| Data type                                      | Collected | Shared | Processed ephemerally | Required or optional | Purposes          | What it is                                                                                                                                                                                                                  |
| ---------------------------------------------- | --------- | ------ | --------------------- | -------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Location: **Precise location**                 | Yes       | No     | No                    | Required             | App functionality | The ~500 m grid square sent to find loops (cached per square); the park in an off-lead answer. Never the walker's position or a typed postcode (looked up on the phone); the walk itself never leaves the phone             |
| Location: **Approximate location**             | Yes       | No     | No                    | Required             | App functionality | The park-scores box: the ~500 m square's centre ± the walk length, widened outwards to a 0.01° (~1 km) grid, usually over 3 km²; never the position. Map tiles requested from OpenFreeMap follow the map view               |
| App activity: **App interactions**             | Yes       | No     | No                    | **Optional**         | Analytics         | Plain daily tallies of a fixed list of events (app opened, loops shown, loop chosen, walk started or finished, share, off-lead answer) with a small band. No identifier. Off with Settings → "Share anonymous usage counts" |
| App activity: **Other user-generated content** | Yes       | No     | No                    | **Optional**         | App functionality | Off-lead answers (yes, no or not sure) for a park, only when the user answers. Stored as park, answer and day; deleted after 90 days, per-park totals kept                                                                  |
| App info and performance: **Diagnostics**      | Yes       | No     | No                    | **Optional**         | Analytics         | The loading-time band in the "loops shown" count (for example `2-5s`), added to the daily tallies. Off with the same switch                                                                                                 |

Where a purpose list is offered, tick only the ones shown; never
Advertising or marketing, Personalisation, Fraud prevention or Account
management.

**Not collected (answer No):** personal info (name, email, address, phone,
IDs, race, religion and the rest); financial info; **health and fitness**
(walks, distance and steps stay on the phone); messages; photos and videos
(a share card is drawn on the phone and handed to the app the user picks);
audio; **files and docs** (a GPX export is made on the phone and goes only
where the user sends it from the share sheet: a user-initiated transfer,
not collection by us); calendar; contacts; web browsing; **app info and
performance: crash logs** (no crash reporting: Sentry was removed by
decision 67); other app performance data; **device or other IDs** (there is
no install id; the random number sent with a loop search is new for every
search and relates to that search, not to a device, browser or app).

**Why nothing is "shared":** OpenFreeMap receives data straight from the
app, but only to do a job for the app (serve the map) on our instructions:
Play's service-provider exemption. Cloudflare and the routing providers act for us in the same way.
Nobody receives data for their own use, for ads or for sale. The off-lead
totals the app shows other walkers are fully anonymised (counts per park).

**Purchase history.** The Offlead Unlock purchase is processed entirely by
Google Play. Google collects and stores the purchase record; the app does
not collect, store, or transmit purchase data to its own servers. The app
only keeps a local flag that the unlock has been applied on this device
(`localStorage` key `offlead.unlock.v1`,
`apps/web/src/lib/entitlement/store.ts`).

**IP addresses.** Play asks that IP addresses be disclosed "based on their
particular usage". The app's code never reads, stores or uses them, and
infers no location from them, so they add no row; Cloudflare and
OpenFreeMap see them only to deliver traffic, which the privacy policy
says.

**Keep these in step.** If you change what the app sends, change this form,
`apps/web/src/legal/content.ts` (the policy), `docs/audits/dpia.md` and the
in-app wording together. Adding any identifier, crash reporting or an
account changes several rows (Device or other IDs, Crash logs, and the
deletion question).

---

## 7. Foreground-service (location) declaration and demo video

Play Console, **App content → Foreground service permissions** (it appears
when the build declares `FOREGROUND_SERVICE_LOCATION`). The manifest declares
one service, `WalkRecorderService`, of type `location`, and nothing else.

**Type:** Location.

**Declaration text (paste, then trim to the field's limit):**

> Offlead records a dog walk while the phone is in the user's pocket. When the
> user taps "Start walk", the app starts a foreground service of type
> `location` (`WalkRecorderService`) and shows an ongoing notification,
> "Recording your walk", with the elapsed time and distance. The service reads
> the device location about once a second and writes each fix to a file in the
> app's private storage, so that distance, time and the track are correct when
> the user finishes the walk, even if the screen has been off for the whole
> walk. Without a foreground service, Android stops delivering location to the
> app shortly after the screen turns off, and the walk would have gaps or be
> lost. The service runs only between "Start walk" and "End walk" (or when the
> user stops it from the notification). It starts only from a user action, in
> the foreground, and it uses the "while in use" location permission: the app
> does not request background ("all the time") location. The recorded walk
> never leaves the device.

**User-impact answer** (if asked what happens if the task is deferred or
interrupted): the user loses part of their walk, so distance and time are
wrong.

**Demo video** (the form asks for a link, and wants it **under 30 seconds**;
upload to YouTube as **unlisted**; a Play reviewer must be able to open it
without signing in):

| Seconds  | Show                                                                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 to 4   | The loops screen with a loop chosen, then tap **Start walk**. Show the location permission prompt if it appears (first run), with "While using the app" chosen         |
| 4 to 10  | The walking screen, then the **notification shade** open: "Recording your walk", time and distance, with the app's name and icon                                       |
| 10 to 18 | Press the power button: the screen goes off. Wait a few seconds, press it again, and show the notification and the walking screen with distance and time **increased** |
| 18 to 26 | Open the notification (or return to the app) and tap **End walk**. Show the notification is gone                                                                       |
| 26 to 30 | The walk summary                                                                                                                                                       |

Tips: use screen recording on the A15 (or the emulator); add on-screen text
or a spoken line for each step ("Start walk", "foreground notification",
"screen off, still recording", "End walk"); keep it **under 30 seconds** and
show the feature, not your phone's home. **Don't film anywhere that shows where you
live**: the map shows real streets. Use a park away from home, or the emulator
with a public route. Don't show your home screen, notifications from other apps,
or other personal details.

---

## 8. Precise-location declaration

Play Console, **App content → Precise location** (mandatory from 27 January
2027 per the SPEC; the form may already be there). If it asks why the app
needs precise rather than approximate location:

> Offlead builds and records dog-walk loops on foot. A loop has to start at the
> exact spot where the user is standing, and the recorded track and distance
> are only correct if each position is within a few metres: approximate
> location (a city block or more) would give routes that start in the wrong
> street and a distance that's wrong by a large margin. Precise location is
> used only for this core function: finding loops from the user's position,
> guiding the walk along the route and telling when the user is off it, and
> recording the walk. The user chooses to use it ("Use my location" or "Start
> walk"), or can type a postcode instead. Walks are saved only on the device; to find loops, only the ~500 m map square the user is in is sent, never the position.
> The app does not request background location.

Also state: the app requests `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION`
together (the user can pick approximate in Android's prompt: loops then still
work from that start point, but recording is rougher).

---

## 9. Health apps declaration

Play Console, **App content → Health apps**. Offlead is not a medical or
health-condition app. It records distance and time for a dog walk, and offers a
"steps" goal as a way to size a loop (converted to distance; the phone's step
sensor isn't used).

- **Does the app have health features?** Read the screen's categories.
  The nearest fit is **Activity and fitness** (recording walks: time, distance,
  stats). Select only categories that truly apply. Not: medical, clinical
  decision support, health records, menstrual, sleep, nutrition, mental health.
- **Health Connect:** not used. No `ACTIVITY_RECOGNITION` or body-sensor
  permission is requested.
- **Claims:** the listing makes no health claims, and the app gives no medical
  advice. If the form asks for a disclaimer, use: "Offlead isn't a medical
  app and gives no medical advice."
- **Data:** health and fitness data stays on the device (see section 6: "no
  health or fitness data collected").

---

## 10. Content rating answers

Play Console, **App content → Content rating**. It's a questionnaire (IARC).
Email: `propaapps@gmail.com`. Category: pick the one for utility,
productivity or reference apps (not a game, not social). Answers:

| Question                                                  | Answer                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------ |
| Violence, blood, fear, horror                             | No                                                                 |
| Sexual content or nudity                                  | No                                                                 |
| Profanity or crude humour                                 | No                                                                 |
| Controlled substances (drugs, alcohol, tobacco)           | No                                                                 |
| Gambling or simulated gambling                            | No                                                                 |
| Users can interact or exchange content with each other    | No. (Off-lead answers are anonymous counts, not shown as messages) |
| Shares the user's physical location with other users      | No. (Share cards cut the first and last 200 m and show no map)     |
| Allows purchases of digital goods                         | Yes. (One-off Offlead Unlock, £4.99, Google Play Billing only)     |
| Unrestricted web access                                   | No                                                                 |
| Is the app mainly for children, or does it appeal to them | No                                                                 |

Expected result: the lowest rating (PEGI 3 / Everyone). Read the summary
before accepting.

**Target audience and content:** decided (SPEC decision 63): UK users **aged
13 and over**. Tick the age groups **13–15, 16–17 and 18 and over**, and none
under 13, which keeps the app out of the Families policy. When asked whether
the app could unintentionally appeal to children, answer **No** (a dog-walk
route tool with no games, characters aimed at children, or ads) and confirm
it. The privacy policy and terms say "for people in the UK aged 13 and
over".

---

## 11. Closed-test plan (12+ testers for 14 days)

**Rule** (SPEC decision 37; check Play Console for the current numbers): a
personal account created recently must run a closed test with **at least 12
testers opted in, for 14 consecutive days**, before applying for production.
If testers opt out and the count drops below 12, the clock can reset.

**Plan**

| When               | What                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Now, ahead of time | Ask for **20 to 25** people (so drop-outs don't sink you): friends, family, dog-walking neighbours, local dog groups, the Labrador club. Each needs an Android phone and a Gmail address linked to their Play account. Tell them it's a personal project and they can leave anytime                                                                                   |
| Day 0              | Internal test accepted (4.4). **Closed testing → Create track** (e.g. "Dog walkers"), **Countries: United Kingdom**, release the same build. Create a **Google Group** or an email list and add it as the tester list, and add the same group as **licence testers** (4.4, "Offlead Unlock"). Share the **opt-in link** with each person, with the instructions below |
| Days 1 to 3        | Chase anyone who hasn't opted in and **installed**. Count opted-in testers in Play Console (**Testers** tab) each day: you need 12 or more on every one of the 14 days                                                                                                                                                                                                |
| Days 1 to 14       | Testers do **J1, J2 and J3** (below) on their own phones, and fill in the feedback form. Log feedback in a table (date, tester, journey, what happened, device, what you'll do). Fix bugs by uploading new builds to the closed track (bump `appVersionCode`), which doesn't reset the 14 days                                                                        |
| Day 14             | Check the count was 12+ all along. Apply for production (4.5), with how you recruited and what you changed                                                                                                                                                                                                                                                            |
| After approval     | Production release, staged rollout at **20%**, then 100%                                                                                                                                                                                                                                                                                                              |

**What to send testers**

> Thanks for testing Offlead, a dog-walk loop app. 1) Join the group: [OWNER:
> Google Group link]. 2) Open [OWNER: opt-in link] on your Android phone, tap
> "Become a tester", then install from Play. 3) Please stay opted in for the
> next two weeks, as the test only counts if enough of you do. 4) Try these
> three things at least once and tell me how they went: **(1)** Pick a time,
> get loops, start a walk and finish it. **(2)** Walk with the screen off for a
> few minutes, then check the recorded distance looks about right. **(3)** Look
> at your walk in history and share it. Some features need the Offlead
> Unlock: as a tester you can "buy" it from any lock, and you won't be
> charged (Play marks it as a test purchase). [OWNER: feedback form link]. The
> app stores your walks only on your phone.

**Feedback form** (a Google Form, anonymous is fine): phone model and Android
version; did you finish J1 / J2 / J3 (yes, no, partly); where it was
confusing; did recording keep going with the screen off; anything that broke;
one thing you'd change; may I quote you (optional).

The journeys are the ones in `tasks/plan.md` and the SPEC: J1 = pick a time,
find loops and start; J2 = record the walk including screen off; J3 = see the
summary, history and share.

---

## 12. Screenshots and graphics

Play rules: at least **2 phone screenshots**, PNG or JPEG, up to 8; each side
between 320 and 3,840 px; the long side no more than twice the short side. Take
them in **light mode** first (the default look), with a couple in dark mode.
Use a **park away from home**, or the emulator, so no street near where you live
shows: the map shows real streets, and nothing in the images should reveal home.

| #   | File                   | Screen                                                                      | Caption                              |
| --- | ---------------------- | --------------------------------------------------------------------------- | ------------------------------------ |
| 1   | `01-choose-a-goal.png` | Home with Teemo: "How long have you got?" and the 20/40/60 chips            | Tell Teemo how long you have         |
| 2   | `02-three-loops.png`   | Loops: the map with the route, the first card, the dots                     | Three loops, to the minute           |
| 3   | `03-loop-detail.png`   | A second loop: distance, time, % green, "Off-lead likely", "Estimate"       | Green, and clearly an estimate       |
| 4   | `04-walking.png`       | Walking: the route filling in, progress, time, distance, Pause and End walk | Pocket the phone. It keeps recording |
| 5   | `05-walk-done.png`     | Summary: "Walk done", Teemo celebrating, the stats                          | A walk done. Teemo approves          |
| 6   | `06-walks.png`         | Walks history                                                               | Every walk, kept on your phone       |
| 7   | `07-stats.png`         | Stats for the month                                                         | Steps, distance and new parks        |
| 8   | `08-share-card.png`    | The share card composer (**dark theme**)                                    | Share the walk. Not where you live   |
| 9   | `09-unlock.png`        | The Offlead Unlock paywall, opened from the free Stats tab                  | One payment. Yours for good          |

The files are in [`docs/play-assets/screenshots/`](play-assets/screenshots/): 1,080 × 2,160
px PNG (9:18, the tallest Play accepts, as its long side may be at most twice the short
side), each well under 8 MB. The top 240 px is a caption band in Nunito (DESIGN.md's
display face); the app is the real build in a 360 × 640 viewport at 3×, on London fixture
data (Clapham Common, fake loops, a mocked location stream, seeded walks). No real person's
data or location is anywhere in them.

- **Regenerating them:** run it once per theme, from `apps/web`:
  `MAP_LIVE=1 PLAY_SHOTS=1 PLAY_SHOTS_THEME=light PORT=5179 pnpm exec playwright test
play-screenshots --project=mobile-light --workers=1`, then again with
  `PLAY_SHOTS_THEME=dark` (needs the network for OpenFreeMap tiles, and `cwebp`). Each run
  writes the bare 9:16 screens the brand site uses to `apps/web/brand/assets/<theme>/` (WebP,
  W7) and, unless `PLAY_SHOTS_CAPTIONS=0`, these captioned PNGs: the light run gives 1 to 7
  and the dark run gives the share card (8). `apps/web/e2e/brand-screens.spec.ts` checks the
  site's images (no caption band, 9:16, dark differs from light). The spec is
  `apps/web/e2e/play-screenshots.spec.ts`; it is skipped in the normal run. Look at every
  image before uploading.
- **Not shown on purpose:** the notification shade (screen 5 in the old plan) needs a real
  device or emulator; take it there if you want it. The web build's "keep this screen on"
  notice is dismissed in shot 4, as the Android app doesn't show it.
- **Known mismatches to decide on:** shots 2 and 3 show the card line "Dog spots aren't
  mapped here yet. Loops still work." (taken while dog data was off; it is on since
  2026-10-30), so retake them with pins showing; and the loop sketch in shots 5 and 8 is
  the synthetic fixture walk, a wobbly rectangle.
- **Regenerated 2026-11-01 (X3)** from the post-X1/X3 build, light and dark (the site images in
  both themes, the listing PNGs from the light run, the share card from the dark run), with the
  paywall added as shot 9 (`09-unlock.png`; site file `12-unlock.webp`, not yet used by the page).
  `brand-screens.spec.ts` passes. Still to do by the owner: look at every image, then upload
  them (4.3 step 11). Notes: shots 2 and 3 still say "No dog spots mapped along this loop yet"
  because the fixture has no pins; shot 1 (Home) has its privacy row cut by the tab bar at 360 x
  640, as it scrolls on a short phone; the site's `carousel.mp4/webm` clips are not remade here
  (X2 owns the site).

Also:

- **App icon:** 512 × 512 px, 32-bit PNG, up to 1 MB:
  [`docs/play-assets/play-icon-512.png`](play-assets/play-icon-512.png) (Teemo on his
  mint disc over pine, full bleed: Play rounds the corners itself). Upload it in
  **Grow users → Store presence → Main store listing → App icon**. It is the same
  drawing as the launcher icon in `apps/web/android/app/src/main/res/` (adaptive,
  themed and legacy mipmaps), which replaced the Capacitor default.
- **Feature graphic:** 1,024 × 500 px, PNG:
  [`docs/play-assets/feature-graphic-1024x500.png`](play-assets/feature-graphic-1024x500.png)
  (Teemo, the "offlead" wordmark and a walking loop; no small text, so it reads in the
  thumbnail).
- **Regenerating them:** `cd apps/web && node scripts/build-icons.mjs` rebuilds every
  icon, the favicon, the Android resources and both Play graphics from Teemo's drawing
  (`src/ui/teemo/art.ts`); `node scripts/icons-contact-sheet.mjs` redraws the contact
  sheet in `docs/evidence/ICONS/`. Look at it before committing.
- **Tablet screenshots** (7-inch and 10-inch): optional but recommended, as they
  help with tablet visibility. Add them if you have time.
- **Off-lead pins and green areas** only show when dog data is on
  (`DATA_SERVING`, `docs/runbook.md`). It is on since 2026-10-30, so take
  screenshots 2 and 3 with pins showing.

---

## 13. Open decisions

| #   | Decision                                                                                                                                                                 | Where it matters                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| 1   | ~~Public contact email~~ Done: `propaapps@gmail.com` (decision 73)                                                                                                       | Play account, listing, content rating, privacy policy |
| 2   | UK IPO name search for "Offlead" in software (SPEC risk): done, no clash in software classes (`docs/audits/trademark.md`); owner keeps the title "Offlead" (decision 80) | Before creating the listing                           |
| 4   | ~~Target audience~~ Done: 13 and over, UK (decision 63)                                                                                                                  | Section 10, privacy policy                            |
| 5   | ~~Category~~ Done 2026-11-01: Health & Fitness                                                                                                                           | Section 4.3                                           |
| 6   | ~~Privacy policy effective date~~ Done: 1 November 2026; names Oracle Cloud, London (decision 69)                                                                        | Before the first public release                       |
| 7   | ~~Sentry for the release~~ Removed by decision 67: no crash reporting (section 6)                                                                                        | Sections 2, 6                                         |
| 8   | ~~Turn dog data on before the screenshots~~ Done: on since 2026-10-30                                                                                                    | Section 12                                            |
| 9   | ~~Who builds the icon and feature graphic~~ Done (ICONS): `docs/play-assets/`. Look at them once before uploading                                                        | Section 12                                            |
| 10  | ~~Domain~~ Bought: `offlead.uk`, and `SITE_URL` uses it. Done 2026-11-01: the privacy policy URL and the website are set in Play Console                                 | Sections 3, 4.3                                       |
