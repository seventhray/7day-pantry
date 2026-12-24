#!/bin/bash
# carry <from> <to>: the app's files named by <from>'s page are copied into <to> where it lacks them, so that an app
# still open on the version in <from> can load them yet. Sourced by deploy.sh and rollback.sh.
carry() {
  [ -f "$1/index.html" ] || return 0
  local f; for f in $(grep -o 'name="app-files" content="[^"]*' "$1/index.html" | cut -d'"' -f4); do
    case "$f" in /assets/*) ;; *) continue;; esac
    [ -e "$2$f" ] || cp -- "$1$f" "$2$f" || true
  done
}
