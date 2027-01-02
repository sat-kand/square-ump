#!/usr/bin/env bash
# A backup comes back after people were deleted and an association was closed: nobody and nothing of it returns, whatever the day, the hour or the time zone (PRO-9, ASC-7, S8-11;
# migration 0092, docs/LEAVING.md section 6). "backup" here is a copy of the made-up database at one moment; lifecycle.sh does the same with real dumps. Run by lifecycle.sh:
#   recovery.sh <database with the made-up people>
set -uo pipefail
made=$1; here=$(cd "$(dirname "$0")" && pwd); N=${1}_now; E=${1}_early; M=${1}_mid; X=${1}_try; t=$(mktemp -d); dbs="$N $E $M $X"
on() { local d=$1; shift; psql -X -qAt -v ON_ERROR_STOP=1 -d "$d" "$@"; }
gone() { for d in "$@"; do psql -X -qc "drop database if exists $d with (force)" postgres >/dev/null 2>&1; done; }
trap 'gone $dbs; rm -rf "$t"' EXIT
copy() { gone "$1"; psql -X -qc "create database $1 template $2" postgres; }                       # <new> <from>
is() { local out; out=$(on "$1" -c "$3" 2>&1); [ "$out" = t ] && echo "ok $2" || echo "not ok $2: $(head -3 <<<"$out" | cut -c1-400)"; }
again() { on "$1" -v list="$2" -F '~' <<<"select * from platform_repeat_list(:'list');" 2>&1; }            # the whole list, as the owner pastes it
open="select set_config('request.jwt.claims', '', false); delete from vault.secrets where name = 'lifecycle_open'; select vault.create_secret('yes', 'lifecycle_open', '');"
del() { on "$1" -c "select platform_delete_person('$2@lf.test', person_code('$2@lf.test'), 'Ticket $2', '${3:-mailbox}')" >/dev/null 2>"$t/e" || echo "not ok deleting $2: $(head -2 "$t/e")"; }
is_back() { echo "exists (select 1 from address_places('$1@lf.test') where not by_hand)"; }
record="select md5(string_agg(x::text, ';' order by x::text)) from (select 'la' a, * from record_of('la') where games + reports + pull_outs > 0 union all select 'lb', * from record_of('lb') where games + reports + pull_outs > 0) x"
state="select md5(concat((select string_agg(x::text, ',' order by x::text) from memberships x), (select string_agg(x::text, ',' order by x::text) from people x), (select string_agg(x::text, ',' order by x::text) from availability x), (select string_agg(x.id || x.data::text, ',' order by x.id) from rounds x), (select string_agg(x::text, ',' order by x::text) from officers x), (select string_agg(x.id || x.plan, ',' order by x.id) from associations x), (select count(*) from lifecycle), (select string_agg(x.id::text, ',' order by x.id) from auth.users x)))"

# ----- 2 am: the backup. Then, on the same day: fut comes off a game and a second Full Admin is named in lc, and the deletions and the closing -----
copy "$N" "$made"; on "$N" -c "$open" >/dev/null; on "$N" -c "update storage.objects set owner = null, owner_id = null" >/dev/null
on "$N" -c "select pass_of('own@lf.test')" -c "update rounds set published = true, data = data || jsonb_build_object('publishedAlloc', jsonb_build_object('la-next-g', jsonb_build_object(assoc_today('la') + 9, '[{\"p\":\"la-fut\",\"n\":\"Fay Future\"},{\"p\":\"la-boss\",\"n\":\"Bea Boss\"}]'::jsonb))) where id = 'la-next'" >/dev/null 2>"$t/e" || echo "not ok setup: $(head -2 "$t/e")"
before=$(on "$N" -c "$record"); copy "$E" "$N"
on "$N" -c "select pass_of('own@lf.test')" -c "update rounds set data = data - 'publishedAlloc' || '{\"publishedAlloc\":{}}' where id = 'la-next'" -c "delete from appointments where pid = 'la-fut' and date >= current_date" >/dev/null 2>"$t/e" || echo "not ok setup: $(head -2 "$t/e")"
del "$N" hist; copy "$M" "$N"                                                                     # a second backup of that day, between two deletions
on "$N" -c "insert into officers (association_id, email) values ('lc', 'boss2@lf.test')" -c "insert into auth.users (id, email, last_sign_in_at) values ('00000000-0000-4000-8000-000000000001', 'hist@lf.test', now())" -c "insert into people (email, first_name, last_name, name, phone) values ('hist@lf.test', 'Sam', 'Lee', 'Sam Lee', '0400000000')" \
  -c "insert into memberships (association_id, email, pid) values ('la', 'hist@lf.test', 'la-new')" >/dev/null                                                    # the same person registers again, with the same address
