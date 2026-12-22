# Shared by the backup scripts. Everything they print can be read by anyone (the repo's runs are public), so nothing
# from inside the database is ever printed: only names of tables, sizes and how it went.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
: "${DB_IMAGE:=public.ecr.aws/supabase/postgres:17.6.1.063}"      # the same Postgres as Supabase runs
CHECK_DB=${CHECK_DB:-square-ump-restore}                            # the temporary database a backup is opened in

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

# A blank Supabase-style database in Docker, removed with drop_db.
start_db() { # name [port]
  get_image
  docker rm -f "$1" >/dev/null 2>&1 || true
  docker run -d --quiet --name "$1" --network "${DB_NETWORK:-bridge}" ${2:+-p "127.0.0.1:$2:5432"} -e POSTGRES_PASSWORD=postgres "$DB_IMAGE" >/dev/null
  local i ok=0
  for i in $(seq 1 90); do      # it restarts once while it sets itself up: wait until it answers three times running
    if docker exec -e PGPASSWORD=postgres "$1" psql -h 127.0.0.1 -U supabase_admin -d postgres -qAtc 'select 1' >/dev/null 2>&1; then ok=$((ok + 1)); else ok=0; fi
    [ "$ok" -ge 3 ] && return 0
    sleep 1
  done
  stop "the temporary database did not start"
}
drop_db() { docker rm -f "$1" >/dev/null 2>&1 || true; }
in_db() { local name=$1 role=$2; shift 2; docker exec -i -e PGPASSWORD=postgres "$name" psql -h 127.0.0.1 -U "$role" -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
