#!/bin/bash
# What people wrote under More, Send feedback, newest last. Run on the live server.
#   scripts/feedback.sh [how many, 20 by default]
#   scripts/feedback.sh --notify     post an alert when there is something new (shopping-feedback.timer). It says how many and
#                                    not what: the alerts room is read by the local assistant, and anyone may write feedback.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
. scripts/live.sh
sql() { bin/stdb sql -s "${LIST_SERVER:-shopping-live}" "${LIST_DB:-shopping}" "$@" 2>/dev/null; }
if [ "${1:-}" = --notify ]; then
  ids="$(sql --format json "SELECT id FROM feedback WHERE told = false" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8"))[0].rows.map(r => r[0]).join(" ")')"
  [ -n "$ids" ] || exit 0
  n="$(wc -w <<<"$ids")"
  [ -n "$LIST_NOTIFY" ] || { echo "LIST_NOTIFY isn't set (deploy/live.env)" >&2; exit 1; }
  notify "7day Pantry: $n new feedback" "Read it with scripts/feedback.sh"
  for id in $ids; do sql "UPDATE feedback SET told = true WHERE id = $id" >/dev/null; done
  exit 0
fi
sql --format json "SELECT * FROM feedback" | node -e '
  const set = JSON.parse(require("fs").readFileSync(0, "utf8"))[0], cols = set.schema.elements.map(e => e.name.some);
  const rows = set.rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]]))).sort((a, b) => a.at - b.at).slice(-Number(process.argv[1]));
  if (!rows.length) console.log("No feedback yet.");
  // Shown as plain text: nothing in it can move the cursor or change the terminal.
  for (const r of rows) console.log(`${new Date(Number(r.at)).toLocaleString()}  ${r.name}, ${r.phone}, version ${r.version}\n${String(r.text).replace(/[^\P{C}\n]/gu, "").split("\n").map(l => "  " + l).join("\n")}\n`);
' "${1:-20}"
