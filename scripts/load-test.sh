#!/bin/bash
# The load test on a scratch server of its own (port 3038, a temporary folder, gone after). Never touches the live one,
# but shares its machine: keep it short. Phones and server run on the same machine, so this measures the server, not the
# internet.
#   scripts/load-test.sh [households phones seconds gap]...   (steps of four; by default 20, 100 and 250 households)
#   LIST_SEALED=1 scripts/load-test.sh 100 4 20 4             (encrypted households)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
URL=http://127.0.0.1:3038
[ $# -gt 0 ] || set -- 20 4 20 4  100 4 20 4  250 4 20 4
if curl -s -o /dev/null "$URL/v1/ping"; then echo "something is already on port 3038" >&2; exit 1; fi
dir="$(mktemp -d "${TMPDIR:-/tmp}/list-load.XXXXXX")"; pid=""
cleanup() { if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf -- "$dir"; }
trap cleanup EXIT
bindir=.tools/spacetimedb; [ -e "$bindir/bin/current" ] || bindir="$HOME/.local/share/spacetimedb"
"$bindir/bin/current/spacetimedb-standalone" start --listen-addr 127.0.0.1:3038 --data-dir "$dir/stdb" --jwt-key-dir "$bindir/config" >"$dir/log" 2>&1 &
pid=$!
for _ in $(seq 100); do curl -sf -o /dev/null "$URL/v1/ping" && break; sleep 0.2; done
bin/stdb publish --server "$URL" --module-path server -y load >/dev/null 2>&1 || { echo "the module did not publish" >&2; exit 1; }
bin/stdb sql -s "$URL" load "INSERT INTO server_rules (id, readable, homes_a_day) VALUES (0, true, 1000000)" >/dev/null 2>&1
bad=0
while [ $# -ge 4 ]; do
  c0=$(awk '{print $14+$15}' "/proc/$pid/stat"); s0=$(date +%s)
  LIST_URI=ws://127.0.0.1:3038 LIST_DB=load npx tsx --import ./tests/with-rules.mjs tests/load.ts "$1" "$2" "$3" "$4" 2>&1 | grep -v INFO || bad=1
  c1=$(awk '{print $14+$15}' "/proc/$pid/stat")
  echo "  server: $(( (c1 - c0) / ($(date +%s) - s0) ))% of one core on average, $(awk '/VmRSS/{print int($2/1024)}' "/proc/$pid/status") MB"
  shift 4
done
exit $bad
