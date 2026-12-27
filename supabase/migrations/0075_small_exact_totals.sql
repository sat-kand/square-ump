-- The totals of how Square Ump is used, made small enough to keep and exact enough to use (docs/TELEMETRY.md, sections 4, 5 and 10). Run it
-- after 0074, before the app's release. Safe to run more than once. Nothing recorded before is removed: usage_days and the old rows of
-- usage_metrics stay where they are and leave by their own dates.
--
-- 1. usage_people: one row for a person and a month, with a bit for each day, in place of two rows for every day someone was active. People
--    of any week, month or season are counted from it exactly, once each.
-- 2. usage_sums: one row with all totals of a day (week, month, season) in place of some 180 rows of text. An association's day keeps its
--    main totals only once its month has been added up from the whole of it.
-- 3. Every total says which environment it is of; a period with a day missing says so.
-- 4. A test database records only its test accounts; people known to be under 18 are never in the usage.
-- 5. One meaning of active everywhere: someone who opened a screen. Every breakdown is of those people, or of the visits in which they did.
-- 6. Each go at a piece of work has a number, so two rounds, a second go, or one that ends after midnight are told apart.
-- 7. A failed save belongs to the errors switch alone, a screen or step to the usage switch alone.

-- ===== Where, and who not =====
-- What this database calls itself (release_log, supabase/tracking), or nothing where that is not kept.
create or replace function usage_place() returns text language plpgsql stable security definer set search_path = ''
as $$ declare n text; begin if to_regclass('release_log.environment') is not null then execute 'select name from release_log.environment' into n; end if; return coalesce(n, ''); end $$;
-- Which site sent it. The browser says so itself in every request (Origin), which a page can't change; what the app claims is second best.
-- A test database never holds production, whatever is claimed.
create or replace function usage_env(claimed text, place text) returns text language sql stable set search_path = ''
as $$ select case when e = 'production' and place = 'staging' then 'staging' else e end from (select coalesce(case
    when h ~ '^https?://(dev\.squareump\.com\.au|localhost|127\.0\.0\.1|([a-z0-9-]+\.)?square-ump-dev\.pages\.dev)(:[0-9]+)?$' then 'dev'
    when h ~ '^https://(staging\.squareump\.com\.au|([a-z0-9-]+\.)?square-ump-staging\.pages\.dev)$' then 'staging'
    when h ~ '^https://([a-z0-9-]+\.)?squareump\.com\.au$' then 'production' end, claimed, 'production') as e
  from (select substring(current_setting('request.headers', true) from '"origin" *: *"([^"]{1,200})"') as h) o) q $$;
-- Known to be under 18 today, from a date of birth they or their association already gave. Not known is not guessed.
create or replace function known_minor(mail text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.people p where p.email = mail and mail <> '' and p.dob > ((now() at time zone 'Australia/Sydney')::date - interval '18 years')::date) $$;
revoke execute on function usage_place(), usage_env(text, text), known_minor(text) from public, anon, authenticated;

-- Associations that are only for trying things: what is done in them is not in any total.
create table if not exists usage_left_out (association_id text primary key check (association_id ~ '^[a-z0-9][a-z0-9-]{1,60}$'), why text not null check (length(why) between 3 and 200));
-- 'demo': made-up use, to build and check the dashboards on. No app can claim it (log_usage).
alter table usage_sessions drop constraint if exists usage_sessions_env_check;
alter table usage_sessions add constraint usage_sessions_env_check check (env in ('production', 'staging', 'dev', 'demo'));
-- Records come in by time, so a few bytes for each block find the old ones.
alter table usage_events add column if not exists run uuid;        -- one go at something that is begun and ended (empty for everything else)
drop index if exists usage_events_at;
create index if not exists usage_events_at on usage_events using brin (at) with (pages_per_range = 16);

