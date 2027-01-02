#!/usr/bin/env bash
# Tries the whole backup on made-up data, with nothing secret: a Supabase-style database with every migration, a pretend
# bucket, a throwaway key. Then loses data and gets it back. Run by .github/workflows/backup-test.yml.
source "$(dirname "$0")/lib.sh"
export DB_NETWORK=backup-test CHECK_DB=backup-check
t=$(mktemp -d); port=5599
docker network create "$DB_NETWORK" >/dev/null 2>&1 || true
cleanup() { drop_db backup-live; drop_db backup-check; drop_db backup-new; drop_db backup-bystander; docker volume rm backup-keep >/dev/null 2>&1 || true; docker network rm "$DB_NETWORK" >/dev/null 2>&1 || true; kill $(jobs -p) 2>/dev/null || true; rm -rf "$t"; }
trap cleanup EXIT
pass() { echo "  ok: $*"; }
or_stop() { stop "NOT TRUE: $*"; }
live() { in_db backup-live "$@"; }

say "A live database with made-up data"
# The parts Supabase's own services add to a project, which the bare database does not have.
new_project() {
  start_db "$1"
  in_db "$1" supabase_admin 2>/dev/null <<'S'
create table if not exists auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, provider text, identity_data jsonb);
create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.buckets add column if not exists public boolean, add column if not exists file_size_limit bigint, add column if not exists allowed_mime_types text[];
create or replace function storage.foldername(name text) returns text[] language sql as $f$ select string_to_array(name, '/') $f$;
create or replace function auth.jwt() returns jsonb language sql stable as $f$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
alter table storage.objects owner to postgres; alter table storage.buckets owner to postgres;
grant usage, create on schema storage to postgres;
grant all on auth.users, auth.identities to postgres;
create extension if not exists pg_cron; grant usage on schema cron to postgres; grant all on all tables in schema cron to postgres;
S
}
new_project backup-live
for f in "$here"/../../supabase/migrations/*.sql; do live postgres < "$f" >/dev/null 2>"$t/err" || { cat "$t/err" >&2; stop "$(basename "$f") failed"; }; done
{ echo "set session_replication_role = replica;"; cat "$here/test-data.sql"; } | live supabase_admin >/dev/null      # without the app's own guards
live supabase_admin -c "alter role backup_reader password 'made-up'" -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000001', 'sam@example.com')" -c "insert into auth.identities (user_id, provider) values ('00000000-0000-0000-0000-000000000001', 'email')" >/dev/null
[ "$(live postgres -c 'select count(*) from appointments')" -gt 0 ] || stop "no made-up appointments"

say "The backup's account can only read"
reader() { docker exec -i -e PGPASSWORD=made-up backup-live psql -h 127.0.0.1 -U backup_reader -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
if [ "$(reader -c 'select count(*) from people')" -gt 0 ]; then pass "reads everyone"; else or_stop "reads everyone"; fi
if reader -c 'delete from people' >/dev/null 2>&1; then stop "it could delete"; else pass "cannot delete"; fi
if reader -c 'set default_transaction_read_only = off' -c 'delete from people' >/dev/null 2>&1; then stop "it could delete after switching read-only off"; else pass "cannot delete, even with read-only switched off"; fi
live postgres -c "select vault.create_secret('made-up-secret', 'try')" >/dev/null 2>&1 || live supabase_admin -c "select vault.create_secret('made-up-secret', 'try')" >/dev/null
if reader -c 'select decrypted_secret from vault.decrypted_secrets' 2>/dev/null | grep -q made-up-secret; then stop "it could read the Vault"; else pass "cannot read the Vault's secrets"; fi

say "Backing up"
mkdir -p "$t/logos/tst"; printf 'made-up picture' > "$t/logos/tst/a1.webp"
( cd "$t/logos" && exec python3 -m http.server 5598 >/dev/null 2>&1 ) &
( exec moto_server -H 127.0.0.1 -p $port >/dev/null 2>&1 ) &
for i in $(seq 1 30); do curl -s "http://127.0.0.1:$port" >/dev/null && break; sleep 1; done
age-keygen -pq -o "$t/key" 2>/dev/null
export SOURCE_DB="host=backup-live user=backup_reader dbname=postgres" SOURCE_PASSWORD=made-up PUBLIC_KEY=$(age-keygen -y "$t/key") PLACE=test BUCKET=backups \
  R2_ENDPOINT="http://127.0.0.1:$port" AWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=x LOGO_SITE=http://127.0.0.1:5598
s3() { AWS_DEFAULT_REGION=us-east-1 aws --endpoint-url "$R2_ENDPOINT" s3 "$@"; }
s3 mb s3://backups >/dev/null
old=$(TZ=Australia/Sydney date -d '31 days ago' +%Y-%m-%d)-0200.tar.age; edge=$(TZ=Australia/Sydney date -d '30 days ago' +%Y-%m-%d)-0200.tar.age
for n in "$old" "$edge" keep-me.txt; do echo x | s3 cp --quiet - "s3://backups/test/$n"; done
bash "$here/backup.sh" | tee "$t/out"
if grep -q '1 logo file(s) with an unexpected name were left out' "$t/out"; then pass "[SR-15] one odd logo file does not stop the backup"; else or_stop "the odd logo file is left out and said"; fi
s3 ls s3://backups/test/ | awk '{print $4}' > "$t/list"
if ! grep -qx "$old" "$t/list"; then pass "a 31-day-old copy is removed"; else or_stop "a 31-day-old copy is removed"; fi
if grep -qx "$edge" "$t/list"; then pass "a 30-day-old copy is kept"; else or_stop "a 30-day-old copy is kept"; fi
if grep -qx keep-me.txt "$t/list"; then pass "other files are left alone"; else or_stop "other files are left alone"; fi
if ! grep -qiE '@example|made-up' "$t/out"; then pass "nothing from inside the database is printed"; else or_stop "nothing from inside the database is printed"; fi
( unset BUCKET R2_ENDPOINT AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; STORE=no bash "$here/backup.sh" ) > "$t/trial" 2>&1 || { cat "$t/trial"; stop "a trial needs no bucket"; }
if grep -q 'not stored: this was a trial' "$t/trial" && s3 ls s3://backups/test/ | awk '{print $4}' | cmp -s - "$t/list"; then pass "a trial checks everything, needs no bucket and stores nothing"; else or_stop "a trial stores nothing"; fi
file=$(grep -vx "$edge" "$t/list" | grep 'age$' | tail -1); s3 cp --quiet "s3://backups/test/$file" "$t/$file"

say "Someone deletes appointments by mistake; the backup is opened and they are put back"
live postgres -c "select * from appointments order by association_id, game_id, date, slot_index" > "$t/before"
live postgres -c "delete from appointments" -c "insert into people (email, first_name, last_name) values ('new@example.com', 'New', 'Person')" >/dev/null
[ "$(live postgres -c 'select count(*) from appointments')" = 0 ] || stop "they were not deleted"
age-keygen -pq -o "$t/wrong" 2>/dev/null
if OPENED="$t/open" bash "$here/open.sh" "$t/$file" "$t/wrong" >/dev/null 2>&1; then stop "another key opened it"; else pass "another key cannot open it"; fi
if [ ! -e "$t/open" ]; then pass "[SR-29] and it leaves no folder behind"; else or_stop "a failed opening leaves no folder"; fi
# Its output holds the temporary database's password: kept out of this public log.
OPENED="$t/open" bash "$here/open.sh" "$t/$file" "$t/key" >"$t/opened" 2>&1 || { sed -E 's#postgres:[0-9a-f]+@#postgres:…@#' "$t/opened"; stop "it could not be opened"; }
if [ "$(stat -c %a "$t/open")" = 700 ] && [ -z "$(find "$t/open" -perm /077)" ]; then pass "[SR-29] the unlocked files are the owner's alone"; else or_stop "the unlocked files are the owner's alone"; fi
if cmp "$t/open/logos/tst/a1.webp" "$t/logos/tst/a1.webp"; then pass "the logo is there"; else or_stop "the logo is there"; fi
if [ "$(in_db backup-check supabase_admin -c "select email from auth.users")" = sam@example.com ]; then pass "the sign-in account is there"; else or_stop "the sign-in account is there"; fi
if [ "$(in_db backup-check supabase_admin -c "select bool_and((select count(*) from association_export(a.id)) > 0) from associations a")" = t ]; then pass "the copy an association gets can be made from an opened backup"; else or_stop "the copy an association gets can be made from an opened backup"; fi
in_db backup-check postgres -c "copy (select * from appointments) to stdout" | live postgres -c "alter table appointments disable trigger user" -c "copy appointments from stdin" -c "alter table appointments enable trigger user"
if live postgres -c "select * from appointments order by association_id, game_id, date, slot_index" | cmp - "$t/before"; then pass "every appointment is back, exactly as it was"; else or_stop "every appointment is back, exactly as it was"; fi
if [ "$(live postgres -c "select count(*) from people where first_name = 'New'")" = 1 ]; then pass "what was added since is still there"; else or_stop "what was added since is still there"; fi

say "A visitor still gets nothing from the restored copy"
if in_db backup-check supabase_admin -c "set role anon" -c "select count(*) from people" >/dev/null 2>&1; then stop "a signed-out visitor could read people"; else pass "refused"; fi
if CHECK_DB=backup-check bash "$here/restore.sh" "$t/open" >/dev/null 2>&1; then stop "it restored over a database in use"; else pass "refuses to restore over a database that holds data"; fi

say "Everything is lost: the backup goes into a new, empty Supabase project"
new_project backup-new
if TARGET_URL="postgresql://postgres:$DB_PASSWORD@backup-new:5432/postgres?sslmode=disable" bash "$here/restore.sh" "$t/open" >/dev/null 2>&1; then stop "it restored without checking the server"; else pass "[SR-12] a connection that skips the certificate check is refused"; fi
export TARGET_URL="postgresql://postgres:$DB_PASSWORD@backup-new:5432/postgres" TARGET_UNVERIFIED=1
bash "$here/restore.sh" "$t/open"
in_db backup-new supabase_admin < "$here/fingerprint.sql" > "$t/new.txt"
if diff "$t/open/fingerprint.txt" "$t/new.txt" | cut -c1-150; then pass "[SR-14] the new project holds and allows exactly the same"; else or_stop "the new project is the same"; fi
# S8-11: an association with its records can never be deleted by hand, in the original or in a restored copy, before or after after-restore.sql
kept() { # name, when
  local n; n=$(in_db "$1" postgres -c "select count(*) from games")
  if in_db "$1" postgres -c "delete from associations" >/dev/null 2>"$t/err"; then or_stop "[SR-41] associations can't be deleted ($2)"; return; fi
  if grep -q 'never deleted' "$t/err" && [ "$n" -gt 0 ] && [ "$(in_db "$1" postgres -c "select count(*) from games")" = "$n" ]; then pass "[SR-41] associations can't be deleted, and their games stay ($2)"; else or_stop "[SR-41] associations can't be deleted ($2)"; fi
}
kept backup-live "the original"; kept backup-new "restored, before after-restore.sql"
in_db backup-new postgres < "$here/../../supabase/after-restore.sql" >/dev/null 2>"$t/err" || { cat "$t/err" >&2; stop "after-restore.sql failed"; }
jobs='feedback-email feedback-email-check pull-out-email renew-automatic-members tidy-old-records tidy-usage trim-audit-log'   # by name: a missing one is not hidden by another
if [ "$(in_db backup-new postgres -c "select string_agg(jobname, ' ' order by jobname collate \"C\") from cron.job")" = "$jobs" ]; then pass "the nightly jobs are back after after-restore.sql"; else or_stop "the nightly jobs are back"; fi
kept backup-new "restored, after after-restore.sql"
in_db backup-new supabase_admin < "$here/fingerprint.sql" > "$t/after.txt"
if cmp -s "$t/new.txt" "$t/after.txt"; then pass "[SR-14] and it changed none of the app's rules"; else or_stop "after-restore.sql changes none of the app's rules"; fi
if bash "$here/restore.sh" "$t/open" >/dev/null 2>&1; then stop "it restored twice"; else pass "refuses to restore a second time"; fi
unset TARGET_URL

say "A damaged copy is caught"
in_db backup-check postgres -c "update people set last_name = last_name || 'x' where email = 'sam@example.com'" >/dev/null
if in_db backup-check supabase_admin < "$here/fingerprint.sql" | cmp -s - "$t/open/fingerprint.txt"; then stop "one changed name went unnoticed"; else pass "one changed name is noticed"; fi
say "Supabase's private column marks are left out, and rows are not touched"
printf '%s\n' 'ALTER TABLE ONLY public.people ALTER COLUMN email SET (pg_attver=744);' 'ALTER TABLE ONLY public.people ALTER COLUMN email SET NOT NULL;' 'COPY public.feedback (message) FROM stdin;' 'ALTER TABLE ONLY public.people ALTER COLUMN email SET (pg_attver=744);' '\.' 'ALTER TABLE ONLY public.people ALTER COLUMN name SET (pg_attver=745);' > "$t/in"
if [ "$(sed -E -f "$here/clean.sed" "$t/in")" = "$(sed -n 2,5p "$t/in")" ]; then pass "only the marks are gone"; else or_stop "only the marks are gone"; fi
say "Closing removes only what the opening made"
# It names the same folder, as another session: --close must still leave it.
docker run -d --quiet --name backup-bystander --label "square-ump.restore=ffffffffffffffffffffffffffffffff" --label "square-ump.restore.folder=$t/open" --entrypoint sleep "$DB_IMAGE" 900 >/dev/null
docker volume create backup-keep >/dev/null
volumes=$(docker inspect -f '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}} {{end}}{{end}}' backup-check)
say "The temporary database keeps its data in $(wc -w <<<"$volumes") volume(s) of its own"
gone() { [ ! -e "$t/open" ] && ! docker container inspect backup-check >/dev/null 2>&1; }
running() { [ "$(docker inspect -f '{{.State.Running}}' backup-bystander)" = true ]; }
close() { OPENED="$t/open" bash "$here/open.sh" --close >/dev/null 2>&1; }
close || stop "it could not be closed"
left=0; for v in $volumes; do ! docker volume inspect "$v" >/dev/null 2>&1 || left=$((left + 1)); done
if gone && [ "$left" = 0 ]; then pass "[SR-29] the folder, the database and its data are gone"; else or_stop "closing leaves nothing"; fi
if running && docker volume inspect backup-keep >/dev/null 2>&1; then pass "[SR-29] another container and another volume are untouched"; else or_stop "unrelated things are untouched"; fi
if close; then pass "[SR-29] closing again is safe"; else or_stop "closing again is safe"; fi

say "Openings that fail or are cut off"
refused() { if OPENED="$t/open" bash "$here/open.sh" "$1" "$t/key" >/dev/null 2>&1; then return 1; fi; gone; }
pub=$(age-keygen -y "$t/key")
echo 'not an archive' | age -r "$pub" -o "$t/damaged.tar.age"
if refused "$t/damaged.tar.age"; then pass "[SR-29] a damaged archive leaves nothing"; else or_stop "a damaged archive leaves nothing"; fi
mkdir "$t/bad"; echo x > "$t/bad/public.dump"; echo x > "$t/bad/auth.dump"
tar -C "$t/bad" -cf - . | age -r "$pub" -o "$t/unrestorable.tar.age"
if refused "$t/unrestorable.tar.age"; then pass "[SR-29] a restore that fails leaves nothing"; else or_stop "a failed restore leaves nothing"; fi
ln -s /etc "$t/bad/logos"
tar -C "$t/bad" -cf - . | age -r "$pub" -o "$t/linked.tar.age"
if refused "$t/linked.tar.age"; then pass "[SR-29] an archive with a link in it is not opened"; else or_stop "an archive with a link is refused"; fi
python3 -c 'import socket, time; s = socket.socket(); s.bind(("127.0.0.1", 54399)); s.listen(); time.sleep(600)' & busy=$!
sleep 1
if refused "$t/$file"; then pass "[SR-29] Docker failing to start the database leaves nothing"; else or_stop "a Docker failure leaves nothing"; fi
kill "$busy"; wait "$busy" 2>/dev/null || true
set -m                                    # each opening below gets a process group of its own, as one typed at a terminal does
cut_off() { # signal
  local i
  OPENED="$t/open" bash "$here/open.sh" "$t/$file" "$t/key" >/dev/null 2>&1 & local opening=$!
  for i in $(seq 1 300); do docker container inspect backup-check >/dev/null 2>&1 && break; sleep 0.2; done
  docker container inspect backup-check >/dev/null 2>&1 || stop "the opening never started its database"
  kill -"$1" -- -"$opening"; wait "$opening" 2>/dev/null || true
}
for signal in INT TERM; do
  cut_off "$signal"
  if gone; then pass "[SR-29] cut off by $signal, it cleans up"; else or_stop "cut off by $signal, it cleans up"; fi
done
cut_off KILL
if [ -e "$t/open" ] && ! OPENED="$t/open" bash "$here/open.sh" "$t/$file" "$t/key" >/dev/null 2>&1; then pass "[SR-29] an opening that was killed is noticed"; else or_stop "a killed opening is noticed"; fi
if close && gone && running; then pass "[SR-29] and --close recovers it"; else or_stop "--close recovers it"; fi
set +m
say "All good"
