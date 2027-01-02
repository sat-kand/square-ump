#!/usr/bin/env bash
# The database security tests: every migration on a blank, throwaway Postgres, then who can reach what, then what each
# person can and cannot do, then the permission matrix rule by rule. Run by .github/workflows/database-security.yml, and by hand before pushing a migration.
#
#   supabase/tests/run-rls.sh                 in a temporary Docker container (nothing else to install)
#   PGHOST=/tmp/pg PGPORT=5544 PGUSER=postgres supabase/tests/run-rls.sh      on a Postgres of this computer
#   supabase/tests/run-rls.sh --access        prints the list of rights, for access.txt after a change that was meant
#   supabase/tests/run-rls.sh --state         prints what the migrations leave, and which set what, for state.txt after a new migration
#
# It only ever talks to this computer. It makes databases of its own and removes them.
set -euo pipefail
cd "$(dirname "$0")/.."
AT_LEAST=785                                  # checks in rls.sql. It goes up with new ones; fewer than this fails.
PERMISSIONS=7060                              # the same for permissions.sql
TRACKING=58                                   # and for tracking.sh
LIFECYCLE=325                                 # and for lifecycle.sh
IMAGE=postgres:17-alpine                      # the same main version as Supabase runs

# The SQL that keeps the record of migrations, made here: there is no Node inside the container.
if [ -z "${GENERATED:-}" ]; then GENERATED=$(mktemp -d); chmod 755 "$GENERATED"; case "${1:-}" in --*) ;; *) node tracking/db.mjs samples "$GENERATED" ;; esac; fi
if [ -z "${PGHOST:-}" ]; then
  docker image inspect $IMAGE >/dev/null 2>&1 || docker pull -q $IMAGE >/dev/null 2>&1 \
    || { docker pull -q public.ecr.aws/docker/library/$IMAGE >/dev/null && docker tag public.ecr.aws/docker/library/$IMAGE $IMAGE; } \
    || { echo "NOT RUN: Docker is needed, or a Postgres on this computer (see the top of this file)." >&2; exit 1; }
  exec docker run --rm --network none --user postgres -v "$PWD:/supabase:ro" -v "$GENERATED:/generated:ro" -e GENERATED=/generated -e PGHOST=/tmp -e PGUSER=postgres $IMAGE bash -c '
    initdb -D /tmp/db -A trust -E UTF8 --locale=C >/dev/null
    pg_ctl -D /tmp/db -w -o "-k /tmp -c listen_addresses= -c fsync=off" -l /tmp/log start >/dev/null || { cat /tmp/log; exit 1; }
    exec bash /supabase/tests/run-rls.sh "$@"' _ "$@"
fi
case "$PGHOST" in /*|localhost|127.0.0.1) ;; *) echo "NOT RUN: $PGHOST is not this computer. These tests never touch a real database." >&2; exit 1 ;; esac
unset PGSERVICE PGHOSTADDR PGDATABASE PGOPTIONS

t=$(mktemp -d); BASE=rls_test_$$; began=$SECONDS; failed=0
sql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
trap 'for d in ${BASE}_real ${BASE}_open $BASE; do psql -Xqc "drop database if exists $d" postgres 2>/dev/null; done; rm -rf "$t"; [ "$GENERATED" = /generated ] || rm -rf "$GENERATED"' EXIT

# ----- every migration, in order, on a blank database -----
n=0; total=$(ls migrations/*.sql | wc -l | tr -d ' '); why=""
sql -qc "create database $BASE" postgres
sql -qd "$BASE" -f tests/stub.sql >/dev/null; mkdir "$t/state"
for f in migrations/*.sql; do
  sed -E "s/^create extension.*(pg_cron|pg_net|supabase_vault).*//" "$f" | sql -qd "$BASE" -f - >/dev/null 2>"$t/err" || { why="$f: $(grep -m1 ERROR "$t/err" || tail -1 "$t/err")"; break; }
  sql -qAtd "$BASE" -c "set search_path = ''" -f tests/state.sql -f tests/access-list.sql > "$t/state/$(basename "$f" | cut -c1-4)"      # what it left, for state.txt
  n=$((n + 1))
