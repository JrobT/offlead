#!/usr/bin/env bash
# T5/T14: prints the merged-manifest evidence for the last debug build: the
# permissions (no ACCESS_BACKGROUND_LOCATION), the location service, the
# backup exclusions and the FileProvider paths, plus what's installed on
# <serial>.
#
#   apps/web/scripts/record-spike/manifest-check.sh <serial> > docs/evidence/T05/merged-manifest-permissions.txt
set -euo pipefail

SERIAL="${1:?usage: manifest-check.sh <serial>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AND="$(cd "$HERE/../../android" && pwd)"
MERGED="$AND/app/build/intermediates/merged_manifests/debug/processDebugManifest/AndroidManifest.xml"
REPORT="$AND/app/build/outputs/logs/manifest-merger-debug-report.txt"
APK="$AND/app/build/outputs/apk/debug/app-debug.apk"
ADB="${ADB:-$HOME/Library/Android/sdk/platform-tools/adb}"
AAPT="${AAPT:-$HOME/Library/Android/sdk/build-tools/36.0.0/aapt}"
# Paths in the merger report, shortened to the repo and the package.
shorten() { sed -E 's#/[^ ]*/apps/web/#apps/web/#g; s#[^ ]*node_modules/\.pnpm/[^ ]*/node_modules/##g; s#/Users/[^/ ]+/#~/#g'; }
# One block of the merger report: its first line, up to the next top-level line.
section() { sed -n "/^$1/,\$p" "$REPORT" | awk 'NR == 1 { print; next } /^[a-z]/ { exit } { print }' | shorten; }

echo "# Merged-manifest check ($(date -u +%Y-%m-%dT%H:%MZ), debug build, app.offlead)"
echo
echo "## aapt dump permissions app-debug.apk"
"$AAPT" dump permissions "$APK"
echo
echo "## uses-permission and the location service in the merged manifest"
echo "## (apps/web/android/app/build/intermediates/merged_manifests/debug/processDebugManifest/AndroidManifest.xml)"
grep -n -E '<uses-permission|<uses-feature|<service|foregroundServiceType|WalkRecorderService|BackgroundGeolocationService' "$MERGED" | sed 's/^ *//'
echo
echo "## grep -c ACCESS_BACKGROUND_LOCATION in the merged manifest (must be 0)"
grep -c ACCESS_BACKGROUND_LOCATION "$MERGED" || true
echo
echo "## Manifest merger decisions (manifest-merger-debug-report.txt)"
section 'service#app.offlead.WalkRecorderService'
section 'service#com.equimaps.capacitor_background_geolocation.BackgroundGeolocationService'
section 'uses-permission#android.permission.ACCESS_BACKGROUND_LOCATION'
echo '(The tools:node="remove" guard has nothing to remove: the build logs'
echo ' "uses-permission#android.permission.ACCESS_BACKGROUND_LOCATION was tagged at AndroidManifest.xml'
echo ' to remove other declarations but no other declaration present", i.e. no library merges it in.)'
echo
echo "## Backups off (SPEC §13): merged <application> attributes"
grep -n -E 'android:allowBackup|android:dataExtractionRules|android:fullBackupContent' "$MERGED" | sed 's/^ *//'
echo "## Backup rule files and the FileProvider paths in the APK"
unzip -l "$APK" | grep -E 'res/xml/(data_extraction_rules|backup_rules|file_paths)\.xml' | awk '{print $4, $1 " bytes"}'
echo "## res/xml/file_paths.xml (FileProvider: cache dir only)"
grep -E '<(cache|external|files|root|external-files|external-cache)-path' "$AND/app/src/main/res/xml/file_paths.xml" | sed 's/^ *//'
echo
echo "## Installed on $SERIAL: package flags (no ALLOW_BACKUP; Android sets it unless allowBackup=\"false\")"
"$ADB" -s "$SERIAL" shell dumpsys package app.offlead | grep -E '^\s+pkgFlags=' | sed 's/^ *//'
echo "## dumpsys backup, first line (the emulator's Backup Manager is off, so bmgr backupnow can't run)"
"$ADB" -s "$SERIAL" shell dumpsys backup | head -1
echo
echo "## Installed on $SERIAL: requested and runtime permissions (dumpsys package app.offlead)"
"$ADB" -s "$SERIAL" shell dumpsys package app.offlead | sed -n '/requested permissions:/,/User 0:/p' | sed '$d'
"$ADB" -s "$SERIAL" shell dumpsys package app.offlead | grep -E 'android\.permission\.[A-Z_]+: granted' | sed 's/^ *//'
