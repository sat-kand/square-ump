#!/usr/bin/env bash
# Opens a backup on your own computer. Needs age and Docker Desktop. The live database is not touched.
#   scripts/backup/open.sh <file.tar.age> <your key file>
# Then use the psql address it prints (its password is new each time).     When finished: scripts/backup/open.sh --close
source "$(dirname "$0")/lib.sh"
folder=${OPENED:-$here/../../opened-backup}
if [ "${1:-}" = --close ]; then drop_db "$CHECK_DB"; rm -rf "$folder"; say "Closed: the temporary database and the unlocked files are gone"; exit; fi
[ $# = 2 ] || stop "use: open.sh <file.tar.age> <your key file>"
[ ! -e "$folder" ] || stop "a backup is already open: run open.sh --close first"
umask 077; mkdir -p "$folder"
age -d -i "$2" "$1" | tar -C "$folder" -xf - || { rm -rf "$folder"; stop "could not unlock the file (is it the right key?)"; }
start_db "$CHECK_DB" 54399
bash "$here/restore.sh" "$folder"
say "Open at postgresql://postgres:$DB_PASSWORD@127.0.0.1:54399/postgres (logos: $folder/logos)"
