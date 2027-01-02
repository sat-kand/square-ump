#!/usr/bin/env bash
# The guided rehearsal of docs/LEAVING.md and docs/SUBSCRIPTIONS.md: a deletion, a request that is refused, a closing, a backup that comes back, and an unpaid association.
# On a throwaway database on this computer, with made-up people. It connects to nothing else, and everything is gone when it ends.
#   npm run rehearse              step by step: it shows each command, and waits for Enter. Needs Docker Desktop running.
#   npm run rehearse -- --all     without waiting
# (With PGHOST set to a folder or this computer it uses that Postgres: for the tests. REHEARSE_FROM: a database with the migrations to copy.)
set -uo pipefail
cd "$(dirname "$0")/.."; IMAGE=postgres:17-alpine; wait=1; [ "${1:-}" = --all ] && wait=; bad=0; n=0; C=""; list=$(mktemp); DB=rehearsal_$$; BACK=${DB}_back
case "${PGHOST:-}" in "") ;; /*|localhost|127.0.0.1) ;; *) echo "NOT RUN: $PGHOST is not this computer."; exit 2 ;; esac
if [ -z "${PGHOST:-}" ]; then
  docker info >/dev/null 2>&1 || { echo "NOT RUN: start Docker Desktop first, then try again."; exit 2; }
  C=square-ump-rehearsal-$$; docker run -d --rm --name "$C" --network none -v "$PWD:/supabase:ro" -e POSTGRES_HOST_AUTH_METHOD=trust "$IMAGE" -c fsync=off >/dev/null || { echo "NOT RUN: the database could not be started."; exit 2; }
fi
run() { if [ -n "$C" ]; then docker exec -i -u postgres -w /supabase "$C" "$@"; else "$@"; fi; }
end() { rm -f "$list"; if [ -n "$C" ]; then docker rm -f "$C" >/dev/null 2>&1; else for d in $DB $BACK; do psql -X -qc "drop database if exists $d with (force)" postgres >/dev/null 2>&1; done; fi; }
trap end EXIT; trap 'exit 130' INT TERM
on() { local d=$1; shift; run psql -X -q -v ON_ERROR_STOP=1 -d "$d" "$@"; }                       # <database> …
quiet() { on "$1" -At -c "$2" 2>&1 </dev/null; }
table='-P border=2 -P footer=off -P linestyle=unicode -P format=wrapped -P columns=118'
line() { printf '%s\n' "────────────────────────────────────────────────────────────────────────"; }
title() { n=$((n + 1)); echo; line; echo "$n. $1"; line; }
say() { printf '%s\n' "$*"; }
pause() { [ -n "$wait" ] && { printf '\n[Enter to go on, Ctrl+C to stop] '; read -r _ </dev/tty || exit 130; }; echo; }
shows() { echo; echo "   You run:"; printf '     %s\n' "$2"; pause; on "$1" $table -c "$2" 2>&1 </dev/null | sed 's/^/   /'; }      # <database> <what the owner would run>
check() { local out; out=$(quiet "$1" "$3"); if [ "$out" = t ]; then echo "   ✓ $2"; else echo "   ✗ $2 ($(head -2 <<<"$out"))"; bad=$((bad + 1)); fi; }      # <database> <what has to be so> <sql>
refused() { # <database> <what is refused> <words it says> <sql>
  local out; out=$(quiet "$1" "$4") && { echo "   ✗ $2: it was NOT refused"; bad=$((bad + 1)); return; }
  out=$(sed -n 's/^.*ERROR:  *//p' <<<"$out" | head -1); case "$out" in *"$3"*) echo "   ✓ $2"; echo "       it says: $out" | fold -s -w 110 | sed '2,$s/^/       /' ;; *) echo "   ✗ $2: it stopped for another reason: $out"; bad=$((bad + 1)) ;; esac; }
as="select set_config('request.jwt.claims', '{\"email\":\"%s\",\"sub\":\"00000000-0000-4000-8000-0000000000aa\"}', false); set role authenticated;"
me() { printf "$as" "$1"; }

