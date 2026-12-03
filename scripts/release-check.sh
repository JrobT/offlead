#!/usr/bin/env bash
# Checks the signed release build before it goes to Play (tasks/play-release.md).
#
#   scripts/release-check.sh        run after `./gradlew bundleRelease assembleRelease`
#
# Looks at apps/web/android/app/build/outputs and fails (exit 1) if the release
# APK is unsigned or signed with the debug key, has the wrong id or target API,
# asks for "all the time" location, lacks the Play Billing permission, was built
# with the fake billing adapter (VITE_BILLING=fake), or lost @CapacitorPlugin to R8
# (which makes "Use my location" fail in a release build). Prints sizes. Prints no
# secrets.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ANDROID=$ROOT/apps/web/android
OUT=$ANDROID/app/build/outputs
SDK=${ANDROID_HOME:-$HOME/Library/Android/sdk}
export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}  # apksigner needs Java
BT=$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)
APK=$OUT/apk/release/app-release.apk
AAB=$OUT/bundle/release/app-release.aab
MAP=$OUT/mapping/release/mapping.txt
fail=0
bad() { echo "FAIL: $*"; fail=1; }
ok() { echo "ok:   $*"; }

[ -f "$APK" ] || { echo "No release APK. Run ./gradlew bundleRelease assembleRelease first (signing: tasks/play-release.md)."; exit 1; }
[ -f "$AAB" ] || bad "no release .aab"

want_code=$(sed -n "s/^ *appVersionCode *= *\([0-9]*\).*/\1/p" "$ANDROID/variables.gradle")
want_name=$(sed -n "s/^ *appVersionName *= *'\(.*\)'.*/\1/p" "$ANDROID/variables.gradle")
badging=$("$BT/aapt2" dump badging "$APK")
echo "$badging" | grep -q "^package: name='app.offlead' versionCode='$want_code' versionName='$want_name'" \
  && ok "app.offlead, versionCode $want_code, versionName $want_name" || bad "package id or version is not app.offlead $want_code / $want_name"
echo "$badging" | grep -q "targetSdkVersion:'36'" && ok "targetSdk 36" || bad "targetSdk is not 36"
echo "$badging" | grep -q "application-debuggable" && bad "the release APK is debuggable" || ok "not debuggable"

certs=$("$BT/apksigner" verify --print-certs "$APK" 2>&1 || true)
echo "$certs" | grep -q "^Signer.*certificate DN" || { echo "$certs"; bad "the APK is not signed (see the Gradle warning; tasks/play-release.md)"; }
echo "$certs" | grep -q "Android Debug" && bad "the APK is signed with the debug key"
echo "$certs" | grep "^Signer.*certificate SHA-256" || true

"$BT/aapt2" dump permissions "$APK" | grep -q "ACCESS_BACKGROUND_LOCATION" && bad "ACCESS_BACKGROUND_LOCATION is in the manifest" || ok "no ACCESS_BACKGROUND_LOCATION"
"$BT/aapt2" dump permissions "$APK" | grep -q "FOREGROUND_SERVICE_LOCATION" && ok "FOREGROUND_SERVICE_LOCATION present" || bad "FOREGROUND_SERVICE_LOCATION missing"

"$BT/aapt2" dump permissions "$APK" | grep -q "com.android.vending.BILLING" \
  && ok "com.android.vending.BILLING present" || bad "com.android.vending.BILLING missing (Offlead Unlock cannot be bought)"

# A build made with VITE_BILLING=fake has the native-adapter branch folded out of
# the app's selector (apps/web/src/lib/entitlement/index.ts), so everything would
# be unlocked on a phone. The normal bundle keeps `...getPlatform()===`android`}function x(){return y()?`.
# grep reads to the end (no -q): stopping early would SIGPIPE unzip and pipefail would call it a failure.
if unzip -p "$APK" 'assets/public/assets/*.js' | grep -E 'getPlatform\(\)===.android.\}function [A-Za-z0-9_$]+\(\)\{return [A-Za-z0-9_$]+\(\)\?' >/dev/null; then
  ok "the web bundle picks the native billing adapter on Android"
else
  bad "the web bundle cannot pick the native billing adapter (built with VITE_BILLING=fake? rebuild without it)"
fi

grep -q "^com.getcapacitor.annotation.CapacitorPlugin -> com.getcapacitor.annotation.CapacitorPlugin:" "$MAP" \
  && ok "R8 kept @CapacitorPlugin" || bad "R8 renamed or removed @CapacitorPlugin: plugins will not load (app/proguard-rules.pro)"
grep -q "^app.offlead.WalkRecorderPlugin -> app.offlead.WalkRecorderPlugin:" "$MAP" \
  && ok "R8 kept WalkRecorderPlugin" || bad "R8 renamed WalkRecorderPlugin"
grep -q "^app.offlead.BillingPlugin -> app.offlead.BillingPlugin:" "$MAP" \
  && ok "R8 kept BillingPlugin" || bad "R8 renamed BillingPlugin"

printf 'size: apk %s bytes, aab %s bytes\n' "$(stat -f %z "$APK" 2>/dev/null || stat -c %s "$APK")" "$(stat -f %z "$AAB" 2>/dev/null || stat -c %s "$AAB")"
[ "$fail" = 0 ] && echo "Release check passed." || { echo "Release check FAILED."; exit 1; }