done
if [ "${1:-}" = --state ]; then [ -z "$why" ] || { echo "$why" >&2; exit 1; }; awk -f tests/state.awk "$t"/state/*; exit 0; fi
if [ "${1:-}" = --access ]; then
  [ -z "$why" ] || { echo "$why" >&2; exit 1; }
  sql -qAtd "$BASE" -f tests/access-list.sql; exit 0
fi

rows=(); notes=(); all=0; bad=0; left=0
row() { rows+=("| $1 | $2 | $3 | $4 |"); all=$((all + $2)); bad=$((bad + $3)); [ "$4" = 0 ] || left=1; }
if [ -n "$why" ]; then
  row "Migrations applied (of $total)" "$n" 1 "$((total - n - 1))"; notes+=("$why")
  row "Everything else" 0 0 "all of it, as the database could not be built"
else
  row "Migrations applied (of $total)" "$n" 0 0
  # On copies, before anything is added for the tests below.
  tests/tracking.sh "$BASE" "$GENERATED" > "$t/tracking" 2>&1 && tracked=0 || tracked=1; ran=$(grep -c '^ok ' "$t/tracking" || true)
  # Twice: with only the rights the migrations give (as on Supabase), and with every table opened to signed-in people, so
  # row-level security has to hold on its own and a missing right cannot hide a missing rule.
  sql -qd "$BASE" -f tests/helpers.sql
  sql -qc "create database ${BASE}_real template $BASE" -c "create database ${BASE}_open template $BASE" postgres
  sql -qd "${BASE}_open" -c "grant select,insert,update,delete on all tables in schema public to authenticated; grant usage on all sequences in schema public to authenticated"

  # check <name> <database> <file> <fewest checks>: passes only if the file ran to its end.
  check() {
    local out="$t/out" ran ok=0
    { cat "$3"; echo; echo '\echo THE END'; } | sql -qd "$2" -f - >"$out" 2>&1 || ok=1
    ran=$(grep -c 'NOTICE:  PASS (' "$out" || true); grep -o 'PASS ([a-z_]*)' "$out" >> "$t/roles" || true
    if [ $ok = 0 ] && [ "$(tail -1 "$out")" = "THE END" ] && [ "$ran" -ge "$4" ]; then row "$1" "$ran" 0 0; return 0; fi
    if [ $ok = 0 ]; then notes+=("$1: only $ran checks ran, $4 were expected. Tests are not removed to make a run pass."); row "$1" "$ran" 1 0; return 0; fi
    notes+=("$1: $(grep -m1 -E 'ERROR|FATAL|psql:' <(grep -v NOTICE "$out") || tail -1 "$out")")
    row "$1" "$ran" 1 "$([ "$4" -gt "$ran" ] && echo "$(($4 - ran - 1))" || echo "the rest")"
  }
  sql -qAtd "${BASE}_real" -f tests/access-list.sql | grep -vE '^function (as_user|expect|denied|rows_visible|rows_changed|drop_associations)\(' > "$t/access"
  check "Row-level security, roles, functions and policies" "${BASE}_real" tests/access.sql 1
  sort tests/access.txt > "$t/agreed"; sort "$t/access" > "$t/now"
  { comm -23 "$t/agreed" "$t/now" | sed 's/^/agreed: /'; comm -13 "$t/agreed" "$t/now" | sed 's/^/now:    /'; } > "$t/diff"
  row "Rights are the ones agreed (access.txt)" "$(comm -12 "$t/agreed" "$t/now" | wc -l | tr -d ' ')" "$(wc -l < "$t/diff" | tr -d ' ')" 0
  if [ -s "$t/diff" ]; then
    notes+=("Rights changed. If that was meant: supabase/tests/run-rls.sh --access > supabase/tests/access.txt, and say why in the commit.")
    while read -r l; do notes+=("$l"); done < <(head -20 "$t/diff")
  fi
  # What the migrations leave, and which one set what: real databases are compared with this list (tracking/db.mjs).
  awk -f tests/state.awk "$t"/state/* > "$t/state.now" || true
  row "What the migrations leave (state.txt)" "$(comm -12 <(sort tests/state.txt) <(sort "$t/state.now") | wc -l | tr -d ' ')" "$(comm -3 <(sort tests/state.txt) <(sort "$t/state.now") | wc -l | tr -d ' ')" 0
  if ! cmp -s <(sort tests/state.txt) <(sort "$t/state.now"); then
    notes+=("The migrations leave something else than state.txt says. After a new migration: supabase/tests/run-rls.sh --state > supabase/tests/state.txt")
    while read -r l; do notes+=("$l"); done < <(comm -3 <(sort tests/state.txt) <(sort "$t/state.now") | sed 's/^\t/now: /; t; s/^/state.txt: /' | head -20)
  fi
  if [ $tracked = 0 ] && [ "$ran" -ge $TRACKING ]; then row "The record of migrations: first record, runs, and every way one goes wrong" "$ran" 0 0
  else row "The record of migrations: first record, runs, and every way one goes wrong" "$ran" 1 "$([ $TRACKING -gt "$ran" ] && echo $((TRACKING - ran - 1)) || echo 0)"; while read -r l; do notes+=("$l"); done < <(tail -4 "$t/tracking"); fi
  tests/mail-together.sh "$BASE" > "$t/together" 2>&1; ran=$(grep -c '^ok ' "$t/together" || true)
  if [ "$ran" = 3 ] && ! grep -q '^not ok' "$t/together"; then row "Pull-out emails when two things happen at once" 3 0 0
  else row "Pull-out emails when two things happen at once" "$ran" 1 0; while read -r l; do notes+=("$l"); done < <(grep -v '^ok ' "$t/together" | head -8); fi
  tests/lifecycle.sh "$BASE" > "$t/life" 2>&1; ran=$(grep -c '^ok ' "$t/life" || true); wrong=$(grep -c '^not ok' "$t/life" || true)
  if [ "$ran" -ge $LIFECYCLE ] && [ "$wrong" = 0 ] && [ "$(tail -1 "$t/life")" = "THE END" ]; then row "Deleting, closing, paying, and a restore after them" "$ran" 0 0
  else row "Deleting, closing, paying, and a restore after them" "$ran" "$((wrong > 0 ? wrong : 1))" "$([ $LIFECYCLE -gt "$ran" ] && echo $((LIFECYCLE - ran - 1)) || echo 0)"; while read -r l; do notes+=("$l"); done < <(grep -v '^ok ' "$t/life" | head -8); fi
  for d in real open; do
    [ $d = real ] && as="with the app's own rights" || as="row-level security alone"
    before=$bad; check "Members, admins, ownership, locks and limits, $as" "${BASE}_$d" tests/rls.sql $AT_LEAST; again=$((bad - before))
    # Uses the rows the tests above leave behind.
    if [ $again = 0 ]; then check "Every table against outsiders and other associations, $as" "${BASE}_$d" tests/isolation.sql 1
    else row "Every table against outsiders and other associations, $as" 0 0 "all of it, needs the row above"; fi
    check "The permission matrix, each rule as every kind of person, $as" "${BASE}_$d" tests/permissions.sql $PERMISSIONS
  done
fi
[ $bad = 0 ] && [ $left = 0 ] || failed=1

echo "## Database security: $([ $failed = 0 ] && echo passed || echo FAILED)"
echo; echo "| Checks | Passed | Failed | Not run |"; echo "|---|---|---|---|"
printf '%s\n' "${rows[@]}"
echo "| **Total** | **$all** | **$bad** | **$([ $left = 0 ] && echo 0 || echo "see above")** |"
[ ${#notes[@]} = 0 ] || { echo; echo '```'; printf '%s\n' "${notes[@]}" | cut -c1-600; echo '```'; }
if [ -s "$t/roles" ]; then r() { grep -c "($1)" "$t/roles" || true; }
  echo; echo "Checks made as a signed-in person: $(r authenticated), signed out: $(r anon), as the server (looking at the result): $(r postgres)."; fi
echo; echo "$(sql -qAtc "select 'Postgres ' || current_setting('server_version')" postgres), $((SECONDS - began)) seconds. A throwaway database; nothing real was read or changed."
exit $failed