for p in twin fut; do del "$N" $p; done; del "$N" only recovery
on "$N" -c "select platform_closing('lb', current_date, 'Full Admin', current_date, 'President', 'Ticket 2'); select platform_closing_sooner('lb', 'Ticket 2, by email', 'A rehearsal with made-up people', 'The owner, for this case, today'); select platform_export_not_wanted('lb', 'A rehearsal with made-up people'); update lifecycle set asked_at = now() - interval '3 hours' where state = 'asked'; select platform_closing_backup('lb', to_char(now() at time zone 'Australia/Sydney', 'YYYY-MM-DD-HH24MI') || '.tar.age'); select platform_close('lb', 'Second Made Up CA', closing_code('lb'))" >/dev/null 2>"$t/e" || echo "not ok closing: $(head -2 "$t/e")"
list=$(on "$N" -c "select line from platform_lines()")
is "$N" "PRO-9 the line says when, to the millisecond, and has a number that counts up, also for several on one day" "select count(*) = 5 and count(distinct j ->> 'at') = 5 and array_agg((j ->> 'n')::int order by j ->> 'at') = '{1,2,3,4,5}' and bool_and(j ->> 'at' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$') and count(distinct j ->> 'on') = 1 from (select line::jsonb as j from platform_lines()) z"
is "$E" "PRO-9 [SR-43] by the day alone not one of them would be done again after a backup of that same night, and all of them are back in it" "select (select count(*) = 0 from lines_of('${list}') l where (l.j ->> 'on')::date > (now() at time zone 'Australia/Sydney')::date) and $(is_back hist) and $(is_back twin) and $(is_back fut) and $(is_back only) and (select plan from associations where id = 'lb') = 'active' and exists (select 1 from officers where email = 'hist@lf.test')"
is "$E" "PRO-9 [SR-43] the check says so, reads only, and needs no opening" "select count(*) = 5 and bool_and(answer = 'STILL HERE') from platform_repeat_check('${list}')"

