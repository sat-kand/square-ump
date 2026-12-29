#!/usr/bin/env bash
# Tries the record of migrations (supabase/tracking) on throwaway copies of the database the migrations built: the first record,
# a run that works, and every way one can go wrong. Called by run-rls.sh with the built database and the SQL db.mjs made for it.
#   tracking.sh <database> <folder with the SQL>
set -uo pipefail
base=$1 dir=$2; d=${base}_t; n=0
q() { psql -XqAt -d "$d" -v ON_ERROR_STOP=1 "$@" 2>&1; }
run() { q -c "$(cat "$dir/$1.sql")"; }                          # in one go, as the Supabase SQL editor sends it
fail() { echo "FAILED: $1"; [ -z "${2:-}" ] || echo "$2" | head -5; exit 1; }
ok() { n=$((n + 1)); echo "ok $1"; }
is() { local got; got=$(q -c "$2"); [ "$got" = "$3" ] || fail "$1 (wanted '$3')" "$got"; ok "$1"; }
stops() { local out; if out=$(run "$2"); then fail "$1: it was not stopped" "$out"; fi; grep -q "$3" <<< "$out" || fail "$1: stopped for another reason" "$out"; ok "$1"; }
works() { local out; out=$(run "$2") || fail "$1" "$out"; ok "$1"; }
fresh() { psql -Xqc "drop database if exists $d" -c "create database $d template $base" postgres 2>&1 || fail "no copy of the database"; [ "${1:-}" = empty ] || q -c "$STAGING" >/dev/null; [ "${1:-}" != ready ] || run baseline >/dev/null || fail "first record"; }
trap 'psql -Xqc "drop database if exists $d" postgres 2>/dev/null' EXIT
# What only staging has: the SQL asks for it.
STAGING="set session_replication_role = replica; insert into associations (id, name, config) values ('testassoc', 'T', '{}'); insert into people (email) values ('a@thirdumpire.test')"
OPEN="select count(*) from release_log.entries s where event = 'started' and not exists (select 1 from release_log.entries n where n.version = s.version and n.id > s.id)"
HISTORY="select count(*) || ' ' || max(version) from supabase_migrations.schema_migrations"
all=$(ls "$(dirname "$0")"/../migrations/*.sql | wc -l | tr -d ' '); last=$(printf %04d "$all"); next=$(printf %04d $((all + 1)))
flag="select count(*) from feature_flags where key in ('try', 'hidden')"

fresh empty
stops "the first record is refused on another database" baseline 'this is not staging'
is "...and leaves nothing behind" "select to_regnamespace('release_log') is null and to_regnamespace('supabase_migrations') is null" t
out=$(run verify); grep -q '"environment" : "not staging"' <<< "$out" || fail "another database is recognised" "$out"; ok "reading says when it is another database"

fresh
q -c "create function by_hand() returns int language sql as 'select 1'" >/dev/null
stops "no first record when something was added by hand" baseline 'not what the migrations say'
q -c "drop function by_hand()" -c "drop policy assoc_read on associations" >/dev/null
stops "...or something a migration made is missing" baseline 'kind "rule"'
is "...and nothing is recorded" "select to_regclass('release_log.entries') is null" t

fresh
stops "a known difference has to be there as written down" baseline-known 'data 0016'
q -c "set session_replication_role = replica; insert into associations (id, name, config) values ('old', 'O', '{\"gradeUmpires\":{}}')" >/dev/null
stops "a migration whose effect is not there is not passed over" baseline 'kind "data"'
works "...once it is written down, the rest is recorded" baseline-known
is "...and it is recorded as not there" "select string_agg(version || ' ' || note, ',') from release_log.entries where evidence = 'its effect is not there' and note like '%Old settings are still there.'  and version = '0016'" "$(q -c "select '0016 ' || note from release_log.entries where version = '0016'")"
is "...that one only" "select count(*) from release_log.entries where evidence = 'its effect is not there'" 1

fresh ready
is "the first record names every migration" "$HISTORY" "$all $last"
is "...none of them as run here, and none with a date it ran" "select count(*) from release_log.entries where event <> 'baseline' or evidence = 'ran here' or note not like '%When it ran is not known%'" 0
is "...and says which were replaced since" "select evidence from release_log.entries where version = '0010'" 'replaced, and what replaced it matches'
stops "a second first record is refused" baseline 'there is a record already'
for who in anon authenticated service_role; do
  is "$who cannot reach the record" "select has_schema_privilege('$who', 'release_log', 'usage') or has_schema_privilege('$who', 'supabase_migrations', 'usage') or has_table_privilege('$who', 'release_log.entries', 'select, insert, update, delete') or has_table_privilege('$who', 'supabase_migrations.schema_migrations', 'select, insert, update, delete')" f
done
if q -c "delete from release_log.entries" >/dev/null || q -c "update release_log.entries set event = 'applied'" >/dev/null; then fail "a line of the log was changed"; fi; ok "the log is only added to"
out=$(run verify); grep -q '"differs" : {}' <<< "$out" && grep -q "$last/baseline/" <<< "$out" || fail "what is read" "$out"; ok "the record does not count as a difference, and is read back"

works "a new migration runs" good
is "...is in the history" "$HISTORY" "$((all + 1)) $next"
is "...and in the log: started, then applied" "select string_agg(event, ' ' order by id) from release_log.entries where version = '$next'" 'started applied'
out=$(run verify-next); grep -q '"differs" : {}' <<< "$out" || fail "the state after it" "$out"; ok "...and the state is the one expected"
stops "the same one again is refused" good "already recorded as run: $next"
is "...without a line in the log" "select count(*) from release_log.entries where version = '$next'" 2

fresh ready
stops "one that breaks half way is stopped" breaks 'division by zero'
is "...what it had done is undone" "$flag" 0
is "...it is not in the history" "$HISTORY" "$all $last"
is "...and the log shows it was started and not finished" "$OPEN" 1
stops "nothing runs after that until someone has looked" good 'an earlier run was not finished'
works "...then it runs, with the failure written down" good-after-failure
is "...in this order" "select string_agg(event, ' ' order by id) from release_log.entries where version = '$next'" 'started failed started applied'
stops "a failure that did not happen cannot be written down" good-after-failure "already recorded"

fresh ready
stops "one that does more than state.txt says is undone" more-than-said 'not what the migrations say'
is "...all of it" "$flag" 0

fresh ready
run only-started >/dev/null
is "a run that was cut off shows as open" "$OPEN" 1
stops "...and stops the next" good 'not finished'

fresh ready
stops "one is missing before it" skips-one 'its history is not the expected one'
stops "a file that is not the one recorded" changed-file 'the file is not the one that was recorded: 0005'
q -c "insert into supabase_migrations.schema_migrations (version) values ('9999')" >/dev/null
stops "a migration in the history that the code does not know" good 'Look at: 9999'
q -c "delete from supabase_migrations.schema_migrations where version in ('9999', '0007')" >/dev/null
stops "one gone from the history" good 'Look at: 0007'
is "nothing ran in any of these" "$flag" 0

fresh ready
q -c "alter table release_log.environment disable row level security; update release_log.environment set name = 'production'" >/dev/null
stops "a database whose record says it is another" good 'does not say staging'
q -c "set session_replication_role = replica; delete from associations where id = 'testassoc'" >/dev/null
stops "a database that is not staging" good 'this is not staging'

# Production's own SQL, on a copy that has what production has: associations, and none of staging's.
PRODUCTION="set session_replication_role = replica; insert into associations (id, name, config) values ('real', 'R', '{}')"
fresh; stops "production's first record is refused on staging" baseline-production 'this is not production'
stops "...and so is a migration meant for production" good-production 'this is not production'
fresh empty; stops "...and an empty database is not production" baseline-production 'this is not production'
q -c "$PRODUCTION" >/dev/null
out=$(run verify-production); grep -q '"environment" : "production"' <<< "$out" && grep -q '"differs" : {}' <<< "$out" || fail "production is read" "$out"; ok "production is read, and compared with the code"
is "...without leaving anything" "select to_regnamespace('release_log') is null and to_regnamespace('supabase_migrations') is null" t
if q -c "$(sed 's/^with now/with written as (select 1), now/; s/^commit;/create table public.x (); commit;/' "$dir/verify-production.sql")" >/dev/null; then fail "reading production could write"; fi; ok "...in a transaction that cannot write"
stops "staging's SQL is refused there" baseline 'this is not staging'
q -c "alter table associations add column by_hand int" >/dev/null
stops "no first record of production while one thing differs" baseline-production 'not what the migrations say'
q -c "alter table associations drop column by_hand" >/dev/null
works "production's first record is made" baseline-production
is "...with the words it was approved with" "select count(*) from release_log.entries where note like '%Approved: made up for the tests%'" "$all"
works "a migration runs there, checked and recorded" good-production
is "...with its approval" "select note from release_log.entries where version = '$next' and event = 'started'" 'Approved: made up for the tests, never a real yes'
stops "...and never twice" good-production 'already recorded as run'
echo "PASSED $n"