-- ===== What stays =====
create table if not exists usage_people (                         -- 13 months. A pseudonym, not anonymous
  month date not null check (extract(day from month) = 1), env text not null, association_id text not null default '', who uuid not null,
  active int not null, admin int not null, umpire int not null,   -- a bit for each day of the month, the 1st is 1
  phone int not null, tablet int not null, desktop int not null, installed int not null, in_browser int not null,
  screens bigint not null, kit int not null,                      -- which screens, systems and browsers at all that month (usage_words)
  primary key (association_id, env, month, who)
);
create table if not exists usage_sums (                           -- 24 months. Totals only: {"what": {"which": number}}
  association_id text not null default '', span text not null check (span in ('day', 'week', 'month', 'season', 'records')), env text not null, start date not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'), whole boolean not null default true, made_at timestamptz not null default now(),
  primary key (association_id, span, env, start)
);
alter table usage_sums alter column data set storage main;
alter table usage_sums set (toast_tuple_target = 256);            -- packed small also below the usual two kilobytes
do $$ declare t text; begin
  foreach t in array array['usage_left_out', 'usage_people', 'usage_sums'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
  end loop;
end $$;
-- Who uses a feature: in the association's own month from now on, and for each environment.
alter table usage_features add column if not exists env text not null default 'staging';
do $$ begin
  if (select array_length(conkey, 1) from pg_constraint where conrelid = 'public.usage_features'::regclass and contype = 'p') = 4 then
    alter table usage_features drop constraint usage_features_pkey; alter table usage_features add primary key (association_id, env, month, name, who); end if;
end $$;
alter table usage_features alter column env drop default;

-- The words behind the bits. New ones go at the end: a place that has been used never changes.
create or replace function usage_words(what text) returns text[] language sql immutable set search_path = ''
as $$ select case what when 'screens' then array['home', 'sign_in', 'allocate', 'past_allocations', 'round_availability', 'round_report', 'board', 'availabilities', 'match_reports', 'match_report', 'members', 'member', 'meetings',
    'check_in_sheet', 'meeting', 'check_in', 'settings', 'my_appointments', 'my_availability', 'my_statistics', 'edit_profile', 'my_profile', 'past_meeting', 'association', 'join', 'more', 'feedback', 'legal', 'other']
  when 'kit' then array['iOS', 'iPadOS', 'Android', 'Windows', 'macOS', 'ChromeOS', 'Linux', 'Other', 'Chrome', 'Safari', 'Edge', 'Firefox', 'Samsung Internet', 'Other browser'] end $$;
-- The bits of month m from one day to another.
create or replace function usage_bits(m date, f date, t date) returns int language sql immutable set search_path = ''
as $$ select case when greatest(f - m, 0) > least(t - m, 30) then 0 else (((1::bigint << (least(t - m, 30) - greatest(f - m, 0) + 1)) - 1) << greatest(f - m, 0))::int end $$;
-- Summer from September to March, winter from April to August.
create or replace function usage_season(d date) returns date language sql immutable set search_path = ''
as $$ select case when extract(month from d) between 4 and 8 then make_date(extract(year from d)::int, 4, 1) else make_date(extract(year from d)::int - (extract(month from d) < 4)::int, 9, 1) end $$;
create or replace function usage_end(span text, start date) returns date language sql immutable set search_path = ''        -- its last day
as $$ select case span when 'day' then start when 'week' then start + 6 when 'season' then (start + case when extract(month from start) = 4 then interval '5 months' else interval '7 months' end)::date - 1 else (start + interval '1 month')::date - 1 end $$;

-- People between two days, each counted once: over days, devices, roles and (for all of Square Ump) associations.
create or replace function usage_people_between(f date, t date, aid text, e text) returns jsonb language sql stable security definer set search_path = ''
as $$
  with p as (select x.who, sum(bit_count((x.active & b.b)::bit(32))) as days, bool_or(x.admin & b.b <> 0) as a, bool_or(x.umpire & b.b <> 0) as u, bool_or(x.phone & b.b <> 0) as ph, bool_or(x.tablet & b.b <> 0) as tb, bool_or(x.desktop & b.b <> 0) as dt,
      sum(bit_count((x.phone & b.b)::bit(32))) as phd, sum(bit_count((x.tablet & b.b)::bit(32))) as tbd, sum(bit_count((x.desktop & b.b)::bit(32))) as dtd,
      bool_or(x.installed & b.b <> 0) as ins, bool_or(x.in_browser & b.b <> 0) as br, bit_or(x.screens) as screens, bit_or(x.kit) as kit
    from public.usage_people x cross join lateral (select public.usage_bits(x.month, f, t) as b) b
   where x.association_id = aid and x.env = e and x.month between date_trunc('month', f)::date and t and x.active & b.b <> 0 group by x.who),
  v as (select 'people' as m, '' as d, count(*) as n from p
    union all select 'people_by_role', case when a and u then 'both' when a then 'admin' when u then 'umpire' else 'no role' end, count(*) from p group by 2
    -- Reach: everyone who used that kind of device at all, so together they can be more than everyone. Main: the one used on most days (phone, then
    -- desktop, when equal), so together they are everyone.
    union all select 'people_by_main_form', case when phd + tbd + dtd = 0 then 'not known' when phd >= dtd and phd >= tbd then 'phone' when dtd >= tbd then 'desktop' else 'tablet' end, count(*) from p group by 2
    union all select 'people_by_form', w.d, count(*) from p cross join lateral (values ('phone', ph), ('tablet', tb), ('desktop', dt)) w(d, is_so) where w.is_so group by 2
    union all select 'people_by_mode', w.d, count(*) from p cross join lateral (values ('installed', ins), ('browser', br)) w(d, is_so) where w.is_so group by 2
    union all select 'people_by_kinds_of_device', least(ph::int + tb::int + dt::int, 2)::text, count(*) from p where ph or tb or dt group by 2
    union all select 'people_by_days', case when days = 1 then '1' when days <= 3 then '2-3' when days <= 7 then '4-7' else '8+' end, count(*) from p group by 2
    union all select 'people_by_account', case when (c.created_at at time zone 'Australia/Sydney')::date >= f then 'new' else 'returning' end, count(*) from p join auth.users c on c.id = p.who group by 2
    union all select 'people_by_associations', least(q.n, 3)::text, count(*) from (select x.who, count(distinct x.association_id) as n from public.usage_people x join p on p.who = x.who where aid = '' and x.association_id <> '' and x.env = e
        and x.month between date_trunc('month', f)::date and t and x.active & public.usage_bits(x.month, f, t) <> 0 group by x.who) q group by 2
    -- Which screens and what kit are known for whole months only.
    union all select 'people_by_screen', w.d, count(*) from p cross join lateral (select z.d, z.i from unnest(public.usage_words('screens')) with ordinality z(d, i)) w where f = date_trunc('month', f)::date and t >= (date_trunc('month', t) + interval '1 month')::date - 1 and p.screens & (1::bigint << (w.i::int - 1)) <> 0 group by 2
    union all select case when w.i <= 8 then 'people_by_os' else 'people_by_browser' end, case when w.i = 14 then 'Other' else w.d end, count(*) from p cross join lateral (select z.d, z.i from unnest(public.usage_words('kit')) with ordinality z(d, i)) w
        where f = date_trunc('month', f)::date and t >= (date_trunc('month', t) + interval '1 month')::date - 1 and p.kit & (1 << (w.i::int - 1)) <> 0 group by 1, 2)
  select coalesce(jsonb_object_agg(m, dims), '{}') from (select m, jsonb_object_agg(d, n) as dims from v where m <> 'people' or n > 0 group by m) q $$;

-- Totals that can be added up, added up: of days into a month, of months into a season.
create or replace function usage_add_up(list jsonb[]) returns jsonb language sql immutable set search_path = ''
as $$ select coalesce(jsonb_object_agg(m, dims), '{}') from (select m, jsonb_object_agg(d, n) as dims from (
    select x.key as m, y.key as d, sum((y.value #>> '{}')::numeric) as n from unnest(list) l cross join lateral jsonb_each(l) x cross join lateral jsonb_each(x.value) y
     where x.key !~ '^people' and x.key !~ '_p(50|95)$' and x.key <> 'flow_seconds' group by 1, 2) q group by m) r $$;

-- One finished day, worked out again from the start each time (so running it twice changes nothing). '' is all of Square Ump, in Sydney's
-- days; an association has its own. Visits of the platform owner and of automated tests, and associations for trying things, are left out.
create or replace function roll_up_usage(d date) returns void language plpgsql security definer set search_path = '' set client_min_messages = 'warning'
as $$
declare a record; f timestamptz; u timestamptz; m date := date_trunc('month', d)::date; b int := 1 << (extract(day from d)::int - 1); doc jsonb;
begin
  drop table if exists pg_temp.near_events, pg_temp.day_events, pg_temp.day_flows, pg_temp.day_visits;
  create temp table near_events on commit drop as
    select e.*, s.who, s.env, s.form, s.mode, s.os, s.os_major, s.browser, s.browser_major, s.version, n.kind, n.flow from public.usage_events e
      join public.usage_sessions s on s.id = e.session_id and not s.internal join public.event_names n on n.name = e.name
     where e.at >= (d - 1)::timestamp at time zone 'Australia/Sydney' and e.at < (d + 2)::timestamp at time zone 'Australia/Sydney'
       and not exists (select 1 from public.usage_left_out z where z.association_id = e.association_id);
  create index on pg_temp.near_events (association_id);
  create index on pg_temp.near_events (session_id) where kind = 'done';      -- what was finished in one visit
  analyze pg_temp.near_events;                                               -- so the work grows with the records, not with their square
  create temp table day_events (like pg_temp.near_events) on commit drop;
  create temp table day_flows (flow text, secs numeric, aside boolean) on commit drop;
  create temp table day_visits (id uuid, who uuid, form text, mode text, at timestamptz) on commit drop;
  for a in select * from (select x.env, '' as id, 'Australia/Sydney' as zone from (select distinct env from pg_temp.near_events) x union all
           select x.env, x.association_id, public.assoc_zone(x.association_id) from (select distinct env, association_id from pg_temp.near_events where association_id is not null) x) q
           order by q.id = '' loop                                 -- all of them last: it counts people in more than one from what the others left
    f := d::timestamp at time zone coalesce(a.zone, 'Australia/Sydney'); u := (d + 1)::timestamp at time zone coalesce(a.zone, 'Australia/Sydney');
    truncate pg_temp.day_events, pg_temp.day_flows, pg_temp.day_visits;
    if a.id = '' then insert into pg_temp.day_events select * from pg_temp.near_events e where e.env = a.env and e.at >= f and e.at < u;
    else insert into pg_temp.day_events select * from pg_temp.near_events e where e.association_id = a.id and e.env = a.env and e.at >= f and e.at < u; end if;
    -- Active: someone who opened a screen, and a visit in which one was. An app that only started, or refreshed itself, is not. Everything below
    -- that is called people or visits is of these.
    insert into pg_temp.day_visits select e.session_id, min(e.who::text)::uuid, coalesce(min(e.form), 'not known'), coalesce(min(e.mode), 'not known'), min(e.at) from pg_temp.day_events e group by e.session_id having bool_or(e.kind = 'view');
    insert into public.usage_people as x (month, env, association_id, who, active, admin, umpire, phone, tablet, desktop, installed, in_browser, screens, kit)
      select m, a.env, a.id, e.who, b, b * coalesce(bool_or(e.role in ('admin', 'both')), false)::int, b * coalesce(bool_or(e.role in ('umpire', 'both')), false)::int,
          b * coalesce(bool_or(e.form = 'phone' and e.kind = 'view'), false)::int, b * coalesce(bool_or(e.form = 'tablet' and e.kind = 'view'), false)::int, b * coalesce(bool_or(e.form = 'desktop' and e.kind = 'view'), false)::int, b * coalesce(bool_or(e.mode = 'installed' and e.kind = 'view'), false)::int, b * coalesce(bool_or(e.mode = 'browser' and e.kind = 'view'), false)::int,
          coalesce(bit_or(1::bigint << (array_position(public.usage_words('screens'), e.screen) - 1)) filter (where e.kind = 'view'), 0),
          coalesce(bit_or(1 << (array_position((public.usage_words('kit'))[1:8], e.os) - 1)) filter (where e.kind = 'view'), 0) | coalesce(bit_or(1 << (7 + array_position((public.usage_words('kit'))[9:14], case e.browser when 'Other' then 'Other browser' else e.browser end))) filter (where e.kind = 'view'), 0)
        from pg_temp.day_events e group by e.who having count(*) filter (where e.kind = 'view') > 0
      on conflict (association_id, env, month, who) do update set active = x.active | excluded.active, admin = x.admin | excluded.admin, umpire = x.umpire | excluded.umpire, phone = x.phone | excluded.phone, tablet = x.tablet | excluded.tablet,
          desktop = x.desktop | excluded.desktop, installed = x.installed | excluded.installed, in_browser = x.in_browser | excluded.in_browser, screens = x.screens | excluded.screens, kit = x.kit | excluded.kit;
    -- Each go begun this day, and the first time it was finished, also when that was after midnight. By its number; without one (an app from before)
    -- by the visit, where only the first go can be told.
    insert into pg_temp.day_flows select b.flow, extract(epoch from (select greatest(min(e.at), b.at) from pg_temp.near_events e where e.env = a.env and e.flow = b.flow and e.kind = 'done' and e.session_id = b.session_id and (e.run = b.run or (b.run is null and e.run is null and e.at >= b.at)) having count(*) > 0) - b.at),
        b.run is not null and exists (select 1 from pg_temp.near_events e where e.run = b.run and e.session_id = b.session_id and e.kind = 'done' and e.flow is null)
      from (select e.flow, e.session_id, e.run, min(e.at) as at from pg_temp.day_events e where e.kind = 'start' group by 1, 2, 3) b;
    select jsonb_object_agg(q.metric, q.dims) into doc from (select z.metric, jsonb_object_agg(left(z.dim, 60), trim_scale(round(z.value::numeric, 1))) as dims from (
        select 'visits' as metric, '' as dim, count(*)::numeric as value from pg_temp.day_visits z
        union all select 'visits_by_form', z.form, count(*) from pg_temp.day_visits z group by z.form
        union all select 'visits_by_mode', z.mode, count(*) from pg_temp.day_visits z group by z.mode
        union all select 'visits_by_hour', to_char(z.at at time zone coalesce(a.zone, 'Australia/Sydney'), 'HH24'), count(*) from pg_temp.day_visits z group by 2
        union all select 'views', e.screen, count(*) from pg_temp.day_events e where e.kind = 'view' and e.screen is not null group by e.screen
        union all select 'moves', p.screen || ' > ' || p.nxt, count(*) from (select e.screen, lead(e.screen) over (partition by e.session_id order by e.at, e.id) as nxt from pg_temp.day_events e where e.kind = 'view') p where p.nxt is not null and p.screen is not null group by p.screen, p.nxt
        union all select 'first_screen', z.screen, count(*) from (select distinct on (e.session_id) e.screen from pg_temp.day_events e where e.kind = 'view' and e.screen is not null order by e.session_id, e.at, e.id) z group by z.screen
        union all select 'last_screen', z.screen, count(*) from (select distinct on (e.session_id) e.screen from pg_temp.day_events e where e.kind = 'view' and e.screen is not null order by e.session_id, e.at desc, e.id desc) z group by z.screen
        union all select 'done', e.name, count(*) from pg_temp.day_events e where e.kind = 'done' group by e.name
        union all select 'failed', concat_ws(' ', e.op, e.result), count(*) from pg_temp.day_events e where e.kind = 'failed' group by e.op, e.result
        union all select 'flow_started', w.flow, count(*) from pg_temp.day_flows w group by w.flow
        union all select 'flow_finished', w.flow, count(*) from pg_temp.day_flows w where w.secs is not null group by w.flow
        union all select 'flow_put_aside', w.flow, count(*) from pg_temp.day_flows w where w.secs is null and w.aside group by w.flow           -- saved for later, not given up
        union all select 'flow_seconds', w.flow, percentile_cont(0.5) within group (order by w.secs) from pg_temp.day_flows w where w.secs is not null group by w.flow
        union all select 'flow_time', w.flow || case when w.secs < 60 then ' <1 min' when w.secs < 300 then ' <5 min' when w.secs < 900 then ' <15 min' when w.secs < 1800 then ' <30 min' else ' 30 min+' end, count(*) from pg_temp.day_flows w where w.secs is not null group by 2
        union all select 'ms_p' || p.pc, e.name || coalesce(' ' || e.screen, ''), percentile_cont(p.pc / 100.0) within group (order by e.ms) from pg_temp.day_events e cross join (values (50), (95)) p(pc) where a.id = '' and e.ms is not null and e.kind in ('open', 'view') group by p.pc, e.name, e.screen
        union all select 'load_time', e.name || case when e.ms < 100 then ' <100' when e.ms < 250 then ' <250' when e.ms < 500 then ' <500' when e.ms < 1000 then ' <1000' when e.ms < 2500 then ' <2500' else ' 2500+' end, count(*) from pg_temp.day_events e where e.ms is not null and e.kind in ('open', 'view') group by 2
        union all select 'people_by_os', concat_ws(' ', e.os, e.os_major), count(distinct e.who) from pg_temp.day_events e where a.id = '' and e.kind = 'view' and e.os is not null group by e.os, e.os_major
        union all select 'people_by_browser', concat_ws(' ', e.browser, e.browser_major), count(distinct e.who) from pg_temp.day_events e where a.id = '' and e.kind = 'view' and e.browser is not null group by e.browser, e.browser_major
        union all select 'people_by_version', e.version, count(distinct e.who) from pg_temp.day_events e where a.id = '' and e.kind = 'view' and e.version is not null group by e.version
      ) z where z.value > 0 and z.dim is not null group by z.metric) q;
    if doc - 'visits' <> '{}' then
      insert into public.usage_sums as x (association_id, span, env, start, data) values (a.id, 'day', a.env, d, doc || (public.usage_people_between(d, d, a.id, a.env) - '{people_by_days}'::text[]
          - case when a.id = '' then array['people_by_kinds_of_device', 'people_by_main_form'] else array['people_by_kinds_of_device', 'people_by_main_form', 'people_by_associations'] end))
        on conflict (association_id, span, env, start) do update set data = excluded.data, whole = true, made_at = now();
    end if;
  end loop;
  drop table if exists pg_temp.near_events, pg_temp.day_events, pg_temp.day_flows, pg_temp.day_visits;
end $$;

-- The week, month and season that hold some days, from what is kept: people from usage_people, the rest from the days (a season: from its months).
create or replace function roll_up_periods(f date, t date) returns void language sql security definer set search_path = ''
as $$
  insert into public.usage_sums as x (association_id, span, env, start, data)
    select w.association_id, 'week', w.env, w.start, public.usage_people_between(w.start, w.start + 6, w.association_id, w.env) || jsonb_build_object('visits', jsonb_build_object('', w.visits))
      from (select y.association_id, y.env, date_trunc('week', y.start)::date as start, sum((y.data #>> '{visits,""}')::numeric) as visits from public.usage_sums y
             where y.span = 'day' and y.start between date_trunc('week', f)::date and date_trunc('week', t)::date + 6 group by 1, 2, 3) w
  on conflict (association_id, span, env, start) do update set data = excluded.data, made_at = now();
  insert into public.usage_sums as x (association_id, span, env, start, data)
    select w.association_id, 'month', w.env, w.start, public.usage_add_up(w.days) || public.usage_people_between(w.start, public.usage_end('month', w.start), w.association_id, w.env)
      from (select y.association_id, y.env, date_trunc('month', y.start)::date as start, array_agg(y.data || case when y.data ? 'visits_by_hour' then jsonb_build_object('visits_by_weekday_hour',
                (select jsonb_object_agg(to_char(y.start, 'ID') || ' ' || h.key, h.value) from jsonb_each(y.data -> 'visits_by_hour') h)) else '{}' end) as days, bool_and(y.whole) as whole
              from public.usage_sums y where y.span = 'day' and y.start between date_trunc('month', f)::date and public.usage_end('month', date_trunc('month', t)::date) group by 1, 2, 3) w
     where w.whole                                                -- a month whose days have been shortened is finished
  on conflict (association_id, span, env, start) do update set data = excluded.data, made_at = now();
  insert into public.usage_sums as x (association_id, span, env, start, data)
    select w.association_id, 'season', w.env, w.start, public.usage_add_up(w.months) || public.usage_people_between(w.start, public.usage_end('season', w.start), w.association_id, w.env)
      from (select y.association_id, y.env, public.usage_season(y.start) as start, array_agg(y.data) as months from public.usage_sums y
             where y.span = 'month' and y.start between public.usage_season(f) and public.usage_end('season', public.usage_season(t)) group by 1, 2, 3) w
  on conflict (association_id, span, env, start) do update set data = excluded.data, made_at = now() $$;

-- A month's uses of each feature, from the raw records of that month that are still there, in the association's own month. Only ever goes up,
-- so a month whose first days have gone keeps what was counted while they were here.
create or replace function roll_up_features(m date) returns void language sql security definer set search_path = ''
as $$
  insert into public.usage_features as x (month, association_id, env, who, name, times, days, admin, umpire)
  select m, g.aid, s.env, s.who, e.name, count(*), count(distinct (e.at at time zone g.zone)::date), coalesce(bool_or(e.role in ('admin', 'both')), false), coalesce(bool_or(e.role in ('umpire', 'both')), false)
    from public.usage_events e join public.usage_sessions s on s.id = e.session_id and not s.internal join public.event_names n on n.name = e.name and n.kind = 'done'
    cross join lateral (select '' as aid, 'Australia/Sydney' as zone union all select e.association_id, coalesce(public.assoc_zone(e.association_id), 'Australia/Sydney') where e.association_id is not null) g
   where e.at >= (m - 1)::timestamp at time zone 'Australia/Sydney' and e.at < (m + interval '1 month 1 day')::timestamp at time zone 'Australia/Sydney'
     and e.at >= m::timestamp at time zone g.zone and e.at < (m + interval '1 month')::timestamp at time zone g.zone and not exists (select 1 from public.usage_left_out z where z.association_id = e.association_id) group by g.aid, s.env, s.who, e.name
  on conflict (association_id, env, month, name, who) do update set times = greatest(x.times, excluded.times), days = greatest(x.days, excluded.days), admin = x.admin or excluded.admin, umpire = x.umpire or excluded.umpire $$;

-- Each association's month from the real records, not from what browsers said, and all of Square Ump's ('': people, each once): who could use a
-- feature, beside who did. Kept because it can't be worked out later: members and permissions change, a plan is otherwise only in the history.
create or replace function snapshot_associations() returns void language sql security definer set search_path = ''
as $$
  insert into public.usage_sums as x (association_id, span, env, start, data)
  select a.id, 'records', 'records', date_trunc('month', public.assoc_today(a.id))::date, jsonb_build_object('plan', jsonb_build_object(a.plan, 1), 'admins', jsonb_build_object('', (select count(*) from public.officers o where o.association_id = a.id)),
      'can', (select jsonb_object_agg(k, (select count(*) from public.officers o where o.association_id = a.id and (o.perms is null or k = any (o.perms)))) from unnest(array['allocate', 'publish', 'availability', 'members', 'reports', 'meetings']) k),
      'members', jsonb_build_object('', (select count(*) from public.memberships m where m.association_id = a.id and public.on_members_list(m))),
      'members_signed_in', jsonb_build_object('', (select count(*) from public.memberships m where m.association_id = a.id and public.on_members_list(m) and exists (select 1 from auth.users u where lower(u.email) = m.email and u.last_sign_in_at is not null))),
      'members_under_18', jsonb_build_object('', (select count(*) from public.memberships m where m.association_id = a.id and public.on_members_list(m) and public.known_minor(m.email))),
      'members_age_not_known', jsonb_build_object('', (select count(*) from public.memberships m left join public.people p on p.email = m.email where m.association_id = a.id and public.on_members_list(m) and p.dob is null)),
      'rounds_published', jsonb_build_object('', (select count(*) from public.rounds r where r.association_id = a.id and r.published and date_trunc('month', r.start_date) = date_trunc('month', public.assoc_today(a.id)::timestamp))),
      'activated', jsonb_build_object('', (select (count(*) > 0)::int from public.rounds r where r.association_id = a.id and (r.published or r.data ? 'publishedAt'))))
    from public.associations a where not exists (select 1 from public.usage_left_out z where z.association_id = a.id)
  union all select '', 'records', 'records', date_trunc('month', now() at time zone 'Australia/Sydney')::date, jsonb_build_object('associations', jsonb_build_object('', (select count(*) from public.associations a where not exists (select 1 from public.usage_left_out z where z.association_id = a.id))),
      'admins', jsonb_build_object('', (select count(distinct o.email) from public.officers o where not exists (select 1 from public.usage_left_out z where z.association_id = o.association_id))),
      'members', jsonb_build_object('', (select count(distinct m.email) from public.memberships m where public.on_members_list(m) and not exists (select 1 from public.usage_left_out z where z.association_id = m.association_id))),
      'can', (select jsonb_object_agg(k, (select count(distinct o.email) from public.officers o where (o.perms is null or k = any (o.perms)) and not exists (select 1 from public.usage_left_out z where z.association_id = o.association_id))) from unnest(array['allocate', 'publish', 'availability', 'members', 'reports', 'meetings']) k))
  on conflict (association_id, span, env, start) do update set data = excluded.data, made_at = now() $$;

-- The nightly job. A raw day is let go when it is 30 days old AND has been added up. One that can't be added up is tried again every night for a
-- week more, then let go all the same: how many records went uncounted is kept (job_lost), and that day says so for good.
create or replace function tidy_usage() returns text language plpgsql security definer set search_path = '' set client_min_messages = 'warning'
as $$
declare d date; today date := (now() at time zone 'Australia/Sydney')::date; e bigint; s bigint; x bigint; g bigint; added int := 0; first_kept timestamptz; wrong int := 0; since date; began timestamptz := clock_timestamp();
begin
  perform pg_advisory_xact_lock(hashtext('tidy_usage'));
  for d in select q.day::date from generate_series(least(today - 31, coalesce((select (min(v.at) at time zone 'Australia/Sydney')::date from public.usage_events v), today)), today - 1, interval '1 day') q(day) order by 1 loop
    continue when d < today - 2 and exists (select 1 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_added_up' and z.day = d);      -- the last two are done again: other time zones finish later, and an app without signal sends up to a day late
    -- After an outage of weeks: a minute's work a night, oldest first. More could run into the database's own time limit, which undoes the whole night.
    exit when added > 0 and clock_timestamp() > began + coalesce(nullif(current_setting('square_ump.job_time', true), ''), '60 s')::interval;
    begin
      perform public.roll_up_usage(d); added := added + 1; since := least(since, d);
      insert into public.usage_metrics (day, metric, value) values (d, 'job_added_up', (select count(*) from public.usage_events v where v.at >= d::timestamp at time zone 'Australia/Sydney' and v.at < (d + 1)::timestamp at time zone 'Australia/Sydney'))
        on conflict (association_id, metric, day, dim) do update set value = excluded.value, made_at = now();
      delete from public.usage_metrics z where z.association_id = '' and z.metric = 'job_failed' and z.day = d and z.dim like 'day %';
    exception when others then wrong := wrong + 1;                 -- tried again tomorrow, with the kind of fault kept where the job's own figures are
      insert into public.usage_metrics (day, metric, dim, value) values (d, 'job_failed', 'day ' || sqlstate, 1) on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + 1, made_at = now();
    end;
  end loop;
  begin
    -- After a night on which this part failed, everything since what that night had to do.
    since := least(since, (select min(z.day) - 38 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_failed' and z.dim like 'month %'));
    if since is not null then
      perform public.roll_up_periods(since, today - 1);
      for d in select q.m::date from generate_series(date_trunc('month', since), date_trunc('month', today - 1), interval '1 month') q(m) loop perform public.roll_up_features(d); end loop;
    end if;
    perform public.snapshot_associations();
    -- An association's day, once its month can't change any more: its main totals. The rest is in the month.
    update public.usage_sums z set whole = false, data = (select coalesce(jsonb_object_agg(k.key, k.value), '{}') from jsonb_each(z.data) k where k.key in ('people', 'people_by_role', 'visits', 'done', 'failed', 'flow_started', 'flow_finished', 'flow_put_aside'))
     where z.span = 'day' and z.association_id <> '' and z.whole and z.start < today - 70 and exists (select 1 from public.usage_sums y where y.association_id = z.association_id and y.span = 'month' and y.env = z.env and y.start = date_trunc('month', z.start)::date);
    delete from public.usage_metrics z where z.association_id = '' and z.metric = 'job_failed' and z.dim like 'month %';
  exception when others then wrong := wrong + 1;
    insert into public.usage_metrics (day, metric, dim, value) values (today, 'job_failed', 'month ' || sqlstate, 1) on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + 1, made_at = now();
  end;
  first_kept := (today - 30)::timestamp at time zone 'Australia/Sydney';
  insert into public.usage_metrics (day, metric, value) select (v.at at time zone 'Australia/Sydney')::date, 'job_lost', count(*) from public.usage_events v where v.at < first_kept - interval '7 days'
      and not exists (select 1 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_added_up' and z.day = (v.at at time zone 'Australia/Sydney')::date) group by 1
    on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + excluded.value, made_at = now();
  delete from public.usage_events v where v.at < first_kept
     and (v.at < first_kept - interval '7 days' or exists (select 1 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_added_up' and z.day = (v.at at time zone 'Australia/Sydney')::date)); get diagnostics e = row_count;
  delete from public.error_samples v where v.at < now() - interval '30 days'; get diagnostics x = row_count;
  delete from public.usage_sessions v where v.last_at < first_kept and not exists (select 1 from public.usage_events k where k.session_id = v.id); get diagnostics s = row_count;
  delete from public.feedback_diagnostics v where v.at < now() - interval '30 days';
  delete from public.error_groups v where v.last_seen < now() - interval '400 days'; get diagnostics g = row_count;
  -- Someone whose account is gone, or an association that is: nothing about its people stays. Totals name nobody.
  if exists (select 1 from auth.users) then
    delete from public.usage_sessions v where not exists (select 1 from auth.users u where u.id = v.who);
    delete from public.usage_days v where not exists (select 1 from auth.users u where u.id = v.who);
    delete from public.usage_people v where not exists (select 1 from auth.users u where u.id = v.who);
    delete from public.usage_features v where not exists (select 1 from auth.users u where u.id = v.who);
  end if;
  delete from public.usage_days v where v.association_id <> '' and not exists (select 1 from public.associations a where a.id = v.association_id);
  delete from public.usage_people v where v.association_id <> '' and not exists (select 1 from public.associations a where a.id = v.association_id);
  delete from public.usage_features v where v.association_id <> '' and not exists (select 1 from public.associations a where a.id = v.association_id);
  -- Someone we learn is under 18 after all: what they did goes, what went wrong stays its 30 days.
  delete from public.usage_events v using public.usage_sessions w, auth.users c, public.people p where w.id = v.session_id and c.id = w.who and p.email = lower(c.email) and p.dob > (today - interval '18 years')::date and v.name <> 'operation_failed';
  delete from public.usage_people v using auth.users c, public.people p where c.id = v.who and p.email = lower(c.email) and p.dob > (today - interval '18 years')::date;
  delete from public.usage_features v using auth.users c, public.people p where c.id = v.who and p.email = lower(c.email) and p.dob > (today - interval '18 years')::date;
  delete from public.usage_days v using auth.users c, public.people p where c.id = v.who and p.email = lower(c.email) and p.dob > (today - interval '18 years')::date;
  delete from public.usage_days v where v.day < (today - interval '13 months')::date;
  delete from public.usage_people v where v.month < date_trunc('month', today - interval '13 months')::date;
  delete from public.usage_features v where v.month < date_trunc('month', today - interval '13 months')::date;
  delete from public.usage_sums v where public.usage_end(v.span, v.start) < (today - interval '24 months')::date;
  delete from public.usage_metrics v where v.day < (today - interval '24 months')::date;
  insert into public.usage_metrics (day, metric, dim, value) values (today, 'job_removed', 'events', e), (today, 'job_removed', 'visits', s), (today, 'job_removed', 'fault samples', x), (today, 'job_removed', 'fault groups', g)
    on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + excluded.value, made_at = now();
  return added || ' days added up, ' || e || ' records removed, ' || wrong || ' failed';
end $$;

-- ===== Reading the totals =====
-- What each day's figures are worth: 'ok'; 'nothing' (added up, and there was nothing); 'failed' (tried again tonight); 'lost' (never added up,
-- and the records are gone); 'not run'; 'before' the first night there was a job.
create or replace function usage_coverage(from_day date, to_day date) returns table (day date, state text) language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_platform_admin() then raise exception 'Only Oxley Tech can do that.' using errcode = '42501'; end if;
  if to_day - from_day not between 0 and 1100 then raise exception 'Up to three years at a time.' using errcode = 'check_violation'; end if;
  return query with j as (select z.day as jd, max(z.value) filter (where z.metric = 'job_added_up') as added, bool_or(z.metric = 'job_failed' and z.dim like 'day %') as bad, bool_or(z.metric = 'job_lost') as gone
      from public.usage_metrics z where z.association_id = '' and z.metric in ('job_added_up', 'job_failed', 'job_lost') group by z.day), b as (select min(j.jd) as f from j)
    select q.q::date, case when j.gone then 'lost' when j.added is not null then case when j.added = 0 then 'nothing' else 'ok' end when j.bad then 'failed' when b.f is null or q.q::date < b.f then 'before' when q.q::date >= (now() at time zone 'Australia/Sydney')::date then 'to come' else 'not run' end
      from generate_series(from_day, to_day, interval '1 day') q(q) cross join b left join j on j.jd = q.q::date order by 1;
end $$;

drop function if exists usage_totals(date, date, text);
-- Totals of whole days, weeks, months or seasons only, so no choice of dates can single anyone out. few: too few people to say. state: 'ok', 'so far'
-- (not over yet) or 'gaps' (a day of it is missing: usage_coverage says which): never shown as the whole.
create or replace function usage_totals(from_day date, to_day date, aid text default '', p_span text default 'day', p_env text default 'production') returns table (day date, metric text, dim text, value numeric, few boolean, state text)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare a text := coalesce(aid, ''); today date := (now() at time zone 'Australia/Sydney')::date;
begin
  if not public.is_platform_admin() then raise exception 'Only Oxley Tech can do that.' using errcode = '42501'; end if;
  if to_day - from_day not between 0 and 1100 then raise exception 'Up to three years at a time.' using errcode = 'check_violation'; end if;
  return query with c as materialized (select * from public.usage_coverage(from_day, least(greatest(public.usage_end(p_span, to_day), to_day), from_day + 1100))),
    docs as (select z.start, z.data, case when exists (select 1 from c where c.day between z.start and public.usage_end(p_span, z.start) and c.state in ('failed', 'lost', 'not run', 'before')) then 'gaps' when public.usage_end(p_span, z.start) >= today then 'so far' else 'ok' end as state
              from public.usage_sums z where z.association_id = a and z.span = p_span and z.env = case p_span when 'records' then 'records' else p_env end and z.start between from_day and to_day),
    x as (select z.start as day, m.key as metric, v.key as dim, (v.value #>> '{}')::numeric as value, m.key ~ '^people' as people, z.state from docs z cross join lateral jsonb_each(z.data) m cross join lateral jsonb_each(m.value) v),
    small as (select x.day, x.metric from x where x.people and x.value between 1 and 4 group by 1, 2),
    -- Too few people in all: nothing else of that period says anything either.
    quiet as (select z.start as day from docs z where p_span <> 'records' and coalesce((z.data #>> '{people,""}')::numeric, 0) < 5),
    -- One association kept back could be worked out from all of them less the others: then the smallest of the others is kept back too.
    beside as (select q.start as day from (select y.start, y.association_id, coalesce((y.data #>> '{people,""}')::numeric, 0) as n, sum(case when coalesce((y.data #>> '{people,""}')::numeric, 0) between 1 and 4 then 1 else 0 end) over (partition by y.start) as hidden,
          row_number() over (partition by y.start order by (coalesce((y.data #>> '{people,""}')::numeric, 0) < 5), coalesce((y.data #>> '{people,""}')::numeric, 0), y.association_id) as place
        from public.usage_sums y where a <> '' and p_span <> 'records' and y.association_id <> '' and y.span = p_span and y.env = p_env and y.start between from_day and to_day) q where q.association_id = a and q.hidden = 1 and q.place = 1 and q.n >= 5)
  select x.day, x.metric, x.dim, case when hide.it then null else x.value end, hide.it, x.state from x
    cross join lateral (select (x.people and x.value between 1 and 4) or (x.metric like 'people\_by\_%' and exists (select 1 from small s where s.day = x.day and s.metric = x.metric) and x.value = (select min(y.value) from x y where y.day = x.day and y.metric = x.metric and y.value >= 5))
      or exists (select 1 from quiet q where q.day = x.day) or exists (select 1 from beside b where b.day = x.day)
      -- One or a few of something in one association is one or a few people.
      or (a <> '' and p_span <> 'records' and x.metric in ('done', 'failed', 'flow_started', 'flow_finished', 'flow_put_aside', 'flow_time', 'visits_by_form', 'visits_by_mode', 'moves', 'first_screen', 'last_screen', 'views') and x.value < 5)
      or (a <> '' and p_span <> 'records' and x.metric = 'flow_seconds' and coalesce((select y.value from x y where y.day = x.day and y.metric = 'flow_finished' and y.dim = x.dim), 0) < 5) as it) hide
   order by x.day, x.metric, x.dim limit 50000;
end $$;

-- Who used a feature beside who could: people of one month, for each feature. Not the names, and not fewer than 5.
create or replace function usage_adoption(p_month date, aid text default '', p_env text default 'production') returns table (feature text, people bigint, came_back bigint, few boolean) language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_platform_admin() then raise exception 'Only Oxley Tech can do that.' using errcode = '42501'; end if;
  return query select q.name, case when q.n < 5 then null else q.n end, case when q.n < 5 or q.again < 5 or q.n - q.again between 1 and 4 then null else q.again end, q.n < 5 from (
    select f.name, count(*) as n, count(*) filter (where exists (select 1 from public.usage_features g where g.association_id = f.association_id and g.env = f.env and g.name = f.name and g.who = f.who and g.month = (f.month - interval '1 month')::date)) as again
      from public.usage_features f where f.month = date_trunc('month', p_month)::date and f.association_id = coalesce(aid, '') and f.env = p_env group by f.name) q order by 1;
end $$;

-- ===== The counts from before (events, 0015) =====
-- They go on while the usage switch is off, exactly as they did, for whoever is counted at all. Not counted: someone known to be under 18, and on a
-- test database anyone but its test accounts. Left out without an error: nobody's save waits for a count.
create or replace function count_or_not() returns trigger language plpgsql security definer set search_path = ''
as $$ declare mail text := public.jwt_email(); begin
  if public.known_minor(mail) or (public.usage_place() = 'staging' and not (mail ~ '@thirdumpire\.test$' or public.is_platform_admin())) then return null; end if; return new; end $$;
revoke execute on function count_or_not() from public, anon, authenticated;
drop trigger if exists count_or_not on events;
create trigger count_or_not before insert on events for each row execute function count_or_not();

-- ===== The one way in, and looking into a report: as before, with the rules above =====
create or replace function log_usage(visit jsonb, items jsonb) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); mail text := public.jwt_email(); sid uuid := public.usage_id(visit -> 'id'); e_on boolean := public.telemetry_on('errors'); u_on boolean := public.telemetry_on('usage');
  s public.usage_sessions; it jsonb; aid text; known text; r text; t timestamptz; n int := 0; lost int := coalesce(public.usage_int(visit -> 'dropped', 0, 10000), 0);
  roles jsonb := '{}'; place text := public.usage_place(); young boolean := false; f text; k text; sev text; many int; today int;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  -- A test database keeps only the dedicated test accounts and the platform owner: whoever else looks around there is not recorded.
  if place = 'staging' and not (mail ~ '@thirdumpire\.test$' or public.is_platform_admin()) then return jsonb_build_object('errors', false, 'usage', false, 'out', true); end if;
  -- Someone known to be under 18: what goes wrong for them, never what they do.
  if u_on then young := public.known_minor(mail); u_on := not young; end if;
  if not e_on and not u_on then return jsonb_build_object('errors', false, 'usage', false) || case when young then '{"out":true}'::jsonb else '{}' end; end if;
  if sid is null or jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) > 50 or octet_length(items::text) > 60000 then
    raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('usage:' || me));
  -- Far above real use: 60 visits and 3,000 records a day for one account. Past it nothing is kept, and nobody is told: it is not their save.
  select coalesce(sum(x.events), 0), count(*) into today, many from public.usage_sessions x where x.who = me and x.started_at > now() - interval '24 hours';
  if today >= 3000 then return jsonb_build_object('errors', false, 'usage', false); end if;
  select * into s from public.usage_sessions x where x.id = sid;
  if s.id is null then
    if many >= 60 then return jsonb_build_object('errors', false, 'usage', false); end if;
    insert into public.usage_sessions (id, who, internal, schema, env, version, form, mode, os, os_major, browser, browser_major, size, orientation)
    values (sid, me, public.is_platform_admin() or mail ~ '@thirdumpire\.test$', coalesce(public.usage_int(visit -> 'schema', 1, 999), 1),
      public.usage_env(public.usage_text(visit -> 'env', '^(production|staging|dev)$'), place), public.usage_text(visit -> 'version', '^[0-9a-f]{7}$'),
      public.usage_text(visit -> 'form', '^(phone|tablet|desktop)$'), public.usage_text(visit -> 'mode', '^(browser|installed)$'),
      public.usage_text(visit -> 'os', '^(iOS|iPadOS|Android|Windows|macOS|ChromeOS|Linux|Other)$'), public.usage_int(visit -> 'osMajor', 1, 999),
      public.usage_text(visit -> 'browser', '^(Chrome|Safari|Edge|Firefox|Samsung Internet|Other)$'), public.usage_int(visit -> 'browserMajor', 1, 9999),
      public.usage_text(visit -> 'size', '^(xs|sm|md|lg|xl)$'), public.usage_text(visit -> 'orientation', '^(portrait|landscape)$'))
    on conflict (id) do nothing returning * into s;
  end if;
  if s.id is null or s.who <> me then raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;      -- someone else's visit
  s.version := coalesce(public.usage_text(visit -> 'version', '^[0-9a-f]{7}$'), s.version);      -- a visit goes on over a release: what is sent now ran on this one

  for it in select * from jsonb_array_elements(items) limit greatest(0, 3000 - today) loop
    -- An association they have no place in is not kept beside what they did; nor is one that does not exist.
    aid := public.usage_text(it -> 'aid', '^[a-z0-9][a-z0-9-]{1,60}$');
    if aid is not null and not roles ? aid then
      select case when o and m then 'both' when o then 'admin' when m then 'umpire' else 'none' end into r from (select
        exists (select 1 from public.officers x where x.association_id = aid and x.email = mail and mail <> '') as o,
        exists (select 1 from public.memberships x where x.association_id = aid and x.email = mail and mail <> '') as m) q;
      roles := roles || jsonb_build_object(aid, r);
    end if;
    if aid is not null and roles ->> aid = 'none' then aid := null; end if;
    t := now() - make_interval(secs => coalesce(public.usage_int(it -> 'ago', 0, 86400), 0));

    if public.usage_text(it -> 'name', '^[a-z_]{2,40}$') is not null and (case when it ->> 'name' = 'operation_failed' then e_on else u_on end) then
      select x.name into known from public.event_names x where x.name = it ->> 'name';
      if known is null or public.usage_id(it -> 'id') is null then lost := lost + 1; continue; end if;
      insert into public.usage_events (id, at, session_id, name, association_id, role, screen, result, op, op_id, ms, run)
      values (public.usage_id(it -> 'id'), t, sid, known, aid, case when aid is not null then roles ->> aid end, public.usage_text(it -> 'screen', '^[a-z_]{2,24}$'),
        public.usage_text(it -> 'result', '^(ok|nothing|refused|invalid|network|unknown|failed|stopped)$'), public.usage_text(it -> 'op', '^[A-Za-z]{2,40}$'),
        public.usage_id(it -> 'opId'), public.usage_int(it -> 'ms', 0, 600000), public.usage_id(it -> 'run'))
      on conflict (id) do nothing;
      n := n + 1;
    elsif public.usage_text(it -> 'fault', '^(uncaught|rejection|start|caught|save|read|worker)$') is not null and e_on and public.usage_id(it -> 'id') is not null then
      continue when exists (select 1 from public.error_samples x where x.id = public.usage_id(it -> 'id'));                      -- sent twice
      k := it ->> 'fault'; many := coalesce(public.usage_int(it -> 'times', 1, 1000), 1); n := n + 1;
      sev := coalesce(public.usage_text(it -> 'severity', '^(error|warning|info)$'), 'error');
      -- The same fault in the next version is the same group: the line is in the sample, not in what makes the group.
      f := md5(concat_ws('|', k, public.usage_text(it -> 'error', '^[A-Za-z]{2,40}$'), public.usage_text(it -> 'code', '^[A-Za-z0-9_]{2,20}$'), public.usage_text(it -> 'op', '^[A-Za-z]{2,40}$'), public.usage_text(it -> 'place', '^[\w.$<>-]{1,80}(:[\w.$<> -]{0,80})?$')));
      insert into public.error_groups as g (fingerprint, env, kind, severity, name, code, op, place, screen, first_version, last_version, versions, times)
      values (f, s.env, k, sev, public.usage_text(it -> 'error', '^[A-Za-z]{2,40}$'), public.usage_text(it -> 'code', '^[A-Za-z0-9_]{2,20}$'), public.usage_text(it -> 'op', '^[A-Za-z]{2,40}$'),
        public.usage_text(it -> 'place', '^[\w.$<>-]{1,80}(:[\w.$<> -]{0,80})?$'), public.usage_text(it -> 'screen', '^[a-z_]{2,24}$'), s.version, s.version, array_remove(array[s.version], null), many)
      on conflict (env, fingerprint) do update set last_seen = now(), last_version = coalesce(excluded.last_version, g.last_version), times = g.times + many,
        versions = case when excluded.last_version is null or excluded.last_version = any (g.versions) then g.versions else (array[excluded.last_version] || g.versions)[1:10] end;
      -- 20 of one fault a day are enough to look into; the group goes on counting.
      if (select count(*) from public.error_samples x where x.env = s.env and x.fingerprint = f and x.at > now() - interval '24 hours') < 20 then
        insert into public.error_samples (id, at, env, fingerprint, session_id, association_id, screen, version, op_id, stack, times)
        values (public.usage_id(it -> 'id'), t, s.env, f, sid, aid, public.usage_text(it -> 'screen', '^[a-z_]{2,24}$'), s.version, public.usage_id(it -> 'opId'),
          public.usage_text(it -> 'stack', '^([\w.$<>-]{1,60}\.js:[0-9]{1,7}:[0-9]{1,7}( [\w.$<> -]{1,80})?\n?){1,8}$'), many);
      end if;
    else lost := lost + 1; end if;
  end loop;
  update public.usage_sessions x set last_at = now(), version = s.version, events = x.events + n, dropped = x.dropped + lost where x.id = sid;
  return jsonb_build_object('errors', e_on, 'usage', u_on) || case when young then '{"out":true}'::jsonb else '{}' end;
end $$;

create or replace function support_report(p_ref text, p_reason text) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare f public.feedback; d public.feedback_diagnostics;
begin
  if not public.is_platform_admin() then raise exception 'Only Oxley Tech can do that.' using errcode = '42501'; end if;
  select * into f from public.feedback x where x.ref = upper(btrim(p_ref));
  if f.id is null then raise exception 'There is no report with that reference.' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 3 and 200 then raise exception 'Say why, in 3 to 200 letters: a ticket number is best.' using errcode = 'check_violation'; end if;
  if f.association_id is not null then perform public.owner_access(f.association_id, 'support', p_reason);
  else perform public.note_action(null, 'ACCESS', 'feedback', f.id::text, jsonb_build_object('outcome', 'opened', 'category', 'support', 'reason', btrim(p_reason))); end if;
  select * into d from public.feedback_diagnostics x where x.feedback_id = f.id;
  return jsonb_build_object('ref', f.ref, 'at', f.at, 'details', d.data, 'faults', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at', e.at, 'kind', g.kind, 'severity', g.severity, 'error', g.name, 'code', g.code,
      'op', g.op, 'op_id', e.op_id, 'screen', e.screen, 'stack', e.stack, 'times', e.times, 'seen', g.times, 'first_seen', g.first_seen, 'first_version', g.first_version, 'versions', g.versions)) order by e.at)
      from public.error_samples e join public.error_groups g on g.env = e.env and g.fingerprint = e.fingerprint where e.session_id = d.session_id), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(q.one order by q.op_id, q.table_name, q.action) from (
      select l.op_id, l.table_name, l.action, jsonb_build_object('op_id', l.op_id, 'table', l.table_name, 'action', l.action, 'rows', count(*), 'at', min(l.at)) as one
        from public.audit_log l where l.actor = f.email and l.association_id is not distinct from f.association_id
         and l.op_id in (select public.usage_id(x -> 'op') from jsonb_array_elements(coalesce(d.data -> 'trail', '[]'::jsonb)) x) group by 1, 2, 3) q), '[]'::jsonb),
    -- What the history can't tell. Changes of theirs around then without a number (an older app, or a service that takes none); how far back
    -- the history goes; and when their own answers and details, and the association's logo, were last kept: times only, from the records themselves.
    'unnumbered', (select count(*) from public.audit_log l where l.actor = f.email and l.association_id is not distinct from f.association_id and l.op_id is null and l.action <> 'ACCESS' and l.at between f.at - interval '1 hour' and f.at),
    'history_from', (select min(l.at) from public.audit_log l),
    'last_kept', jsonb_strip_nulls(jsonb_build_object(
      'saveAvailability', (select max(v.updated_at) from public.availability v where v.association_id = f.association_id and v.email = f.email),
      'saveProfile', (select v.updated_at from public.people v where v.email = f.email),
      'uploadLogo', (select max(o.created_at) from storage.objects o where o.bucket_id = 'association-logos' and f.association_id is not null and o.name like f.association_id || '/%'))));
end $$;

revoke execute on function log_usage(jsonb, jsonb), support_report(text, text), usage_words(text), usage_bits(date, date, date), usage_season(date), usage_end(text, date), usage_people_between(date, date, text, text), usage_add_up(jsonb[]),
  roll_up_usage(date), roll_up_periods(date, date), roll_up_features(date), snapshot_associations(), tidy_usage(), usage_coverage(date, date), usage_totals(date, date, text, text, text), usage_adoption(date, text, text) from public, anon, authenticated;
grant execute on function log_usage(jsonb, jsonb), support_report(text, text), usage_coverage(date, date), usage_totals(date, date, text, text, text), usage_adoption(date, text, text) to authenticated;
