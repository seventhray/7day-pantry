#!/bin/bash
# What people delete is gone from the database at once, but its files keep a history of every change, and the server has
# no way to shorten it (for the privacy policy). So once a month the database is made anew from the rows it has now, and
# the old files are deleted. The nightly copies made before still have the old history: they go by their own rules
# (scripts/backup.sh). Run by shopping-clean-history.timer on the live server.
#
# The gateway, by which alone devices reach the database, stays stopped from before the copy until the new database has
# been looked at: as long as the old one may have to go back, nobody can write into the new one. Devices keep their
# changes and send them after. If the new one does not answer, or not with everything, the old one goes back, and this
# fails: it is tried again an hour later, and an alert comes when that does not help.
#
# Deleted are only folders marked .may-go, which nothing but this script does: the one before, once the new one serves;
# and a new one that was found wanting, at the next run that goes well.
#   scripts/clean-history.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
umask 077
. scripts/db-folders.sh
LIVE="${LIST_LIVE:-shopping-live}" GATE="${LIST_GATE:-http://127.0.0.1:4290}" STATE="${LIST_STATE:-$HOME/.local/state/shopping-list}" began=$SECONDS
units() { [ -n "${LIST_NO_UNITS:-}" ] || systemctl --user "$@"; }
# One at a time with the nightly copy, which stops and starts the server too.
mkdir -p "$STATE"; exec 9>"$STATE/database.lock"; flock -w 600 9      # well inside the unit's 30 minutes
settle || exit 1
[ ! -e "$DATA.half" ] || { rm -rf -- "$DATA.new"; rm -f -- "$DATA.half"; }      # half a copy, from a run that was cut off (settle keeps a whole one)
[ -n "${LIST_NO_UNITS:-}" ] || LIST_LOCKED=1 scripts/backup.sh

trap 'units start shopping-stdb shopping-gateway' EXIT      # however this ends, the app is there after it
out="$(LIST_HOLD=1 scripts/fresh-db.sh)" || { echo "$out"; echo "The database is as it was." >&2; exit 1; }
echo "$out" | grep '^  [a-z_]*: ' || true
old="$(sed -n 's/^OLD=//p' <<<"$out")"
[ -n "$old" ] && [ -d "$old/replicas" ] || { echo "the old files are not where they should be: nothing was deleted" >&2; exit 1; }

if [ -z "${LIST_NO_UNITS:-}" ]; then
  # fresh-db.ts compared every row. This is about the server people use: that it runs, on the new files, with all of
  # them.
  count() { bin/stdb sql -s "$LIVE" --format json shopping "SELECT * FROM $1" 2>/dev/null | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8"))[0].rows.length' 2>/dev/null || true; }
  # Nothing may have been written into it yet: else putting the old one back would lose it.
  opened=""; ! systemctl --user is-active --quiet shopping-gateway || opened=1; units stop shopping-gateway
  wrong=""
  for tb in sealed_home account device sealed_key sealed_part sealed_recovery; do
    want="$(sed -n "s/^  $tb: \([0-9]*\).*/\1/p" <<<"$out")" have=""
    for _ in $(seq "${LIST_TRIES:-60}"); do have="$(count $tb)"; [ -z "$have" ] || break; sleep 0.5; done
    [ -n "$want" ] && [ "$have" = "$want" ] || { wrong="$tb: ${have:-no answer}, and it should be ${want:-known}"; break; }
  done
  if [ -n "$wrong" ] && [ -n "$opened" ]; then
    echo "the new database is not right ($wrong), and devices could reach it before it was looked at: it stays in use, and the old one is in $old. Look at both." >&2; exit 1
  fi
  if [ -n "$wrong" ]; then
    units stop shopping-stdb; bad="$DATA.bad-$(date +%Y%m%d-%H%M%S)"
    swap "$old" "$bad" || { echo "$wrong. The old database is in $old and could not be put back" >&2; exit 1; }
    touch "$bad/.may-go"
    echo "the new database is not right ($wrong): the old one is back, and the new one is in $bad" >&2; exit 1
  fi
fi
touch "$old/.may-go"
units start shopping-gateway
if [ -z "${LIST_NO_UNITS:-}" ]; then
  ok=""; for _ in $(seq "${LIST_TRIES:-60}"); do curl -sf -o /dev/null "$GATE/" && ok=1 && break; sleep 0.5; done
  [ -n "$ok" ] || { echo "the new database is in use, and the gateway does not answer: nothing was deleted" >&2; exit 1; }
  rm -f -- "$STATE/products.json"      # searches, from versions before 2026-12-23
fi
for d in "$DATA".old-* "$DATA".bad-*; do [ ! -e "$d/.may-go" ] || rm -r -- "$d"; done
left=""; for d in "$DATA".old-* "$DATA".bad-* "$DATA".empty-*; do [ ! -e "$d" ] || left="$left$(basename "$d") "; done
if [ -n "$left" ]; then      # from a run that was cut off: nobody has said they may go, and they hold what was deleted
  echo "left beside the database, to be looked at and deleted by hand: $left" >&2
  notify "7day Pantry: old database files to delete" "Look at them on the server, beside $DATA: $left" || true
fi
echo "The database's history was deleted. Its files are $(du -sh "$DATA" | cut -f1) now. It took $((SECONDS - began)) s."
