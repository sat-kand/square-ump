#!/usr/bin/env bash
# Opens a backup on your own computer. Needs age and Docker Desktop. The live database is not touched.
#   scripts/backup/open.sh <file.tar.age> <your key file>
# Then use the psql address it prints (its password is new each time).     When finished: scripts/backup/open.sh --close
#
# An opened backup is everyone's details. It goes into a new folder that only you can read (~/.square-ump-restore, or
# OPENED=…), never into this project or a Git folder. Cleaning up removes only what an opening made: the folder that
# holds its mark, and the containers that carry its session's label.
source "$(dirname "$0")/lib.sh"
umask 077
mark=.square-ump-restore
label=square-ump.restore
usage="use: open.sh <file.tar.age> <your key file>, or open.sh --close"
project=$(cd "$here/../.." && pwd -P)

# The folder's real path: the folders above it are followed through any links; the folder itself may not be one.
folder=${OPENED:-${HOME:?}/.square-ump-restore}
while [[ $folder == */ && $folder != / ]]; do folder=${folder%/}; done
case ${folder##*/} in ''|.|..) stop "not a safe folder for a backup: $folder";; esac
parent=$(dirname "$folder"); [ -d "$parent" ] || stop "the folder $parent does not exist"
folder=$(cd "$parent" && pwd -P)/${folder##*/}
[ ! -L "$folder" ] || stop "$folder is a link: nothing done"

# The session that made the folder: only a folder of yours that holds its mark.
session_of() {
  local id=
  [ -d "$folder" ] && [ ! -L "$folder" ] && [ -O "$folder" ] && [ -f "$folder/$mark" ] && [ ! -L "$folder/$mark" ] || return 1
  read -r id < "$folder/$mark" || true
  [[ $id =~ ^[0-9a-f]{32}$ ]] && echo "$id"
}
# The containers that carry every one of these labels, and the volumes that held their data (-v). Nothing else.
remove_containers() { # label=value [label=value]
  local ids one filters=()
  for one in "$@"; do filters+=(--filter "label=$one"); done
  ids=$(docker ps -aq "${filters[@]}") || return 1
  [ -z "$ids" ] || docker rm -f -v $ids >/dev/null
}
remove_files() { find "$folder" -mindepth 1 -maxdepth 1 ! -name "$mark" -exec rm -rf {} +; }      # the mark stays, for --close

if [ "${1:-}" = --close ]; then
  [ $# = 1 ] || stop "$usage"
  id=
  if [ -e "$folder" ]; then id=$(session_of) || stop "$folder was not made by open.sh, or is not yours: nothing removed"; fi
  if ! docker info >/dev/null 2>&1; then
    [ -z "$id" ] || remove_files
    stop "Docker is not running, so a temporary database may remain (any unlocked files are removed): start Docker and run open.sh --close again"
  fi
  # Only the session the folder's mark names: a container of another one is left alone, even if it names this folder.
  [ -z "$id" ] || remove_containers "$label=$id" "$label.folder=$folder" || { remove_files; stop "the temporary database could not be removed: run open.sh --close again"; }
  if [ -n "$id" ]; then rm -rf "$folder"; say "Closed: the temporary database and the unlocked files are gone"
  else say "Nothing is open at $folder"; fi
  # What the earlier version of this script may have left. It carries no mark, so it is only pointed out.
  [ ! -e "$project/opened-backup" ] || say "LEFT ALONE: $project/opened-backup. If it is a backup you opened earlier, delete it yourself."
  ! docker container inspect "$CHECK_DB" >/dev/null 2>&1 || say "LEFT ALONE: a container named $CHECK_DB. If it is an earlier opening of yours: docker rm -f -v $CHECK_DB"
  exit
fi

[ $# = 2 ] || stop "$usage"
[ -f "$1" ] || stop "no such backup file: $1"
[ -f "$2" ] || stop "no such key file: $2"
case $folder/ in "$project"/*) stop "a backup is never opened inside this project";; esac
above=${folder%/*}
while [ -n "$above" ]; do [ ! -e "$above/.git" ] || stop "$above is a Git folder: a backup is never opened inside one (choose another with OPENED=…)"; above=${above%/*}; done
if [ -e "$folder" ]; then
  session_of >/dev/null || stop "$folder already exists and was not made by open.sh: nothing done"
  stop "a backup is already open, or an opening was cut off: run open.sh --close first"
fi
command -v age >/dev/null || stop "age is not installed"
docker info >/dev/null 2>&1 || stop "Docker is not running: start Docker Desktop, then try again"
! docker container inspect "$CHECK_DB" >/dev/null 2>&1 || stop "a container named $CHECK_DB is already there (open.sh --close, or if it is an earlier opening of yours: docker rm -f -v $CHECK_DB)"

id=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n'); made=
# Runs however the opening ends, unless it succeeds: a failure, Ctrl-C, a closed window.
cleanup() {
  local code=$?
  trap '' INT TERM HUP; set +e
  if ! remove_containers "$label=$id"; then
    [ "$(session_of)" != "$id" ] || remove_files
    echo "The temporary database may remain: start Docker and run open.sh --close" >&2
  elif [ "$(session_of)" = "$id" ]; then rm -rf "$folder"
  elif [ -n "$made" ]; then rmdir "$folder" 2>/dev/null; fi
  exit "$code"
}
trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 129' HUP
mkdir "$folder" || stop "could not make $folder"
made=1
echo "$id" > "$folder/$mark"
mkdir "$folder/tmp"; export TMPDIR=$folder/tmp      # every temporary copy stays in here, so it goes with the folder

tarball=$folder/tmp/backup.tar
age -d -i "$2" -o "$tarball" "$1" || stop "could not unlock the file (is it the right key?)"
# Anyone with the public key can lock a file, so what is inside is checked before any of it is written out.
names=$(tar -tf "$tarball" 2>/dev/null) && kinds=$(tar -tvf "$tarball" 2>/dev/null) || stop "what is inside is not a complete backup"
! grep -qv '^[-d]' <<<"$kinds" && ! grep -q ' link to ' <<<"$kinds" || stop "the backup holds a link or a special file: not opened"
! grep -qE '(^|/)\.\.(/|$)' <<<"$names" && ! grep -qvE '^(\.|(\./)?((public|auth)\.dump|fingerprint\.txt|logos/([A-Za-z0-9._-]+/?)*)?)$' <<<"$names" || stop "the backup holds a file that does not belong in one: not opened"
tar -C "$folder" -xf "$tarball" || stop "could not unpack the backup"
rm -f "$tarball"
chmod -R go= "$folder"                    # an archive brings its own permissions: owner only, whatever it says
[ -f "$folder/public.dump" ] && [ -f "$folder/auth.dump" ] || stop "what is inside is not a complete backup"

start_db "$CHECK_DB" 54399 --label "$label=$id" --label "$label.folder=$folder"
bash "$here/restore.sh" "$folder"
rm -rf "$folder/tmp"
trap - EXIT INT TERM HUP
say "Open at postgresql://postgres:$DB_PASSWORD@127.0.0.1:54399/postgres (logos: $folder/logos)"
say "When finished: open.sh --close"
