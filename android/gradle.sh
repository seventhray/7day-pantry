#!/bin/bash
# Runs Gradle for the app, in the one version named here. It is fetched once, checked against its sum, and kept in
# ~/.cache/7day-pantry. In place of Gradle's own wrapper, which is a program file nobody can read.
#   android/gradle.sh assembleDebug
set -euo pipefail
version=8.11.1 sum=f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6
kept="${XDG_CACHE_HOME:-$HOME/.cache}/7day-pantry"
if [ ! -x "$kept/gradle-$version/bin/gradle" ]; then
  mkdir -p "$kept"
  new="$(mktemp -d "$kept/new.XXXXXX")"
  trap 'rm -rf "$new"' EXIT
  zip="$new/gradle.zip"
  curl -fsSL --retry 3 -o "$zip" "https://services.gradle.org/distributions/gradle-$version-bin.zip"
  echo "$sum  $zip" | sha256sum --check --quiet
  unzip -q "$zip" -d "$new"
  mv -T "$new/gradle-$version" "$kept/gradle-$version"
  rm -rf "$new"
  trap - EXIT
fi
cd "$(dirname "$(readlink -f "$0")")"
exec "$kept/gradle-$version/bin/gradle" "$@"
