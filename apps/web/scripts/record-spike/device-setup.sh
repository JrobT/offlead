#!/usr/bin/env bash
# T5: installs the debug APK on one device and grants what the recording
# spike needs, so no permission dialogs get in the way of a test run.
#
#   apps/web/scripts/record-spike/device-setup.sh <serial> [apk]
#
# <serial> comes from `adb devices` (e.g. emulator-5560, or the A15's serial).
set -euo pipefail

ADB="${ADB:-$HOME/Library/Android/sdk/platform-tools/adb}"
SERIAL="${1:?usage: device-setup.sh <serial> [apk]}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APK="${2:-$HERE/../../android/app/build/outputs/apk/debug/app-debug.apk}"
PKG=app.offlead

adb_() { "$ADB" -s "$SERIAL" "$@"; }

echo "Installing $APK on $SERIAL"
adb_ install -r "$APK"

for perm in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do
  adb_ shell pm grant "$PKG" "android.permission.$perm"
done

echo "Location services enabled: $(adb_ shell cmd location is-location-enabled 2>/dev/null || echo unknown)"
echo "Granted runtime permissions:"
adb_ shell dumpsys package "$PKG" | grep -E 'android\.permission\.(ACCESS_(FINE|COARSE|BACKGROUND)_LOCATION|POST_NOTIFICATIONS): granted' || true
echo "Background location (must be absent):"
adb_ shell dumpsys package "$PKG" | grep -c ACCESS_BACKGROUND_LOCATION || true
echo "Battery optimisation exemption list entry (empty = optimised):"
adb_ shell dumpsys deviceidle whitelist | grep "$PKG" || true
