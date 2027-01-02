#!/usr/bin/env bash
# Deleting people, closing associations and paying (PRO-9, ASC-7, SUB-2, S8-11), on copies of the database run-rls.sh built: lifecycle.sql first, then what one
# connection can't show (two things at the same moment), then a real dump, a deletion, a restore of the older dump, and the deletion done again.
#   lifecycle.sh <database to copy>      prints "ok …" and "not ok …"; the last line is THE END
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); base=$1; A=${1}_life; B=${1}_two; R=${1}_back; L=${1}_late; made=${1}_made; t=$(mktemp -d)
on() { local d=$1; shift; psql -X -qAt -v ON_ERROR_STOP=1 -d "$d" "$@"; }
trap 'for d in $A $B $R $L $made; do psql -X -qc "drop database if exists $d with (force)" postgres >/dev/null 2>&1; done; rm -rf "$t"' EXIT
is() { [ "$(on "$1" -c "$3" 2>&1)" = t ] && echo "ok $2" || echo "not ok $2: $(on "$1" -c "$3" 2>&1 | head -2 | cut -c1-300)"; }
no() { local out; out=$(on "$1" -c "$3" 2>&1) && echo "not ok $2: it was allowed" || { [[ $out == *$4* ]] && echo "ok $2" || echo "not ok $2: $out" | cut -c1-400; }; }
new() { psql -X -qc "create database $1 template $2" postgres && { [ "$(on "$1" -c "select to_regproc('as_user') is not null")" = t ] || on "$1" -f "$here/helpers.sql" >/dev/null; }; }
new "$A" "$base" && on "$A" -f "$here/lifecycle-data.sql" >/dev/null 2>"$t/e" || { echo "not ok the made-up data: $(grep -m1 ERROR "$t/e")"; exit 1; }
psql -X -qc "create database $B template $A" -c "create database $made template $A" postgres

on "$A" -f "$here/lifecycle.sql" > "$t/out" 2>&1 && ended=1 || ended=0
sed -n 's/.*NOTICE:  PASS ([a-z_]*): /ok /p' "$t/out"; [ $ended = 1 ] || echo "not ok $(grep -m1 -E 'ERROR|FATAL' "$t/out")"

# ----- at the same moment -----
ready="select set_config('request.jwt.claims', '', false); select vault.create_secret('yes', 'lifecycle_open', '') where not exists (select 1 from vault.secrets where name = 'lifecycle_open'); update storage.objects set owner = null, owner_id = null;"
on "$B" -c "$ready" >/dev/null; code=$(on "$B" -c "select person_code('twin@lf.test')")
printf "begin;\nupdate memberships set membership = 'other' where pid = 'la-twin';\nselect pg_sleep(2);\ncommit;\n" | on "$B" >/dev/null & sleep 0.7
no "$B" "PRO-9 someone changes the person while the deletion starts: it waits, and then refuses the old preview" "select platform_delete_person('twin@lf.test', '$code', 'Ticket 1', 'mailbox')" "out of date"; wait
code=$(on "$B" -c "select person_code('twin@lf.test')")
printf "begin;\nselect platform_delete_person('twin@lf.test', '%s', 'Ticket 1', 'mailbox');\nselect pg_sleep(2);\ncommit;\n" "$code" | on "$B" >/dev/null & sleep 0.7
on "$B" -c "set role authenticated" -c "select pass_of('twin@lf.test')" -c "insert into availability (association_id, season_id, email, data) values ('lb', 's0', 'twin@lf.test', '{\"days\":{}}')" >/dev/null 2>&1 &
second=$(on "$B" -c "select platform_delete_person('twin@lf.test', '$code', 'Ticket 1', 'mailbox')" 2>&1); wait
case "$second" in "Nothing to do"*|*"out of date"*) echo "ok PRO-9 deleting twice at the same moment: the second finds nothing, or has to look again" ;; *) echo "not ok PRO-9 deleting twice at once: $second" ;; esac
on "$B" -c "select case when exists (select 1 from address_places('twin@lf.test') where not by_hand) then platform_delete_person('twin@lf.test', person_code('twin@lf.test'), 'Ticket 1', 'mailbox') end" >/dev/null 2>"$t/e" || cat "$t/e"
is "$B" "PRO-9 what their phone still saved in that very second goes with a second run, and the record stands" "select not exists (select 1 from address_places('twin@lf.test') where place not in ('audit_log', 'Supabase''s sign-in log')) and (select count(*) = 1 from memberships m join people p using (email) where m.pid = 'la-twin' and p.name = 'Sam Lee')"

