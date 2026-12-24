#!/bin/bash
# The Play Store app (android/): one window that opens https://7daypantry.com in Android's own WebView, with a small
# script that gives the page what a browser would (android/app/src/main/assets/page.js). It updates with the website;
# this is built again only for a change in the app itself. Runs on the desktop.
#   scripts/android.sh              builds android/out/7day-pantry-<version>.aab (for Play Console) and .apk (to try on a device by cable)
# Needs ~/.bubblewrap (Java 17 and Google's command line tools) and the upload key in ~/.secrets, neither of them in
# Git. For a new version raise versionCode and versionName in android/app/build.gradle: Play takes no number twice.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/../android"
export PANTRY_KEY="$HOME/.secrets/pantry-upload.jks" JAVA_HOME="$HOME/.bubblewrap/jdk"; set -a; . "$HOME/.secrets/pantry-upload.env"; set +a
[ -f "$PANTRY_KEY" ] || { echo "no upload key at $PANTRY_KEY" >&2; exit 1; }
echo "sdk.dir=$HOME/.bubblewrap/android_sdk" > local.properties
./gradle.sh -q bundleRelease assembleRelease
v="$(sed -nE "s/^ *versionName '([^']+)'.*/\1/p" app/build.gradle)"; mkdir -p out
cp app/build/outputs/bundle/release/app-release.aab "out/7day-pantry-$v.aab"; cp app/build/outputs/apk/release/app-release.apk "out/7day-pantry-$v.apk"
ls -la out | awk 'NR>1 && $9 ~ /pantry/ {print $5, $9}'