say "Square Ump: a rehearsal on this computer, with made-up people. Nothing real is read or changed."
say "Getting the throwaway database ready, about half a minute…"
# (A new container first starts a server for itself, which answers on no address: so it is asked by address.)
[ -z "$C" ] || for i in $(seq 1 300); do run psql -h 127.0.0.1 -XqAtc 'select 1' postgres >/dev/null 2>&1 </dev/null && break; sleep 0.2; done
if [ -n "${REHEARSE_FROM:-}" ]; then run psql -X -qc "create database $DB template $REHEARSE_FROM" postgres || exit 2
else run psql -X -qc "create database $DB" postgres || exit 2; on "$DB" -f tests/stub.sql >/dev/null 2>&1
  for f in migrations/*.sql; do sed -E 's/^create extension.*(pg_cron|pg_net|supabase_vault).*//' "$f" | on "$DB" -f - >/dev/null 2>&1 || { echo "NOT RUN: $f did not go in."; exit 2; }; done; fi
[ "$(quiet "$DB" "select to_regproc('as_user') is not null")" = t ] || on "$DB" -f tests/helpers.sql >/dev/null 2>&1
on "$DB" -f tests/lifecycle-data.sql >/dev/null 2>&1 || { echo "NOT RUN: the made-up people did not go in."; exit 2; }
quiet "$DB" "select pass_of('own@lf.test'); update associations set config = config || '{\"logo\":\"la/a.png\"}' where id = 'la'; select nobody()" >/dev/null
past="select md5(string_agg(x::text, ';' order by x::text)) from (select 'la' a, * from record_of('la') where games + reports + pull_outs > 0 union all select 'lb', * from record_of('lb') where games + reports + pull_outs > 0) x"
before=$(quiet "$DB" "$past")
say "Ready. Two made-up associations, and two umpires who are both called Sam Lee."

title "2 am: last night's backup is made"
say "It holds everybody, as they were this morning. We come back to it in step 6."; pause
run bash -c "pg_dump -d $DB --no-owner > /tmp/$DB.sql" && say "   ✓ A backup of this moment is put aside"

title "A person asks to be deleted: look first (LEAVING.md, section 3)"
say "Sam answered your message from the address of the account: that is 'mailbox'. Looking changes nothing."
shows "$DB" "select * from platform_person_preview('hist@lf.test');"
say; say "   IN THE WAY: a logo that Sam uploaded. Supabase keeps an account that still owns a file, so that is put right first,"
say "   on Supabase's own Storage page. The association keeps its logo. (Here we only pretend to have done it.)"
refused "$DB" "Until then nobody is deleted" "A file they uploaded" "select vault.create_secret('yes', 'lifecycle_open', ''); select platform_delete_person('hist@lf.test', person_code('hist@lf.test'), 'Ticket 1', 'mailbox')"
quiet "$DB" "update storage.objects set owner = null, owner_id = null" >/dev/null

title "Somebody else writes: they know Sam's matches, but not the mailbox"
say "Knowing matches, grounds, dates or partners never shows that an account is theirs: everybody in the association knows those. It is refused, and that is written down."
shows "$DB" "select platform_not_deleted('Ticket 2', 'not shown to be theirs');"
refused "$DB" "And it can't be given as the reason for a deletion" "How was it made sure" "select vault.create_secret('yes', 'lifecycle_open', ''); select platform_delete_person('hist@lf.test', person_code('hist@lf.test'), 'Ticket 2', 'knows the matches')"

title "10 am, the same day: Sam is deleted"
refused "$DB" "First: it is shut, as always" "switched off" "select platform_delete_person('hist@lf.test', person_code('hist@lf.test'), 'Ticket 1', 'mailbox')"
shows "$DB" "delete from vault.secrets where name = 'lifecycle_open'; select vault.create_secret('yes', 'lifecycle_open', 'Deleting and closing, for 24 hours');"
code=$(quiet "$DB" "select what from platform_person_preview('hist@lf.test') where part = 'CODE'"); say "   The preview now ends with the code $code"
echo; echo "   You run:"; echo "     select platform_delete_person('hist@lf.test', '$code', 'Ticket 1', 'mailbox');"; pause
quiet "$DB" "select platform_delete_person('hist@lf.test', '$code', 'Ticket 1', 'mailbox')" | tail -1 | tee -a "$list" | sed 's/^/   /'
say "   This line goes into your own list, outside the database, today."
check "$DB" "Address, mobile, birth date, admin rights and sign-in are gone" "select not exists (select 1 from address_places('hist@lf.test') where not by_hand) and not exists (select 1 from auth.users where email = 'hist@lf.test')"
check "$DB" "All 350 past games and 120 match reports still carry the name" "select sum(games) = 350 and sum(reports) = 120 from (select * from record_of('la') where pid = 'la-hist' union all select * from record_of('lb') where pid = 'lb-hist') x"
check "$DB" "The other Sam Lee is as before" "select count(*) = 1 from auth.users where email = 'twin@lf.test'"
[ "$(quiet "$DB" "$past")" = "$before" ] && say "   ✓ Everybody's statistics are the same as this morning" || { say "   ✗ The statistics changed"; bad=$((bad + 1)); }

