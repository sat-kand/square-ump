#!/usr/bin/env bash
# Puts an unlocked backup (a folder with public.dump and auth.dump) into a database.
#   restore.sh <folder>                     into the temporary database in Docker (lib.sh, start_db)
#   TARGET_URL=… restore.sh <folder>        into a NEW, EMPTY Supabase project (README, "Backups"). Refused if it holds tables.
source "$(dirname "$0")/lib.sh"
from=$(cd "$1" && pwd); log=$(mktemp); trap 'rm -f "$log"' EXIT
if [ -n "${TARGET_URL:-}" ]; then
  run() { docker run --rm -i --quiet --network "${DB_NETWORK:-bridge}" -e TARGET_URL -v "$from:/b:ro" --entrypoint bash "$DB_IMAGE" -c "$1"; }
  sql='psql "$TARGET_URL" -XqAt -v ON_ERROR_STOP=1'; put='pg_restore -d "$TARGET_URL"'; admin_sql=$sql; admin_put="$put --data-only"
else
  docker exec "$CHECK_DB" rm -rf /tmp/b; docker cp -q "$from" "$CHECK_DB:/tmp/b"; docker exec -u root "$CHECK_DB" sh -c 'chmod -R a+rX /tmp/b && ln -sfn /tmp/b /b'
  run() { docker exec -i -e PGPASSWORD=postgres "$CHECK_DB" bash -c "$1"; }
  as='-h 127.0.0.1 -d postgres -U'
  sql="psql $as postgres -XqAt -v ON_ERROR_STOP=1"; put="pg_restore $as postgres"; admin_sql="psql $as supabase_admin -XqAt -v ON_ERROR_STOP=1"; admin_put="pg_restore $as supabase_admin"
fi
step() { local what=$1; shift; "$@" >"$log" 2>&1 || { safe_errors "$log"; stop "$what"; }; }

[ "$(run "$sql -c \"select count(*) from pg_tables where schemaname = 'public'\"")" = 0 ] || stop "this database already holds tables: restore only into a new, empty one"

# What the app's functions lean on. And a new project gives visitors access to every new table and function: switch that
# off first, so that only the access saved in the backup comes back.
step "getting the database ready" run "$admin_sql -c 'create extension if not exists pg_net' -c 'create extension if not exists pg_cron' -c 'create schema if not exists vault' -c 'create extension if not exists supabase_vault with schema vault' -c 'create extension if not exists pgcrypto with schema extensions'"
step "closing the new project's open access" run "$sql -c 'alter default privileges in schema public revoke all on tables from anon, authenticated, service_role' -c 'alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role' -c 'alter default privileges in schema public revoke all on functions from anon, authenticated, service_role'"

# Sign-in accounts. A real project already has these two tables; the temporary database takes them from the backup.
[ -n "${TARGET_URL:-}" ] || step "making room for sign-in accounts" run "$admin_sql -c 'drop table if exists auth.identities, auth.users cascade'"
# The accounts before the ways of signing in to them, which point at them.
step "sign-in accounts" run "pg_restore -l /b/auth.dump > /tmp/all && { grep ' TABLE auth ' /tmp/all; grep ' TABLE DATA auth users ' /tmp/all; grep ' TABLE DATA auth identities ' /tmp/all; grep -v ' TABLE ' /tmp/all | grep -v '^;'; } > /tmp/auth && $admin_put --no-owner --no-privileges --exit-on-error --single-transaction -L /tmp/auth /b/auth.dump"

# Everything else, all or nothing. Left out: the schema itself (it is there) and Supabase's own default access.
step "the app's data" run "pg_restore -l /b/public.dump | grep -vE ' (SCHEMA|COMMENT|ACL) - (SCHEMA )?public |DEFAULT ACL .* supabase_admin' > /tmp/list && $put --no-owner --exit-on-error --single-transaction -L /tmp/list /b/public.dump"
step "access to the app's data" run "$sql -c 'grant usage on schema public to anon, authenticated, service_role'"
say "Restored"
