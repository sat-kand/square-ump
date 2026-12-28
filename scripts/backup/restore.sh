#!/usr/bin/env bash
# Puts an unlocked backup (a folder with public.dump and auth.dump) into a database.
#   restore.sh <folder>                     into the temporary database in Docker (lib.sh, start_db)
#   TARGET_URL=… restore.sh <folder>        into a NEW, EMPTY Supabase project (README, "Backups"). Refused if it holds tables.
source "$(dirname "$0")/lib.sh"
from=$(cd "$1" && pwd); log=$(mktemp "${TMPDIR:-/tmp}/restore.XXXXXX"); script=$(mktemp "${TMPDIR:-/tmp}/restore.XXXXXX"); trap 'rm -f "$log" "$script"' EXIT
if [ -n "${TARGET_URL:-}" ]; then
  # The password and everyone's details go only to a server that proves it is Supabase's. TARGET_UNVERIFIED=1 is for
  # test.sh, whose database is on this computer.
  tls=()
  if [ "${TARGET_UNVERIFIED:-}" != 1 ]; then
    [[ $TARGET_URL == postgres*://* && ! $TARGET_URL =~ [?\&](ssl|require_auth|host) ]] ||
      stop "give TARGET_URL as postgresql://…, without connection settings after it"
    tls=(-e PGSSLMODE=verify-full -e PGSSLROOTCERT=/ca.crt -e PGREQUIREAUTH=scram-sha-256 -v "$here/supabase-ca.crt:/ca.crt:ro")
  fi
  run() { docker run --rm -i --quiet --network "${DB_NETWORK:-bridge}" -e TARGET_URL ${tls[@]+"${tls[@]}"} -v "$from:/b:ro" --entrypoint bash "$DB_IMAGE" -c "$1"; }
  sql='psql "$TARGET_URL" -XqAt -v ON_ERROR_STOP=1'; admin_sql=$sql; auth_part=--data-only
else
  docker exec "$CHECK_DB" rm -rf /tmp/b; docker cp -q "$from" "$CHECK_DB:/tmp/b"; docker exec -u root "$CHECK_DB" sh -c 'chmod -R a+rX /tmp/b && ln -sfn /tmp/b /b'
  run() { PGPASSWORD=$DB_PASSWORD docker exec -i -e PGPASSWORD "$CHECK_DB" bash -c "$1"; }
  as='-h 127.0.0.1 -d postgres -U'
  sql="psql $as postgres -XqAt -v ON_ERROR_STOP=1"; admin_sql="psql $as supabase_admin -XqAt -v ON_ERROR_STOP=1"; auth_part=
fi
step() { local what=$1; shift; "$@" >"$log" 2>&1 || { safe_errors "$log"; stop "$what"; }; }
# <who puts it in> <dump> <command that picks and orders what goes in> [pg_restore options]: all of it or none of it.
load() {
  run "pg_restore -l $2 > /tmp/all && { $3; } > /tmp/list && pg_restore --no-owner ${4:-} -L /tmp/list -f - $2" > "$script" || return 1
  sed -E -f "$here/clean.sed" "$script" | run "$1 --single-transaction -o /dev/null -f -"
}

[ "$(run "$sql -c \"select count(*) from pg_tables where schemaname = 'public'\"")" = 0 ] || stop "this database already holds tables: restore only into a new, empty one"

# What the app's functions lean on. And a new project gives visitors access to every new table and function: switch that
# off first, so that only the access saved in the backup comes back.
step "getting the database ready" run "$admin_sql -c 'create extension if not exists pg_net' -c 'create extension if not exists pg_cron' -c 'create schema if not exists vault' -c 'create extension if not exists supabase_vault with schema vault' -c 'create extension if not exists pgcrypto with schema extensions'"
step "closing the new project's open access" run "$sql -c 'alter default privileges in schema public revoke all on tables from anon, authenticated, service_role' -c 'alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role' -c 'alter default privileges in schema public revoke all on functions from anon, authenticated, service_role'"

# Sign-in accounts. A real project already has these two tables; the temporary database takes them from the backup.
[ -n "${TARGET_URL:-}" ] || step "making room for sign-in accounts" run "$admin_sql -c 'drop table if exists auth.identities, auth.users cascade'"
# The accounts before the ways of signing in to them, which point at them.
step "sign-in accounts" load "$admin_sql" /b/auth.dump "grep ' TABLE auth ' /tmp/all; grep ' TABLE DATA auth users ' /tmp/all; grep ' TABLE DATA auth identities ' /tmp/all; grep -v ' TABLE ' /tmp/all | grep -v '^;'" "--no-privileges $auth_part"

# Everything else, all or nothing. Left out: the schema itself (it is there) and Supabase's own default access.
step "the app's data" load "$sql" /b/public.dump "grep -vE ' (SCHEMA|COMMENT|ACL) - (SCHEMA )?public |DEFAULT ACL .* supabase_admin' /tmp/all"
step "access to the app's data" run "$sql -c 'grant usage on schema public to anon, authenticated, service_role'"
say "Restored"