title "Noon: an association closes (LEAVING.md, section 5)"
say "Asked for by its Full Admin and confirmed by its President. From now on it is read-only."
shows "$DB" "select platform_closing('lb', current_date, 'Full Admin', current_date, 'President', 'Ticket 3');"
say "   They want it sooner than 14 days. That takes their verified request, the reason and your approval:"
refused "$DB" "Without your approval the 14 days stand" "The 14 days stay" "select platform_closing_sooner('lb', 'Ticket 3, by email', 'The season is over and they have merged', '')"
shows "$DB" "select platform_closing_sooner('lb', 'Ticket 3, by email', 'The season is over and they have merged', 'Approved by the owner, today');"
say "   Their copy is handed over, and a backup from after the closing was asked for is named (here we only pretend that two hours went by)."
quiet "$DB" "select platform_export_given('lb', association_counts('lb'), assoc_today('lb'), repeat('a', 64)); update lifecycle set asked_at = now() - interval '3 hours' where state = 'asked'; select platform_closing_backup('lb', to_char(now() at time zone 'Australia/Sydney', 'YYYY-MM-DD-HH24MI') || '.tar.age')" >/dev/null
shows "$DB" "select * from platform_closing_preview('lb');"
echo; echo "   You run:"; echo "     select platform_close('lb', 'Second Made Up CA', '<the code>');"; pause
quiet "$DB" "select platform_close('lb', 'Second Made Up CA', closing_code('lb'))" | tail -1 | tee -a "$list" | sed 's/^/   /'
check "$DB" "It is closed, nobody is its admin any more, and its games and names stay" "select (select plan = 'closed' from associations where id = 'lb') and not exists (select 1 from officers where association_id = 'lb') and (select sum(games) > 0 from record_of('lb'))"

title "3 pm: an accident. The backup of 2 am has to come back (LEAVING.md, section 6)"
say "It is from before both. So Sam's details and the association are in it again."; pause
run psql -X -qc "create database $BACK" postgres; run bash -c "psql -X -q -v ON_ERROR_STOP=1 -d $BACK -f /tmp/$DB.sql >/dev/null 2>/tmp/$DB.err; rm -f /tmp/$DB.sql /tmp/$DB.err"; quiet "$BACK" "delete from vault.secrets; update storage.objects set owner = null, owner_id = null" >/dev/null      # a backup holds nothing of the Vault, and logos come back by the dashboard
both=$(sed "s/'/''/g" "$list")
echo "   You run, with your whole list between the quotes (it only looks):"; echo "     select * from platform_repeat_check('…');"; pause
on "$BACK" $table -c "select * from platform_repeat_check('$both')" 2>&1 </dev/null | sed 's/^/   /'
check "$BACK" "Sam is back in it, address, mobile and all" "select exists (select 1 from people where email = 'hist@lf.test' and phone is not null)"

title "Before anybody signs in: the whole list is done again"
say "Always the whole list, whatever the day or the hour. What is not needed does nothing."
refused "$BACK" "It is shut in the restored database too" "switched off" "select * from platform_repeat_list('$both')"
quiet "$BACK" "select vault.create_secret('yes', 'lifecycle_open', 'Deleting and closing, for 24 hours')" >/dev/null
echo "   You open it as in step 4, and run:"; echo "     select * from platform_repeat_list('…');"; pause
on "$BACK" $table -c "select * from platform_repeat_list('$both')" 2>&1 </dev/null | sed 's/^/   /'
check "$BACK" "FINISHED: Sam's details are gone, and the association is closed" "select not exists (select 1 from address_places('hist@lf.test') where not by_hand) and (select plan = 'closed' from associations where id = 'lb')"
[ "$(quiet "$BACK" "$past")" = "$before" ] && say "   ✓ Every game, report and name is as it was this morning" || { say "   ✗ The record changed"; bad=$((bad + 1)); }
check "$BACK" "Once more: nothing to do" "select count(*) filter (where answer like 'Nothing to do%') = 2 and count(*) filter (where what = 'FINISHED') = 1 from platform_repeat_list('$both')"

