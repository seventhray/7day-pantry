#!/bin/bash
# The database's folders, and how one takes the place of the other. Sourced by fresh-db.sh, clean-history.sh and
# backup.sh. Run by itself before the server starts (deploy/shopping-folders.service):
#   scripts/db-folders.sh settle            put back what belongs there; fails when there is no database at all, so that the server never
#                                           begins an empty one in its place, because a disk is not there, say
# A swap notes the folder the database went to in $DATA.swapping before its first rename, and takes the note away after
# its last. Only that folder is ever put back: an .old- folder nobody noted may be weeks old. A copy being made is
# $DATA.new, with $DATA.half beside it until it is whole. A .new without it is a whole database: after a swap that was
# cut off, the one before. It is kept, as .old-<time>, for a person to look at.
. "$(dirname "${BASH_SOURCE[0]}")/live.sh"
DATA="$LIST_DATA"; NOTE="$DATA.swapping"

tell() { echo "$1" >&2; notify "7day Pantry: database folders" "$1" >/dev/null 2>&1 || true; }

settle() {
  # A link would be swapped, and the folder it leads to kept with all its history.
  [ ! -L "$DATA" ] || { echo "$DATA is a link: give the folder itself as LIST_DATA" >&2; return 1; }
  if [ ! -d "$DATA/replicas" ]; then
    local was=""; [ ! -f "$NOTE" ] || was="$(cat -- "$NOTE")"
    [ -n "$was" ] && [ -d "$was/replicas" ] || { tell "There is no database in $DATA, and no swap that was cut off to put back. The server does not start."; return 1; }
    [ ! -e "$DATA" ] || mv -- "$DATA" "$DATA.empty-$(date +%Y%m%d-%H%M%S)" || return 1
    mv -- "$was" "$DATA" || return 1
    tell "A swap of the database was cut off, and the database was put back from $(basename -- "$was")."
  fi
  rm -f -- "$NOTE"
  if [ -e "$DATA.new" ] && [ ! -e "$DATA.half" ]; then
    local kept; kept="$DATA.old-$(date +%Y%m%d-%H%M%S)"; mv -- "$DATA.new" "$kept" || return 1
    tell "A swap of the database was cut off after the exchange. The new database is in use; the one before is in $(basename -- "$kept"), to be looked at and deleted by hand."
  fi
  return 0
}

# swap <in> <out>: the folder <in> becomes the database, and the one there now is <out>. In one step where the system
# can; else the first comes back when the second does not work. Fails with 1 when all is as it was before, with 2 when
# it is not (settle sorts that out).
swap() {
  echo "$2" > "$NOTE.part" && mv -- "$NOTE.part" "$NOTE" || return 1
  if mv --exchange -T -- "$1" "$DATA" 2>/dev/null; then
    mv -- "$1" "$2" || { echo "the one before is in $1" >&2; mv --exchange -T -- "$1" "$DATA" || return 2; rm -f -- "$NOTE"; return 1; }
    rm -f -- "$NOTE"; return 0
  fi
  mv -- "$DATA" "$2" || { rm -f -- "$NOTE"; return 1; }
  if mv -- "$1" "$DATA"; then rm -f -- "$NOTE"; return 0; fi
  mv -- "$2" "$DATA" || return 2; rm -f -- "$NOTE"; return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then [ "${1:-}" = settle ] || { echo "db-folders.sh settle" >&2; exit 2; }; settle; fi