# ----- a backup, a deletion and a closing, and the older backup comes back -----
sql_of() { pg_restore "$@" -f - | sed -E -f "$here/../../scripts/backup/clean.sed"; }
clean="$here/../../scripts/backup/clean.sed"; [ -f "$clean" ] || { sql_of() { pg_restore "$@" -f -; }; }
dump() { pg_dump -d "$1" -n public -Fc --no-owner -f "$t/$2.public" && pg_dump -d "$1" -t auth.users -t auth.identities -Fc --no-owner -f "$t/$2.auth"; }
restore() { # as scripts/backup/restore.sh puts one into a new project: accounts first, then the app's data, in the order a dump has
  psql -X -qc "create database $2" postgres; on "$2" -f "$here/stub.sql" >/dev/null; on "$2" -c "drop table auth.users cascade" -c "alter default privileges in schema public revoke all on tables from anon, authenticated, service_role" -c "create table if not exists net.http_request_queue (id bigint primary key, url text)" >/dev/null 2>&1
  on "$2" -c "create extension if not exists pgcrypto" >/dev/null 2>&1; for s in "$2"; do :; done
  pg_restore --no-owner --no-privileges -f - "$t/$1.auth" | psql -X -q -v ON_ERROR_STOP=1 -d "$2" --single-transaction -o /dev/null -f - 2>>"$t/re" || return 1
  pg_restore -l "$t/$1.public" | grep -vE ' (SCHEMA|COMMENT|ACL) - (SCHEMA )?public |DEFAULT ACL|EXTENSION' > "$t/list"
  sql_of --no-owner -L "$t/list" "$t/$1.public" | psql -X -q -v ON_ERROR_STOP=1 -d "$2" --single-transaction -o /dev/null -f - 2>>"$t/re"; }
psql -X -qc "drop database $B with (force)" -c "create database $B template $A" postgres 2>/dev/null; psql -X -qc "drop database $A with (force)" -c "create database $A template $base" postgres; on "$A" -c "select to_regproc('as_user')" | grep -q . || on "$A" -f "$here/helpers.sql" >/dev/null; on "$A" -f "$here/lifecycle-data.sql" >/dev/null 2>&1; on "$A" -c "$ready" >/dev/null
was="select md5(string_agg(x::text, ';' order by x::text)) from (select 'la' a, * from record_of('la') where games + reports + pull_outs > 0 union all select 'lb', * from record_of('lb') where games + reports + pull_outs > 0) x"
before=$(on "$A" -c "$was")
on "$A" -c "update mail_queue set state = 'waiting', next_at = now() where withdrawal_id is not null" >/dev/null; dump "$A" old || echo "not ok the dump"
one=$(on "$A" -c "select platform_delete_person('hist@lf.test', person_code('hist@lf.test'), 'Ticket 1', 'mailbox')")
close="select platform_closing('lb', current_date, 'Full Admin', current_date, 'President', 'Ticket 2'); select platform_closing_sooner('lb', 'Ticket 2, by email', 'A rehearsal with made-up people', 'The owner, for this case, today'); update lifecycle set asked_at = now() - interval '3 hours' where state = 'asked'; select platform_export_not_wanted('lb', 'A rehearsal with made-up people'); select platform_closing_backup('lb', to_char(now() at time zone 'Australia/Sydney' + interval '1 minute', 'YYYY-MM-DD-HH24MI') || '.tar.age');"
on "$A" -c "$close" >/dev/null 2>"$t/e" || cat "$t/e"; two=$(on "$A" -c "select platform_close('lb', 'Second Made Up CA', closing_code('lb'))")
on "$A" -c "insert into auth.users (id, email, last_sign_in_at) values ('00000000-0000-4000-8000-000000000001', 'hist@lf.test', now())" -c "insert into people (email, first_name, last_name, name, phone) values ('hist@lf.test', 'Sam', 'Lee', 'Sam Lee', '0400000000')" -c "insert into memberships (association_id, email, pid, approved, active) values ('la', 'hist@lf.test', 'la-new', true, true)" >/dev/null
dump "$A" late; gone=$(on "$A" -c "$was")
[ "$before" = "$gone" ] && echo "ok PRO-9 before the restore: the record is the same after a deletion and a closing" || echo "not ok PRO-9 the record changed by a deletion and a closing"

