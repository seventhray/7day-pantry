#!/bin/bash
# Proves a backup restores: the newest copy (or the one named) is unpacked to a scratch folder, and a server is started
# from it alone, on its own port, with the keys from the copy. It must accept the owner's saved sign-in, hold the
# household's rows, and take a change. The live server is only read, to compare row counts. Weekly by
# shopping-restore-test.timer; a failure sends an alert. Prints counts, never contents.
#   scripts/restore-test.sh [copy.tar.zst]
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
umask 077
. scripts/live.sh
DEST="$LIST_BACKUP_DIR"
PORT=3039 URL="http://127.0.0.1:3039"
copy="${1:-$(ls -1 "$DEST"/shopping-*.tar.zst | sort | tail -1)}"
dir="$(mktemp -d "$DEST/restore-test.XXXXXX")"
pid=""
cleanup() { if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf -- "$dir"; }
trap cleanup EXIT
fail() { echo "RESTORE TEST FAILED: $*" >&2; exit 1; }
if curl -s -o /dev/null "$URL/v1/ping"; then fail "something is already on port $PORT"; fi

echo "copy: $(basename "$copy"), $(du -h "$copy" | cut -f1)"
tar -C "$dir" --zstd -xf "$copy" || fail "the copy does not unpack"
data="$dir/${LIST_DATA#/}"; keys="$dir/${HOME#/}/.local/share/spacetimedb/config"
[ -f "$keys/id_ecdsa" ] && [ -f "$keys/cli.toml" ] || fail "the signing keys are not in the copy"
rm -f "$data/spacetime.pid"
t0=$(date +%s%N)
"$HOME/.local/share/spacetimedb/bin/current/spacetimedb-standalone" start --listen-addr "127.0.0.1:$PORT" --data-dir "$data" --jwt-key-dir "$keys" >"$dir/log" 2>&1 &
pid=$!
for _ in $(seq 150); do curl -sf -o /dev/null "$URL/v1/ping" && break; kill -0 "$pid" 2>/dev/null || { tail -5 "$dir/log" >&2; fail "the server stopped"; }; sleep 0.2; done

# Read as the database's owner, with the sign-in from the copy: it is good only if the keys are the right ones.
token() { sed -nE 's/^spacetimedb_token *= *"([^"]+)".*/\1/p' "$1/cli.toml"; }
count() {   # count <server> <keys folder> <table>
  curl -sf -H @- --data "SELECT COUNT(*) AS n FROM $3" "$1/v1/database/shopping/sql" <<<"authorization: Bearer $(token "$2")" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8"))[0].rows[0][0]'
}
members=""
for _ in $(seq 50); do members="$(count "$URL" "$keys" member 2>/dev/null)" && [ -n "$members" ] && break; sleep 0.2; done
[ -n "$members" ] || { tail -5 "$dir/log" >&2; fail "the owner's sign-in does not work on the restored server"; }
echo "started and signed in after $(( ($(date +%s%N) - t0) / 1000000 )) ms"
declare -A n
for tb in household member account list item recipe store_price known_item sealed_home sealed_change sealed_part; do
  got="$(count "$URL" "$keys" "$tb")"; live="$(count http://127.0.0.1:3030 "$HOME/.local/share/spacetimedb/config" "$tb" || echo '?')"
  echo "  $tb: $got restored, $live live now"
  case "$tb" in household | member) [ "$got" -gt 0 ] || fail "no $tb rows" ;; esac
  n[$tb]="$got"
done
# A household is readable, with a list, or encrypted: then its log runs on from its snapshot without a gap
# (docs/ENCRYPTION.md). What is in the boxes only its phones can tell.
[ $((n[list] + n[sealed_home])) -gt 0 ] || fail "no lists, and no encrypted household"
if [ "${n[sealed_home]}" -gt 0 ]; then
  curl -sf -H @- --data "SELECT household_id, seq, snap, first, manifest FROM sealed_home" "$URL/v1/database/shopping/sql" <<<"authorization: Bearer $(token "$keys")" >"$dir/homes"
  curl -sf -H @- --data "SELECT key FROM sealed_change" "$URL/v1/database/shopping/sql" <<<"authorization: Bearer $(token "$keys")" >"$dir/changes"
  curl -sf -H @- --data "SELECT key FROM sealed_part" "$URL/v1/database/shopping/sql" <<<"authorization: Bearer $(token "$keys")" >"$dir/parts"
  node -e '
    const rows = f => JSON.parse(require("fs").readFileSync(process.argv[1] + "/" + f, "utf8"))[0].rows, changes = new Set(rows("changes").map(r => r[0])), parts = new Set(rows("parts").map(r => r[0]));
    for (const [id, seq, snap, first, manifest] of rows("homes")) {
      for (let n = Number(first); n <= Number(seq); n++) if (!changes.has(`${id}:${n}`)) throw new Error("a change is missing");
      if (Number(first) > Number(snap) + 1 || (Number(snap) && !parts.has(`${id}:${manifest}`))) throw new Error("a snapshot is missing");
    }' "$dir" 2>/dev/null || fail "an encrypted household is not whole"
  echo "  ${n[sealed_home]} encrypted: every log runs on from its snapshot"
fi
# It takes a change, too: a household of nobody's, in the scratch copy only.
code="$(tr -dc 'ABCDEFGHJKLMNPQRSTUVWXYZ' </dev/urandom | head -c 12 || true)"
before="$(count "$URL" "$keys" household)"
bin/stdb call --anonymous -s "$URL" shopping create_household '"Restore"' '"Test"' "\"restoretest$RANDOM\"" "\"$code\"" >/dev/null 2>&1 || fail "it refuses a change"
[ "$(count "$URL" "$keys" household)" = $((before + 1)) ] || fail "a change did not stick"
echo "restore test passed"
