#!/usr/bin/env bash
# Pull-out emails when two things happen at the same moment (NOT-2), which one connection can't show. Run by run-rls.sh on a copy of the database it built.
set -uo pipefail
db="${1}_together"; q() { psql -X -qAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
psql -X -qc "create database $db template $1" postgres || exit 1
trap 'psql -X -qc "drop database if exists $db" postgres' EXIT
[ "$(q -c "select to_regproc('as_user') is not null")" = t ] || q -f "$(dirname "$0")/helpers.sql" >/dev/null 2>&1 || exit 1
q >/dev/null <<'SQL' || exit 1
insert into platform_admins (email) values ('tg-own@x.test'); select as_user('tg-own@x.test');
create table net.posted (id bigint generated always as identity, url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text, body jsonb default null, params jsonb default null, headers jsonb default null, timeout_milliseconds int default 0) returns bigint language sql as $$ insert into net.posted (url, body, headers) values (url, body, headers) returning id $$;
insert into associations (id, name, plan, notify_email, config) values ('tg', 'Together CA', 'active', 'a@tg.test', '{}');
insert into association_flags (association_id, key, enabled) values ('tg', 'pull_out_email', true);
insert into rounds (association_id, id, published, start_date, end_date, data) select 'tg', 'r', true, current_date + 5, current_date + 5,
  jsonb_build_object('publishedAlloc', jsonb_build_object('g', jsonb_build_object((current_date + 5)::text, jsonb_build_array(jsonb_build_object('p', 'u1')))));
insert into games (association_id, id, round_id, grade, home_name, away_name) values ('tg', 'g', 'r', 'B', 'H', 'A');
select vault.create_secret(v, n, '') from (values ('yes', 'pull_out_email_live'), ('made-up', 'resend_api_key'), ('a@tg.test', 'feedback_from')) s(v, n);
SQL
pull() { echo "insert into withdrawals (association_id, id, email, pid, data) values ('tg', '$1', 'u@x.test', 'u1', jsonb_build_object('games', jsonb_build_array(jsonb_build_object('roundId', 'r', 'gameId', 'g', 'date', (current_date + 5)::text))));"; }
is() { [ "$(q -c "$2")" = t ] && echo "ok $1" || echo "not ok $1"; }

printf 'begin;\n%s\nselect pg_sleep(2);\ncommit;\n' "$(pull a)" | q >/dev/null & sleep 0.5
q -c "$(pull b)"; wait
is "two devices pull out of one game at the same moment: both saved, one email" "select (select count(*) from withdrawals where association_id = 'tg') = 2 and (select count(*) from mail_queue where association_id = 'tg') = 1"
printf 'begin;\nselect send_pull_out_emails();\nselect pg_sleep(2);\ncommit;\n' | q >/dev/null & sleep 0.5
second=$(q -c 'select send_pull_out_emails()'); wait
[ "$second" = 'already running' ] && echo "ok a second worker steps back while one is sending" || echo "not ok a second worker: $second"
q -c 'select send_pull_out_emails()' >/dev/null
is "one email asked for, once" "select (select count(*) from net.posted) = 1 and (select state = 'asked' and tries = 1 from mail_queue where association_id = 'tg')"
