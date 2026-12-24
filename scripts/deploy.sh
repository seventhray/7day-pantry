#!/bin/bash
# Run on the live server, from the project's folder: bring the code up to date, publish the module to the list's own server
# (database "shopping") and rebuild the app the gateway serves. The database keeps its data; a schema change that would
# lose data is refused by SpacetimeDB.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
. scripts/carry.sh
# Bash reads a script as it runs, so after a pull the new version of this one starts over.
if [ "${1:-}" != pulled ]; then git checkout -q main; git pull -q --ff-only forgejo main; exec "$PWD/scripts/deploy.sh" pulled; fi
# What runs now, to go back to (scripts/rollback.sh).
was="$(cat web/dist/version 2>/dev/null || true)"
npm ci --silent && npm --prefix server ci --silent && npm --prefix web ci --silent
bin/stdb server add --url http://127.0.0.1:3030 shopping-live 2>/dev/null || true
bin/stdb build --module-path server
# The app is built beside the one in use, before the database changes: if it does not build, nothing has.
npm --prefix web run build -- --outDir dist-next --emptyOutDir >/dev/null
git rev-parse --short HEAD > web/dist-next/version
# The build's source maps, by version, for reading error reports (scripts/errors.ts); never served.
maps="$HOME/.local/state/shopping-list/maps"; mkdir -p "$maps/$(git rev-parse --short HEAD)"
find web/dist-next -name '*.map' -exec mv -t "$maps/$(git rev-parse --short HEAD)" {} +
ls -1dt "$maps"/*/ | tail -n +31 | xargs -r rm -r --
# The receipt OCR service (ocr/): its image is rebuilt when its files change; the unit is installed from the repo.
ocr_tag="localhost/shopping-ocr:$(git log -1 --format=%h -- ocr)"
if ! podman image exists "$ocr_tag"; then
  podman build -q -t "$ocr_tag" ocr/ >/dev/null
  podman tag "$ocr_tag" localhost/shopping-ocr:current
fi
mkdir -p ~/.config/containers/systemd
for f in shopping-ocr.container shopping-ocr.network; do
  if ! cmp -s "ocr/$f" ~/.config/containers/systemd/"$f"; then cp "ocr/$f" ~/.config/containers/systemd/; systemctl --user daemon-reload; fi
done
# The same models for phones that read receipts themselves (web/src/ocr.worker.ts), and the program that runs them.
models="$HOME/.local/state/shopping-list/ocr-models"; ort="$models/ort-$(node -p 'require("./web/node_modules/onnxruntime-web/package.json").version').wasm"
[ -f "$ort" ] || { mkdir -p "$models" && cp web/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm "$ort"; }
if [ ! -f "$models/v6s/chars.json" ]; then
  mkdir -p "$models/v6s"; at=/usr/local/lib/python3.13/site-packages/rapidocr/models
  podman run --rm --network none "$ocr_tag" cat $at/PP-OCRv6_det_small.onnx > "$models/v6s/find.onnx"
  podman run --rm --network none "$ocr_tag" cat $at/PP-OCRv6_rec_small.onnx > "$models/v6s/read.onnx"
  podman run --rm --network none "$ocr_tag" python3 -c "import json, onnxruntime as o; print(json.dumps(o.InferenceSession('$at/PP-OCRv6_rec_small.onnx', providers=['CPUExecutionProvider']).get_modelmeta().custom_metadata_map['character'].split(chr(10))))" 2>/dev/null > "$models/v6s/chars.tmp"
  mv "$models/v6s/chars.tmp" "$models/v6s/chars.json"
fi
systemctl --user restart shopping-ocr
for u in shopping-stdb.service shopping-folders.service shopping-restore-test.service shopping-restore-test.timer shopping-feedback.service shopping-feedback.timer shopping-clean-history.service shopping-clean-history.timer; do ln -sfn "$PWD/deploy/$u" ~/.config/systemd/user/$u; done
# The tunnel's key under a name its unit can give (deploy/shopping-tunnel.service).
key="$HOME/.cloudflared/7day-pantry.json"; [ -e "$key" ] || ln -s "$(sed -n 's/^tunnel: *//p' deploy/shopping.yml).json" "$key"
systemctl --user daemon-reload   # the units are links to deploy/. The database and the tunnel take up a change when they start next.
systemctl --user enable --now shopping-restore-test.timer shopping-feedback.timer shopping-clean-history.timer 2>/dev/null
# Not while the database is copied or made anew (scripts/backup.sh, clean-history.sh): a gateway started then would let
# devices write into a database that may yet be put aside.
exec 9>"$HOME/.local/state/shopping-list/database.lock"; flock -w 600 9 || { echo "the database is being copied or cleaned up: deploy again in a few minutes" >&2; exit 1; }
# Everything is ready: the database, then the app, then the gateway, within a second or two of each other.
bin/stdb publish -s shopping-live --module-path server -y shopping
# The files of the version before stay on the server for one more: an app that is still open may load one of them yet.
carry web/dist web/dist-next
rm -rf web/dist-before; [ ! -d web/dist ] || mv web/dist web/dist-before
mv web/dist-next web/dist
[ -z "$was" ] || echo "$was" > "$HOME/.local/state/shopping-list/before"
# The gateway writes its reports here, and nowhere else (deploy/shopping-gateway.service).
state="$HOME/.local/state/shopping-list"; mkdir -p "$state/reports"
[ ! -f "$state/errors.json" ] || [ -f "$state/reports/errors.json" ] || mv "$state/errors.json" "$state/reports/errors.json"
systemctl --user restart shopping-gateway
port="$(sed -n 's/^LIST_PORT=//p' deploy/live.env)"
for _ in $(seq 40); do up="$(curl -sf -m 2 "http://127.0.0.1:$port/version" || true)"; [ -z "$up" ] || break; sleep 0.5; done
[ -n "$up" ] || { journalctl --user -u shopping-gateway -n 15 --no-pager >&2; echo "the gateway doesn't answer. Back to the version before: scripts/rollback.sh" >&2; exit 1; }
echo "deployed $(git log --oneline -1)"