# ----- the early backup is back -----
on "$E" -c "delete from vault.secrets where name = 'lifecycle_open'" >/dev/null; grep -q "switched off" <<<"$(again "$E" "$list")" && echo "ok PRO-9 nothing is done again before it is opened there" || echo "not ok PRO-9 repeated without opening"
on "$E" -c "$open" >/dev/null; out=$(again "$E" "$list")
[ "$(grep -c '~\(Closed\|Deleted\) again' <<<"$out")" = 5 ] && [[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] && echo "ok PRO-9 [SR-43] backup at 2 am, four deletions and a closing later that day: the whole list is done again in one go" || echo "not ok PRO-9 the whole list: $out"
grep -q "Lifecycle District CA: 1 place" <<<"$out" && grep -q "has no Full Admin now" <<<"$out" && echo "ok PRO-9 [SR-43] what an older backup doesn't know (a game they came off, a second Full Admin) does not keep their details, and the operator is told" || echo "not ok PRO-9 what the operator is told: $out"
is "$E" "PRO-9 [SR-43] no address, mobile, right, pass or sign-in of any of them is back" "select not ($(is_back hist) or $(is_back twin) or $(is_back fut) or $(is_back only)) and not exists (select 1 from officers where association_id = 'lb' or email in ('hist@lf.test', 'only@lf.test')) and not exists (select 1 from people where email like '%@deleted.invalid' and (phone is not null or dob is not null or address is not null)) and (select count(*) = 4 from lifecycle where kind = 'person' and uid is not null)"
is "$E" "ASC-7 [SR-43] ...and the association is closed, with its past" "select plan = 'closed' and site is null and notify_email is null from associations where id = 'lb'"
is "$E" "PRO-9 ...a game to come shows nobody who is gone, the one beside them stays, and the association has to look at it" "select data #> array['publishedAlloc', 'la-next-g', (assoc_today('la') + 9)::text] = '[null, {\"p\": \"la-boss\", \"n\": \"Bea Boss\"}]' and data -> 'needsSave' = 'true' from rounds where id = 'la-next'"
[ "$(on "$E" -c "$record")" = "$before" ] && echo "ok PRO-9 [PRO-9] every game, report, pull-out and name is as it was" || echo "not ok PRO-9 the record differs after doing it again"
[ "$(on "$E" -c "select line from platform_lines()" | sort)" = "$(sort <<<"$list")" ] && echo "ok PRO-9 [SR-43] the lines in the restored database are the owner's own, to the letter: the list stays good for the next time" || echo "not ok PRO-9 the lines changed: $(on "$E" -c "select line from platform_lines()")"
is "$E" "PRO-9 [SR-43] the next deletion gets the next number" "select lifecycle_next() = 6"
s=$(on "$E" -c "$state"); out=$(again "$E" "$list"); [ "$(grep -c 'Nothing to do' <<<"$out")" = 5 ] && [[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] && [ "$s" = "$(on "$E" -c "$state")" ] && echo "ok PRO-9 [SR-43] done a second time, and a third: nothing to do, nothing changes" || echo "not ok PRO-9 a second time: $out"

# ----- the backup between two deletions; and the database of now -----
copy "$X" "$M"; on "$X" -c "$open" >/dev/null; out=$(again "$X" "$list")
[ "$(grep -c 'Nothing to do' <<<"$out")" = 1 ] && [ "$(grep -c ' again' <<<"$out")" = 4 ] && [[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] && echo "ok PRO-9 [SR-43] a backup from between two deletions of one day: only what is missing in it is done" || echo "not ok PRO-9 in between: $out"
s=$(on "$N" -c "$state"); out=$(again "$N" "$list"); [ "$(grep -c 'Nothing to do' <<<"$out")" = 5 ] && [ "$s" = "$(on "$N" -c "$state")" ] && echo "ok PRO-9 [SR-43] the newest backup: nothing to do, whoever was deleted" || echo "not ok PRO-9 the newest: $out"
is "$N" "PRO-9 [SR-40] who registered again with the same address is untouched, with none of the history" "select exists (select 1 from auth.users where id = '00000000-0000-4000-8000-000000000001') and (select phone from people where email = 'hist@lf.test') = '0400000000' and exists (select 1 from memberships where pid = 'la-new' and email = 'hist@lf.test') and (select email from memberships where pid = 'la-hist') like '%@deleted.invalid'"

# ----- a list that is not in order -----
copy "$X" "$M"; on "$X" -c "$open" >/dev/null; two=$(sed 2d <<<"$list"); out=$(again "$X" "$two")
[[ $(tail -1 <<<"$out") == "~NOT FINISHED~"*"no line 2"* ]] && echo "ok PRO-9 [SR-43] a line that is missing from the list is noticed by its number" || echo "not ok PRO-9 a missing line: $out"
out=$(again "$X" "$list"); [[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] && echo "ok PRO-9 ...and with the whole list it goes on from there" || echo "not ok PRO-9 going on: $out"
copy "$X" "$M"; on "$X" -c "$open" >/dev/null
messy=$({ echo "done,line"; tac <<<"$list" | sed -e 's/"/""/g' -e 's/^/2027-01-02 10:00:00+00,"/' -e 's/$/"/'; echo; } | sed 1d); out=$(again "$X" "$messy")
[[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] && echo "ok PRO-9 [SR-43] in any order, with empty rows and the quotes of a spreadsheet: the same" || echo "not ok PRO-9 a messy list: $out"
copy "$X" "$M"; on "$X" -c "$open" >/dev/null; bad="$(sed -e '2s/la-twin/la-wait/' <<<"$list")"; out=$(again "$X" "$bad")
grep -q "^row 2~?~NOT DONE: this line is not whole" <<<"$out" && [ "$(grep -c '~\(Closed\|Deleted\) again' <<<"$out")" = 3 ] && [[ $(tail -1 <<<"$out") == "~NOT FINISHED~"* ]] && is "$X" "PRO-9 [SR-43] a line that was copied badly changes nobody, and does not hold up the others" "select $(is_back twin) and $(is_back wait) and not $(is_back fut)" || echo "not ok PRO-9 a bad line: $out"
grep -q "no line in this" <<<"$(again "$X" "  ")" && echo "ok PRO-9 an empty list is no list" || echo "not ok PRO-9 an empty list was taken"

# ----- it is not known which moment the accounts and the rest are of -----
copy "$X" "$N"; on "$X" -c "$open" -c "insert into auth.users (id, email) values (uid_of('twin@lf.test'), 'twin@lf.test')" >/dev/null; out=$(again "$X" "$list")
[[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] && is "$X" "PRO-9 [SR-43] the accounts are older than the rest: the sign-in goes again, and the past stays one person's" "select not $(is_back twin) and (select count(*) = 1 from people p join memberships m using (email) where m.pid = 'la-twin' and p.name = 'Sam Lee') and (select count(*) = 1 from lifecycle where uid = uid_of('twin@lf.test'))" || echo "not ok PRO-9 accounts older: $out"
copy "$X" "$M"; on "$X" -c "$open" -c "insert into events (name, at, association_id, who) values ('app_open', now(), 'la', uid_of('twin@lf.test'))" -c "delete from auth.users where id = uid_of('twin@lf.test')" >/dev/null; out=$(again "$X" "$list")
[[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] && is "$X" "PRO-9 [SR-43] the accounts are newer than the rest: the details go, and the account's number with them" "select not $(is_back twin) and not exists (select 1 from events where who = uid_of('twin@lf.test'))" || echo "not ok PRO-9 accounts newer: $out"
copy "$X" "$M"; on "$X" -c "$open" -c "update auth.users set id = '00000000-0000-4000-8000-000000000002' where id = uid_of('twin@lf.test')" >/dev/null 2>&1; on "$X" -c "delete from auth.users where email = 'twin@lf.test'" -c "insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000002', 'twin@lf.test')" >/dev/null 2>&1; out=$(again "$X" "$list")
grep -q "NOT DONE: Another account has this address now" <<<"$out" && [[ $(tail -1 <<<"$out") == "~NOT FINISHED~"* ]] && echo "ok PRO-9 [SR-43] numbers that don't fit together: nobody is touched, and it is not called finished" || echo "not ok PRO-9 numbers that don't fit: $out"

# ----- one person and one association on the same day, either way round -----
for first in person association; do
  copy "$X" "$made"; on "$X" -c "$open" -c "update storage.objects set owner = null, owner_id = null" >/dev/null; gone "$M"; psql -X -qc "create database $M template $X" postgres
  closing="select platform_closing('lb', current_date, 'Full Admin', current_date, 'President', 'Ticket 2'); select platform_closing_sooner('lb', 'Ticket 2, by email', 'A rehearsal with made-up people', 'The owner, for this case, today'); select platform_export_not_wanted('lb', 'A rehearsal with made-up people'); update lifecycle set asked_at = now() - interval '3 hours' where state = 'asked'; select platform_closing_backup('lb', to_char(now() at time zone 'Australia/Sydney', 'YYYY-MM-DD-HH24MI') || '.tar.age'); select platform_close('lb', 'Second Made Up CA', closing_code('lb'))"
  if [ $first = person ]; then del "$X" hist; on "$X" -c "$closing" >/dev/null 2>"$t/e" || cat "$t/e"; else on "$X" -c "$closing" >/dev/null 2>"$t/e" || cat "$t/e"; del "$X" hist; fi
  both=$(on "$X" -c "select line from platform_lines()"); out=$(again "$M" "$both"); [[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] || echo "not ok overlap, $first first: $out"
  same="select md5(concat((select string_agg(concat_ws('|', m.association_id, m.pid, m.active, p.name, p.phone, case when m.email like '%@deleted.invalid' then 'gone' else m.email end), ',' order by m.association_id, m.pid) from memberships m left join people p using (email)), (select string_agg(x.association_id || x.email, ',' order by x.association_id, x.email) from officers x), (select string_agg(x::text, ',' order by x::text) from record_of('lb') x), (select string_agg(x.id || (x.data -> 'publishedAlloc')::text, ',' order by x.id) from rounds x)))"
  [ "$(on "$X" -c "$same")" = "$(on "$M" -c "$same")" ] && echo "ok PRO-9 ASC-7 [SR-43] somebody of an association that closes the same day, the $first first: the restored database ends up the same" || echo "not ok PRO-9 overlap, $first first: they differ"; done

# ----- midnight, time zones, and the hour that is skipped or comes twice: each association has its own day -----
copy "$X" "$made"; on "$X" -f - >"$t/out" 2>&1 <<'SQL'
select pass_of('own@lf.test'); create function day_is(z text, at timestamptz, d date) returns boolean language plpgsql as $$ begin update associations set timezone = z, config = config - 'timezone' where id = 'ld'; return assoc_day('ld', at) = d; end $$;
select expect('PRO-9 [SR-43] the day is the association''s own, at ' || at || ' in ' || z, day_is(z, at, d)) from (values
  ('Australia/Sydney', '2027-06-10 23:59:59.999+10'::timestamptz, '2027-06-10'::date), ('Australia/Sydney', '2027-06-11 00:00+10', '2027-06-11'), ('Australia/Perth', '2027-06-11 00:30+10', '2027-06-10'), ('Pacific/Auckland', '2027-06-10 22:30+10', '2027-06-11'), ('Australia/Adelaide', '2027-06-11 00:29+10', '2027-06-10'), ('Australia/Adelaide', '2027-06-11 00:30+10', '2027-06-11'),
  ('Australia/Sydney', '2027-04-03 23:59+11', '2027-04-03'), ('Australia/Sydney', '2027-04-04 02:30+11', '2027-04-04'), ('Australia/Sydney', '2027-04-04 02:30+10', '2027-04-04'), ('Australia/Sydney', '2027-04-04 23:59+10', '2027-04-04'), ('Australia/Sydney', '2027-10-02 23:59+10', '2027-10-02'), ('Australia/Sydney', '2027-10-03 01:59:59+10', '2027-10-03'), ('Australia/Sydney', '2027-10-03 23:59+11', '2027-10-03'), ('Australia/Brisbane', '2027-10-04 00:30+11', '2027-10-03')) v(z, at, d);
-- Nora has no past game but one place on a board, on 10 June, in Sydney and in Auckland. Deleted at 22:30 Sydney time: still to come in one, over in the other.
update associations set timezone = case id when 'lb' then 'Pacific/Auckland' else 'Australia/Sydney' end, config = config - 'timezone' where id in ('la', 'lb'); select nobody();
insert into games (association_id, id, round_id, grade, home_name, away_name, slots, extra) select a, a || '-tz', (select id from rounds r where r.association_id = a order by id limit 1), 'A', 'H', 'W', 1, '{}' from unnest('{la,lb}'::text[]) a; insert into game_days (association_id, game_id, day_no, date) select a, a || '-tz', 1, '2027-06-10' from unnest('{la,lb}'::text[]) a;
insert into appointments (association_id, game_id, date, slot_index, pid, name) select a, a || '-tz', '2027-06-10', 0, a || '-none', 'Nora Blank' from unnest('{la,lb}'::text[]) a; update appointments set status = 'draft' where game_id like '%-tz';
select expect('PRO-9 [SR-43] the two times 2:30 of 4 April are two moments on the line, and one day', (select count(distinct iso_time(x)) = 2 and min(iso_time(x)) = '2027-04-03T15:30:00.000Z' and max(iso_time(x)) = '2027-04-03T16:30:00.000Z' from unnest('{2027-04-04 02:30+11,2027-04-04 02:30+10}'::timestamptz[]) x));
SQL
sed -n 's/.*NOTICE:  PASS ([a-z_]*): /ok /p' "$t/out"; grep -E 'ERROR|FATAL' "$t/out" | sed 's/^/not ok /' | cut -c1-300
copy "$M" "$X"; on "$M" -c "$open" >/dev/null; on "$X" -c "$open" >/dev/null
line=$(on "$X" -c "select do_erase('none@lf.test', (select id from auth.users where email = 'none@lf.test'), 'deleted-00000000000000000abc@deleted.invalid', '2027-06-10 22:30+10', '{\"ref\":\"Ticket tz\"}')" 2>"$t/e") || echo "not ok midnight: $(head -2 "$t/e")"
is "$X" "PRO-9 [SR-43] late in the evening: what is over in Auckland keeps the name there, what is still to come in Sydney does not" "select (select array_agg(association_id) = '{lb}' from appointments where game_id like '%-tz') and exists (select 1 from memberships where pid = 'lb-none') and not exists (select 1 from memberships where pid = 'la-none')"
out=$(again "$M" "$line"); [[ $(tail -1 <<<"$out") == "~FINISHED~"* ]] || echo "not ok midnight again: $out"
is "$M" "PRO-9 [SR-43] ...and done again after a restore, on whatever day, it is decided by that same moment" "select (select array_agg(association_id) = '{lb}' from appointments where game_id like '%-tz') and exists (select 1 from memberships where pid = 'lb-none') and not exists (select 1 from memberships where pid = 'la-none')"
