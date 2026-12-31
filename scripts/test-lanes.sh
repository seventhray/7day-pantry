#!/bin/bash
# Runs test suites side by side. Each argument is a lane: the suites in it run one after another, and the lanes at the
# same time. A suite with arguments is written with colons: textsize:usual:1/3. With no arguments, everything.
#   scripts/test-lanes.sh ui "leak crash" textsize:small:1/3
# Needs npm run dev. Don't edit web/ while it runs. Logs: $LOGS, or a new folder. Not everything can run at once:
# demo with any suite that starts households, as it counts them; keeper likewise. (In braces:
# bash reads it whole before it starts, so it can be changed while it runs.)
{
cd "$(dirname "$0")/.." || exit 1
# A file of shared/ that changed under a running dev server is there twice, once for the app and once for the tests.
! curl -s http://127.0.0.1:4280/src/sealed.ts | grep -q '[.]ts?t=' || { echo "shared/ has changed since npm run dev began: start that again first" >&2; exit 2; }
LOGS=${LOGS:-$(mktemp -d)}; mkdir -p "$LOGS"; bad="$LOGS/failed"; rm -f "$bad"
suite() {
  local spec=$1 name log s=$SECONDS code; name=${spec%%:*}; log="$LOGS/$(tr ':/' '--' <<< "$spec").log"; local args=(); [[ $spec == *:* ]] && IFS=: read -ra args <<< "${spec#*:}"
  timeout 580 npm run -s "test:$name" -- "${args[@]}" > "$log" 2>&1; code=$?; [ $code = 0 ] || echo "$spec" >> "$bad"
  echo "$spec exit $code $((SECONDS - s))s: $(grep -hE '^[0-9]+ passed' "$log" | awk '{p+=$1; f+=$3} END {print p+0" passed, "f+0" failed"}')"
}
lanes() { local l t; for l in "$@"; do ( for t in $l; do suite "$t"; done ) & done; wait; }
if [ $# -gt 0 ]; then lanes "$@"; else
  lanes ui sealed stores offline recipes "products cooking widgets offers" a11y a11y-more connection "region languages" made-up "leak crash beta passkey unopened tour lists planning usage-notice wide" "left full late box" "unit home server rollback confined" textsize:{usual,small}:{1,2,3}/3
  lanes "clean fresh restore" own "phone-ocr phone-scripts"; lanes keeper; lanes demo
fi
echo "$SECONDS s, logs in $LOGS"
[ ! -s "$bad" ] || { echo "failed: $(tr '\n' ' ' < "$bad")"; exit 1; }
exit
}
