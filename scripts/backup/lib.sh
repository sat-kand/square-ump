# Shared by the backup scripts. Everything they print can be read by anyone (the repo's runs are public), so nothing
# from inside the database is ever printed: only names of tables, sizes and how it went.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
: "${DB_IMAGE:=public.ecr.aws/supabase/postgres:17.6.1.063}"      # the same Postgres as Supabase runs
CHECK_DB=${CHECK_DB:-square-ump-restore}                            # the temporary database a backup is opened in
# Its password: new for every run (these scripts are public). Passed by name, so it does not show in the process list.
: "${DB_PASSWORD:=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')}"
export DB_PASSWORD

say() { echo "$(date -u +%H:%M:%S) $*"; }
stop() { echo "STOPPED: $*" >&2; exit 1; }

# psql's and pg_restore's messages can quote people's details: keep the message, drop anything quoted and every DETAIL line.
safe_errors() { { grep -E '(ERROR|FATAL|error|fatal):' "$1" || true; } | sed -E "s/\"[^\"]*\"/\"…\"/g; s/\([^)]*@[^)]*\)/(…)/g" | cut -c1-200 | head -8 >&2; }

# The image comes from Amazon's registry, which sometimes turns GitHub's machines away for the day: then from Docker Hub.
get_image() {
  docker image inspect "$DB_IMAGE" >/dev/null 2>&1 && return 0
  docker pull --quiet "$DB_IMAGE" >/dev/null 2>&1 && return 0
  local other="docker.io/${DB_IMAGE#public.ecr.aws/}"
  { docker pull --quiet "$other" >/dev/null 2>&1 && docker tag "$other" "$DB_IMAGE"; } || stop "the temporary database could not be downloaded"
}

# A blank Supabase-style database in Docker, removed with drop_db. With more options (a label), whatever else already has
# the name is left alone, and starting fails instead.
start_db() { # name [port] [more options for docker run]
  local name=$1 port=${2:-}; shift; [ $# = 0 ] || shift
  get_image
  [ $# -gt 0 ] || drop_db "$name"
  POSTGRES_PASSWORD=$DB_PASSWORD docker run -d --quiet --name "$name" --network "${DB_NETWORK:-bridge}" ${port:+-p "127.0.0.1:$port:5432"} ${@+"$@"} -e POSTGRES_PASSWORD "$DB_IMAGE" >/dev/null
  local i ok=0
  for i in $(seq 1 90); do      # it restarts once while it sets itself up: wait until it answers three times running
    if PGPASSWORD=$DB_PASSWORD docker exec -e PGPASSWORD "$name" psql -h 127.0.0.1 -U supabase_admin -d postgres -qAtc 'select 1' >/dev/null 2>&1; then ok=$((ok + 1)); else ok=0; fi
    [ "$ok" -ge 3 ] && return 0
    sleep 1
  done
  stop "the temporary database did not start"
}
drop_db() { docker rm -f -v "$1" >/dev/null 2>&1 || true; }      # -v: its data too, which is in a volume of its own
in_db() { local name=$1 role=$2; shift 2; PGPASSWORD=$DB_PASSWORD docker exec -i -e PGPASSWORD "$name" psql -h 127.0.0.1 -U "$role" -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
