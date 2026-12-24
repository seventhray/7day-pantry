#!/bin/bash
# Back to the version before the last deploy: the app and the gateway, in seconds. Run on the live server. The database stays
# as it is: its changes only ever add to it, so the version before works with it, and nothing recorded since is lost.
# Two exceptions: a version from before encryption, once a household is encrypted, and one with older rules than a
# household is on (shared/home.ts, RULES): its devices would only say to restart the app. Then this refuses, and also
# when it can't find out. (To put the data back as well, restore a backup: scripts/restore-test.sh shows how.) The next
# deploy goes forward again. Whatever fails on the way, the version in use stays in use, and there is still a version to
# go back to.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
. scripts/carry.sh
state="$HOME/.local/state/shopping-list"
# Not while the database is copied or made anew: the gateway would let devices write into one that may yet be put aside.
exec 9>"$state/database.lock"; flock -w 600 9 || { echo "the database is being copied or cleaned up: try again in a few minutes" >&2; exit 1; }
# One that was cut off between its two renames left the app under another name.
if [ ! -d web/dist ] && [ -d web/dist-undone ]; then mv web/dist-undone web/dist; fi
to="$(cat "$state/before" 2>/dev/null || true)"
[ -n "$to" ] && [ -d web/dist-before ] || { echo "no version to go back to" >&2; exit 1; }
git cat-file -e "$to^{commit}"
# No answer from the database is not the answer "none".
ask() { local said; said="$(bin/stdb sql -s shopping-live shopping "SELECT COUNT(*) AS n FROM sealed_home$1" 2>/dev/null)" || said=""; grep -oE '^[[:space:]]*[0-9]+[[:space:]]*$' <<<"$said" | tail -1 | tr -d '[:space:]' || true; }
# A version from before encryption shows an encrypted household as an empty one (docs/ENCRYPTION.md).
rules="$(git show "$to:shared/home.ts" 2>/dev/null | sed -n 's/^export const RULES = \([0-9]*\).*/\1/p' || true)"
if [ -z "$rules" ]; then
  locked="$(ask "")"
  [ -n "$locked" ] || { echo "the database doesn't say if any household is encrypted, and $to can't read those. Nothing was changed." >&2; exit 1; }
  [ "$locked" = 0 ] || { echo "$to can't read encrypted households, and there are $locked. Mend this version instead." >&2; exit 1; }
else
  newer="$(ask " WHERE rules > $rules")"
  [ -n "$newer" ] || { echo "the database doesn't say if any household is on newer rules than $to knows. Nothing was changed." >&2; exit 1; }
  [ "$newer" = 0 ] || { echo "$newer households are on newer rules than $to knows: the app would not open them. Mend this version instead." >&2; exit 1; }
fi
from="$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)" swapped=""
stay() {
  trap - EXIT; set +e
  echo "going back did not work: the version in use stays" >&2
  if [ -n "$swapped" ]; then mv web/dist web/dist-before; fi
  if [ ! -d web/dist ]; then mv web/dist-undone web/dist; fi
  git -c advice.detachedHead=false checkout -q "$from"; npm ci --silent
  systemctl --user daemon-reload
  if [ -n "$swapped" ]; then systemctl --user restart shopping-gateway; fi
  exit 1
}
trap stay EXIT
git -c advice.detachedHead=false checkout -q "$to"
npm ci --silent
systemctl --user daemon-reload      # the units are links into the repository: the loaded ones may name a script this version does not have
carry web/dist web/dist-before      # an app still open on the version undone may load one of its files yet
rm -rf web/dist-undone
mv web/dist web/dist-undone
mv web/dist-before web/dist
swapped=1
systemctl --user restart shopping-gateway
trap - EXIT
rm -f "$state/before"; rm -rf web/dist-undone
echo "back to $(git log --oneline -1)"
