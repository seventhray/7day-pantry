#!/bin/bash
# Once every household is encrypted: a new database with only accounts and locked boxes, in the place of the old one,
# whose files still hold what was written in words before (docs/ENCRYPTION.md, "Moving a household over", step 5). Run
# on the live server. Phones reconnect by themselves; the app is away for about half a minute. Nothing is deleted here: the
# old folder stays beside the new one, and the end says what is left to delete. If anything is not the same, the old
# database goes on as before.
#   scripts/fresh-db.sh
#   LIST_HOLD=1 scripts/fresh-db.sh         the gateway stays stopped: whoever called this starts it, once the new database is looked at
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
umask 077
. scripts/db-folders.sh
KEYS="${LIST_KEYS:-$HOME/.local/share/spacetimedb/config}" STDB="${LIST_STDB_ROOT:-$HOME/.local/share/spacetimedb}"
OLD_PORT=3041 NEW_PORT=3042 new="$DATA.new" old="$DATA.old-$(date +%Y%m%d-%H%M%S)" pids=() swapped=0 begun=0
units() { [ -n "${LIST_NO_UNITS:-}" ] || systemctl --user "$@"; }
# One at a time with the nightly copy, a deploy and a rollback. clean-history.sh, which calls this with LIST_HOLD, has
# the lock already.
[ -n "${LIST_HOLD:-}" ] || { state="${LIST_STATE:-$HOME/.local/state/shopping-list}"; mkdir -p "$state"; exec 9>"$state/database.lock"; flock -w 600 9 || { echo "the database is being copied or changed: try again in a few minutes" >&2; exit 1; }; }
settle || exit 1
[ ! -e "$new" ] || { echo "$new is there already, from a run that stopped: look at it, then move it away" >&2; exit 1; }
# Room for a second database, and some: a disk filled by the copy would keep the server from starting.
size="$(du -sk -- "$DATA" | cut -f1)" free="$(df -Pk -- "$(dirname -- "$DATA")" | awk 'NR == 2 { print $4 }')"
[ "$free" -ge $((size * 2 + 102400)) ] || { echo "not enough room beside the database: $((free / 1024)) MB free, and it is $((size / 1024)) MB" >&2; exit 1; }
stop() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; for p in "${pids[@]}"; do wait "$p" 2>/dev/null || true; done; pids=(); }
finish() {
  stop
  local ok=""; settle && ok=1
  # Half a copy goes before anything starts: on a disk that is nearly full the server needs the room.
  [ "$swapped" = 1 ] || [ ! -e "$DATA.half" ] || { rm -rf -- "$new"; rm -f -- "$DATA.half"; }
  # restart: a server that came up in the moment before the swap has the folder before open.
  if [ -n "$ok" ]; then units restart shopping-stdb; [ -n "${LIST_HOLD:-}" ] || units start shopping-gateway; fi
  [ "$swapped" = 1 ] || { if [ -z "$ok" ]; then echo "NOT DONE, and there is no database in $DATA. Nothing was started." >&2; elif [ "$begun" = 1 ]; then echo "NOT DONE: cut off while the folders were swapped. The database in use is the one settle kept: look at $DATA and the folders beside it" >&2; else echo "NOT DONE: the database is as it was." >&2; fi; }
}
start() { "$STDB/bin/current/spacetimedb-standalone" start --listen-addr "127.0.0.1:$2" --data-dir "$1" --jwt-key-dir "$KEYS" >"$3" 2>&1 & pids+=($!); for _ in $(seq 150); do curl -sf -o /dev/null "http://127.0.0.1:$2/v1/ping" && return; sleep 0.2; done; echo "the server on port $2 did not start:" >&2; tail -3 "$3" >&2; return 1; }
trap finish EXIT
units stop shopping-gateway shopping-stdb
touch "$DATA.half"; mkdir -p "$new"; log="$(mktemp -d)"
start "$DATA" $OLD_PORT "$log/old"; start "$new" $NEW_PORT "$log/new"
"$STDB/bin/current/spacetimedb-cli" --root-dir="$STDB" --config-path="$KEYS/cli.toml" publish -s "http://127.0.0.1:$NEW_PORT" --module-path server -y shopping >"$log/publish" 2>&1 || { tail -5 "$log/publish" >&2; exit 1; }
node scripts/fresh-db.ts "http://127.0.0.1:$OLD_PORT" "http://127.0.0.1:$NEW_PORT" "$KEYS/cli.toml"
stop
units stop shopping-gateway shopping-stdb      # once more: something may have started them since
rm -f -- "$DATA.half"; begun=1; rc=0
swap "$new" "$old" || rc=$?
[ "$rc" != 1 ] || { touch "$DATA.half"; begun=0; }      # all as it was: what is in $new is the copy, and goes
[ "$rc" = 0 ] || { echo "the new database could not take the old one's place" >&2; exit 1; }
swapped=1; echo "OLD=$old"
echo "The new database is in use. Open the app on a phone and check it. Then what was written in words goes with:"
echo "  rm -r '$old'"
echo "  rm $LIST_BACKUP_DIR/shopping-*.tar.zst ~/.local/state/shopping-list/products.json"
echo "  scripts/backup.sh"
echo "and the copies made of those: restic forget for the shopping-list backups, then prune, there and on the offsite copy."