: > "$t/re"; restore old "$R" && echo "ok S8-11 the older backup is back in a new database" || echo "not ok S8-11 the restore: $(grep -m1 ERROR "$t/re")"
is "$R" "S8-11 whoever was deleted is back with it, rights and all: which is why it is done again" "select exists (select 1 from people where email = 'hist@lf.test' and phone is not null) and exists (select 1 from officers where email = 'hist@lf.test') and exists (select 1 from auth.users where email = 'hist@lf.test') and (select plan = 'active' from associations where id = 'lb')"
for a in la lb ld; do no "$R" "S8-11 [SR-41] restored, before after-restore.sql: $a is not deleted" "delete from associations where id = '$a'" "never deleted"; done
grep -v '^create extension' "$here/../after-restore.sql" | on "$R" -f - >/dev/null 2>"$t/e" || echo "not ok after-restore.sql: $(grep -m1 ERROR "$t/e")"
on "$R" -c "update associations set plan = 'suspended' where id = 'lc'" >/dev/null
for a in la lb lc ld; do no "$R" "S8-11 [SR-41] ...and after it: $a is not deleted" "delete from associations where id = '$a'" "never deleted"; done
no "$R" "S8-11 [SR-41] ...nor is the table emptied" "truncate associations cascade" "never deleted"
is "$R" "S8-11 every game is still there" "select (select count(*) from games) = 351 and (select count(*) from appointments) > 600"
on "$R" -c "select vault.create_secret('k', 'resend_api_key', '')" -c "select vault.create_secret('a@b.test', 'feedback_from', '')" -c "select send_pull_out_emails()" -c "select vault.create_secret('yes', 'pull_out_email_live', '')" -c "select send_pull_out_emails()" >/dev/null 2>"$t/e" || cat "$t/e"
is "$R" "S8-11 no email that waited in the backup goes, not even once sending is switched on again" "select not exists (select 1 from mail_queue where state in ('waiting', 'asked', 'accepted') and withdrawal_id is not null) and exists (select 1 from mail_queue where withdrawal_id is not null)"
no "$R" "PRO-9 nothing is deleted again before it is opened there" "select * from platform_repeat_list('$one')" "switched off"
on "$R" -c "$ready" >/dev/null
list="$one"$'\n'"$two"
on "$R" -c "select * from platform_repeat_list('$list')" 2>&1 | tail -1 | grep -q '|FINISHED|' || echo "not ok the repeat"
is "$R" "PRO-9 done again: address, mobile, rights and sign-in are gone once more" "select not exists (select 1 from address_places('hist@lf.test') where place not in ('audit_log', 'Supabase''s sign-in log')) and not exists (select 1 from auth.users where email = 'hist@lf.test') and not exists (select 1 from officers where email = 'hist@lf.test') and (select plan = 'closed' and notify_email is null from associations where id = 'lb') and not exists (select 1 from officers where association_id = 'lb')"
[ "$(on "$R" -c "$was")" = "$before" ] && echo "ok PRO-9 [PRO-9] and every name, game, report and pull-out is as it was before all of it" || echo "not ok PRO-9 the record after the restore differs"
state="select md5(string_agg(x, ',' order by x)) from (select m::text x from memberships m union all select p::text from people p union all select v::text from availability v union all select r.id || r.data::text from rounds r) z"
s=$(on "$R" -c "$state"); again=$(on "$R" -c "select * from platform_repeat_list('$list')" 2>&1)
[ "$(grep -c 'Nothing to do' <<<"$again")" = 2 ] && [ "$s" = "$(on "$R" -c "$state")" ] && echo "ok PRO-9 a second time: nothing to do, and nothing changes" || echo "not ok PRO-9 a second time: $again"