title "An invoice is not paid (SUBSCRIPTIONS.md)"
say "The due day has passed. Lifecycle District CA is read-only by itself, and one umpire has a published game next week."
quiet "$DB" "select pass_of('own@lf.test'); update rounds set published = true, data = data || jsonb_build_object('publishedAlloc', jsonb_build_object('la-next-g', jsonb_build_object(assoc_today('la') + 9, '[{\"p\":\"la-twin\",\"n\":\"Sam Lee\"}]'::jsonb))) where id = 'la-next'; select nobody(); delete from appointments where game_id = 'la-next-g'; insert into appointments (association_id, game_id, date, slot_index, pid, name) values ('la', 'la-next-g', assoc_today('la') + 9, 0, 'la-twin', 'Sam Lee');
  select platform_agree('la', current_date - 70, current_date - 60, 'Full Admin, letter', 2000, 'month', current_date - 30); select platform_invoice('la', 'SU-1', current_date - 30, current_date - 30, current_date - 1, 2000, current_date - 1)" >/dev/null
shows "$DB" "select * from platform_subscriptions();"
refused "$DB" "An admin can't allocate" "row-level security" "$(me boss@lf.test) insert into games (association_id, id, round_id, home_name, away_name) values ('la', 'new', 'la-next', 'A', 'B')"
refused "$DB" "An umpire can't change their availability" "row-level security" "$(me twin@lf.test) insert into availability (association_id, season_id, email, data) values ('la', 's1', 'twin@lf.test', '{\"days\":{}}')"
refused "$DB" "...nor pull out of a game they are not on" "not on a game here" "$(me boss2@lf.test) select pull_out('la', jsonb_build_array(jsonb_build_object('gameId', 'la-next-g', 'date', assoc_today('la') + 9)))"
say "   But whoever is on that game can still say that they can't come, with \"I can't do this\" in the app:"; pause
quiet "$DB" "$(me twin@lf.test) select pull_out('la', jsonb_build_array(jsonb_build_object('gameId', 'la-next-g', 'date', assoc_today('la') + 9)))" >/dev/null
check "$DB" "The pull-out is written down, the place on the board is empty and the game is flagged" "select exists (select 1 from withdrawals where pid = 'la-twin' and handled and id like 'w-%') and not exists (select 1 from appointments where game_id = 'la-next-g') and exists (select 1 from game_notes where game_id = 'la-next-g' and change_note like 'Sam Lee is no longer available%')"
quiet "$DB" "update associations set plan = 'suspended' where id = 'la'" >/dev/null
refused "$DB" "A suspended association refuses that too" "read-only" "$(me twin@lf.test) select pull_out('la', jsonb_build_array(jsonb_build_object('gameId', 'la-next-g', 'date', assoc_today('la') + 9)))"
quiet "$DB" "update associations set plan = 'active' where id = 'la'" >/dev/null
shows "$DB" "select platform_paid('la', 'SU-1', current_date);"
check "$DB" "Paid: everything is open again" "select assoc_open('la')"

title "What goes by itself at night"
say "The new clean-up of old usage counts is off until you switch it on. This looks only:"
quiet "$DB" "insert into events (name, at) values ('app_open', now() - interval '14 months')" >/dev/null
shows "$DB" "select * from platform_cleanup();"
check "$DB" "A night with it off removes nothing" "select tidy_old_records() = 0 and exists (select 1 from events where at < now() - interval '13 months')"

echo; line
if [ "$bad" = 0 ]; then echo "The rehearsal passed: every ✓ is as it should be. The throwaway database is being removed."; else echo "$bad point(s) marked ✗ need looking at. Nothing real was touched."; fi
exit $((bad > 0))
