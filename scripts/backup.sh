#!/bin/bash
# A copy of the list's database, the server's signing keys, the shared lists of receipt names and prices, and the usage
# page's totals, in LIST_BACKUP_DIR. A nightly restic backup takes it from there. The keys matter as much as the data: every phone's sign-in is signed with
# them, so without them a restored server knows nobody (before, they were in no backup). The server writes as it runs,
# so shopping-stdb stops for the second the copy takes; phones reconnect and their outboxes catch up. Kept: the newest
# 14, and the last of each day for 14 days, so a day of many deploys never pushes out the days before. Restore:
# DESIGN.md, Restoring. scripts/restore-test.sh proves every week that a copy restores.
set -euo pipefail
umask 077
# Not while the database is being made anew (scripts/clean-history.sh, which holds the lock when it calls this).
[ -n "${LIST_LOCKED:-}" ] || { mkdir -p "$HOME/.local/state/shopping-list"; exec 9>"$HOME/.local/state/shopping-list/database.lock"; flock -w 1800 9; }
cd "$(dirname "$(readlink -f "$0")")/.."
. scripts/db-folders.sh      # DATA, settle, notify
KEYS="${LIST_KEYS:-$HOME/.local/share/spacetimedb/config}"
DEST="$LIST_BACKUP_DIR"
KEEP="${LIST_BACKUP_KEEP:-14}"
NAMES="${LIST_NAMES:-$HOME/.local/state/shopping-list/reports/names.json}"      # gateway/names.ts; none yet on a new server
PRICES="$(dirname "$NAMES")/prices.json"      # gateway/prices.ts
USAGE="${LIST_USAGE_DIR:-$HOME/.local/state/shopping-list/usage}/days.json"      # scripts/usage.ts
[ -f "$NAMES" ] || NAMES=""
[ -f "$PRICES" ] || PRICES=""
[ -f "$USAGE" ] || USAGE=""
mkdir -p "$DEST"; chmod 700 "$DEST"
out="$DEST/shopping-$(date +%Y-%m-%d-%H%M%S).tar.zst"
settle
rm -f -- "$DEST"/shopping-*.tar.zst.part      # from a copy that was cut off: on a full disk the server can't start
systemctl --user stop shopping-stdb
trap 'rm -f -- "$out.part"; systemctl --user start shopping-stdb' EXIT
tar -C / --zstd -cf "$out.part" "${DATA#/}" "${KEYS#/}" ${NAMES:+"${NAMES#/}"} ${PRICES:+"${PRICES#/}"} ${USAGE:+"${USAGE#/}"}
mv "$out.part" "$out"
systemctl --user start shopping-stdb
trap - EXIT
chmod 600 "$DEST"/shopping-*.tar.zst
# Names sort by time. Seen newest first, a copy stays when it is among the newest KEEP or the first (so the last) of its
# day.
n=0; days=0; last=""
for f in $(ls -1 "$DEST"/shopping-*.tar.zst | sort -r); do
  day="$(basename "$f" | cut -c10-19)"; n=$((n + 1)); keep=0
  [ "$n" -le "$KEEP" ] && keep=1
  if [ "$day" != "$last" ]; then last="$day"; days=$((days + 1)); [ "$days" -le "$KEEP" ] && keep=1; fi
  [ "$keep" = 1 ] || rm -- "$f"
done
echo "saved $out"
# How large the database and the copies are, for the usage page.
stored="${LIST_USAGE_DIR:-$HOME/.local/state/shopping-list/usage}/stored.json"
if [ -d "$(dirname "$stored")" ]; then
  printf '{"database":%s,"backups":%s}\n' "$(du -sb "$DATA" | cut -f1)" "$(du -sb "$DEST" | cut -f1)" > "$stored.tmp" && mv "$stored.tmp" "$stored" || true
fi
# Folders put aside after a clean-up that went wrong hold what people have deleted, and only a person deletes them. Said
# again every night after three days: the clean-up itself, which says so too, runs once a month.
since="$(date -d '3 days ago' +%Y%m%d-%H%M%S)" left=""
for d in "$DATA".old-* "$DATA".bad-* "$DATA".empty-*; do t="${d##*.}"; t="${t#*-}"; if [ -e "$d" ] && [[ "$t" < "$since" ]]; then left="$left$(basename "$d") "; fi; done
if [ -n "$left" ]; then
  echo "beside the database for more than three days: $left" >&2
  notify "7day Pantry: old database files to delete" "Look at them on the server, beside $DATA: $left" || true
fi
