#!/usr/bin/env bash
# Builds the Android app (Trusted Web Activity) that opens https://ameborsa.com/fpo/ full screen.
# The app is a thin Chrome wrapper: game updates go out with scripts/deploy_fpo.sh, no new APK needed.
#
#   bash scripts/build_android.sh            -> android/app-release-signed.apk (+ .aab for Play)
#
# Everything outside git lives in C:\Users\AME\.fpo-android:
#   tools/                 Bubblewrap CLI (npm, not a project dependency)
#   sdk/                   Android SDK (cmdline-tools in bin/, build-tools 36.1.0, platforms;android-36)
#   fpo-release.jks        signing key, alias "fpo"   <- back it up: updates must be signed with it
#   keystore-password.txt  its password (store and key use the same one)
# ~/.bubblewrap/config.json points Bubblewrap at the JDK 17 and that SDK. Its jdkPath is the 8.3 short
# form (C:\PROGRA~1\...): Bubblewrap runs apksigner without quoting the java path, so a space breaks signing.
#
# Only android/twa-manifest.json, android/assetlinks.json and android/.gitignore are in git; the
# Gradle project is regenerated from twa-manifest.json. After changing the manifest, bump
# appVersionCode (or drop --skipVersionUpgrade) so phones accept the new APK as an update.
# assetlinks.json must stay in step with the key's SHA-256; deploy_fpo.sh publishes it at
# https://ameborsa.com/.well-known/assetlinks.json (without it the app shows an address bar).
set -euo pipefail
FPO_ANDROID="${FPO_ANDROID:-/c/Users/AME/.fpo-android}"
BW="$FPO_ANDROID/tools/node_modules/@bubblewrap/cli/bin/bubblewrap.js"
export JAVA_HOME="${JAVA_HOME:-/c/Program Files/Microsoft/jdk-17.0.20.101-hotspot}"
export ANDROID_HOME="$FPO_ANDROID/sdk"
PW="$(cat "$FPO_ANDROID/keystore-password.txt")"
export BUBBLEWRAP_KEYSTORE_PASSWORD="$PW" BUBBLEWRAP_KEY_PASSWORD="$PW"
# Bubblewrap runs "gradlew.bat" from the project folder through cmd; with this set, cmd skips the current folder
unset NoDefaultCurrentDirectoryInExePath
# Gradle gets its own home with the daemon off: a daemon left running locks app/build, and the
# next "update" then fails half way through regenerating the project.
export GRADLE_USER_HOME="$FPO_ANDROID/gradle"
mkdir -p "$GRADLE_USER_HOME"
printf 'org.gradle.daemon=false\n' > "$GRADLE_USER_HOME/gradle.properties"

cd "$(dirname "$0")/../android"
node "$BW" update --skipVersionUpgrade
# Keep "enableSiteSettingsShortcut": true in twa-manifest.json. With false, Bubblewrap leaves
# ManageDataLauncherActivity out of the manifest, but androidbrowserhelper 2.8 still enables it at
# launch and the app crashes on start ("Component class ...ManageDataLauncherActivity does not exist").
grep -q '"enableSiteSettingsShortcut": true' twa-manifest.json || { echo "twa-manifest.json: enableSiteSettingsShortcut must be true" >&2; exit 1; }
node "$BW" build --skipPwaValidation
ls -la app-release-signed.apk app-release-bundle.aab 2>/dev/null || true
