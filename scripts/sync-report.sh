#!/bin/bash
# How well changes get through: the counts phones reported, by day (shared/sync-stats.ts). Run on the live server.
#   scripts/sync-report.sh [days, 14 by default]
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
bin/stdb sql -s "${LIST_SERVER:-shopping-live}" "${LIST_DB:-shopping}" --format json "SELECT * FROM sync_stat" 2>/dev/null | node scripts/sync-report.ts "${1:-14}"