: > "$t/re"; restore late "$L" || echo "not ok S8-11 the later restore: $(grep -m1 ERROR "$t/re")"; on "$L" -c "$ready" >/dev/null
again=$(on "$L" -c "select * from platform_repeat_list('$list')" 2>&1)
[ "$(grep -c 'Nothing to do' <<<"$again")" = 2 ] && echo "ok PRO-9 [SR-40] a backup from after: the lines find nothing" || echo "not ok PRO-9 a backup from after: $again"
is "$L" "PRO-9 [SR-40] ...and whoever registered since with the same address and name is untouched, with none of the history" "select exists (select 1 from auth.users where id = '00000000-0000-4000-8000-000000000001') and (select phone = '0400000000' from people where email = 'hist@lf.test') and (select approved from memberships where pid = 'la-new') and (select games = 0 and reports = 0 from record_of('la') where pid = 'la-new')"
is "$L" "S8-11 closed stays closed in a restored database" "select plan = 'closed' from associations where id = 'lb'"
no "$L" "S8-11 [SR-41] ...and is not deleted there" "delete from associations where id = 'lb'" "never deleted"
bash "$here/recovery.sh" "$made"
for f in unpaid agree-again; do
  psql -X -qc "drop database if exists $L with (force)" -c "create database $L template $made" postgres; on "$L" -f "$here/$f.sql" > "$t/out" 2>&1 && ended=1 || ended=0
  sed -n 's/.*NOTICE:  PASS ([a-z_]*): /ok /p' "$t/out"; [ $ended = 1 ] || echo "not ok $f.sql: $(grep -m1 -E 'ERROR|FATAL' "$t/out")"; done

# ----- putting these migrations on a database with old records, and the night after it, takes nothing away -----
psql -X -qc "drop database if exists $L with (force)" -c "create database $L template $made" postgres; on "$L" -c "insert into events (name, at, who) select 'app_open', now() - interval '20 months', gen_random_uuid() from generate_series(1, 50)" >/dev/null
all="select md5(string_agg(x.t || (xpath('/row/h/text()', query_to_xml(format('select count(*) || coalesce(md5(string_agg(x::text, chr(59) order by x::text)), %L) as h from public.%I x', '', x.t), false, true, '')))[1]::text, ',' order by x.t)) from (select c.relname::text as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r') x"
was=$(on "$L" -c "$all"); for f in "$here"/../migrations/008[5-9]_*.sql "$here"/../migrations/009[0-3]_*.sql; do sed -E "s/^create extension.*(pg_cron|pg_net|supabase_vault).*//" "$f" | on "$L" -f - >/dev/null 2>"$t/e" || echo "not ok $(basename "$f") again: $(grep -m1 ERROR "$t/e")"; done
[ "$was" = "$(on "$L" -c "$all")" ] && echo "ok PRO-9 [SR-42] migrations 0085 to 0093 change no row of any table" || echo "not ok PRO-9 the migrations changed rows"
on "$L" -c "select tidy_old_records()" >/dev/null; [ "$was" = "$(on "$L" -c "$all")" ] && echo "ok PRO-9 [SR-42] ...and nor does the nightly clean-up after them, with 50 records of 20 months ago there" || echo "not ok PRO-9 the night after took something"
# ----- the guided rehearsal (npm run rehearse) runs through, every step as it says -----
psql -X -qc "drop database if exists $L with (force)" -c "create database $L template $base" postgres; out=$(REHEARSE_FROM=$L "$here/rehearse.sh" --all 2>&1) && echo "ok S8-11 the guided rehearsal: $(grep -c ✓ <<<"$out") points as they should be" || echo "not ok S8-11 the guided rehearsal: $(grep -m2 -E '✗|NOT RUN|ERROR' <<<"$out")"
echo "THE END"
