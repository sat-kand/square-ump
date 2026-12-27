-- How Square Ump is used and what goes wrong in it, kept in our own database (docs/TELEMETRY.md). Run it before the app's release: the
-- app that is live does not know these tables, and nothing is written in them until a switch is turned on. Safe to run more than once.
--
-- Three switches, all OFF here. Each works without the others and takes effect at once, also in open apps. On production they need the
-- Privacy Policy to say so first:
--   update feature_flags set enabled_by_default = true where key = 'telemetry_errors';        -- faults and failed saves
--   update feature_flags set enabled_by_default = true where key = 'telemetry_usage';         -- visits, screens, steps
--   update feature_flags set enabled_by_default = true where key = 'telemetry_diagnostics';   -- the tick box on a bug report
insert into feature_flags (key, description, enabled_by_default) values
  ('telemetry_errors', 'Records faults and failed saves, without what anyone typed', false),
  ('telemetry_usage', 'Records visits, screens and steps, by account number', false),
  ('telemetry_diagnostics', 'Offers to attach technical details to a bug report', false)
on conflict (key) do nothing;

create or replace function telemetry_on(what text) returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select f.enabled_by_default from public.feature_flags f where f.key = 'telemetry_' || what), false) $$;
revoke execute on function telemetry_on(text) from public, anon, authenticated;

-- ===== What may be recorded: a name that is not here is not kept =====
create table if not exists event_names (
  name  text primary key check (name ~ '^[a-z_]{2,40}$'),
  kind  text not null check (kind in ('open', 'view', 'start', 'done', 'failed')),
  flow  text check (flow ~ '^[a-z_]{2,20}$'),                     -- start and done of one flow make a funnel
  since smallint not null default 1,                              -- the version of the list (usage_sessions.schema) it came with
  about text not null
);
insert into event_names (name, kind, flow, about) values
  ('app_open', 'open', null, 'The app was opened, or came back after 30 minutes'),
  ('screen_viewed', 'view', null, 'A screen was shown because the person went there'),
  ('operation_failed', 'failed', null, 'Something they asked for was not done, and why in one word'),
  ('app_installed', 'done', null, 'The browser said the app was installed'),
  ('join_requested', 'done', 'join', 'Asked to join an association'), ('invite_accepted', 'done', 'invite', 'Accepted an invitation'), ('invite_declined', 'done', null, 'Declined an invitation'),
  ('association_left', 'done', null, 'Left an association'), ('association_created', 'done', null, 'An association was set up'),
  ('availability_started', 'start', 'availability', 'Changed a first answer'), ('availability_saved', 'done', 'availability', 'Saved answers'),
  ('pulled_out', 'done', null, 'Pulled out of a published game'),
  ('board_started', 'start', 'board', 'Changed a first place on a board'), ('board_saved', 'done', null, 'Saved a board for review'), ('round_published', 'done', 'board', 'Published a round'),
  ('report_started', 'start', 'report', 'Gave a first answer in a match report'), ('report_sent', 'done', 'report', 'Sent a match report'),
  ('import_started', 'start', 'import', 'An import began'), ('import_finished', 'done', 'import', 'An import ended'),
  ('meeting_started', 'start', 'meeting', 'Opened the form for a new meeting'), ('meeting_called', 'done', 'meeting', 'Called a meeting'),
  ('meeting_check_in', 'done', null, 'Checked in to a meeting'), ('meeting_join_online', 'done', null, 'Joined a meeting online'),
  ('minutes_saved', 'done', null, 'Saved minutes'), ('minutes_published', 'done', null, 'Published minutes')
on conflict (name) do update set kind = excluded.kind, flow = excluded.flow, about = excluded.about;

-- ===== Raw records, 30 days. Nobody reads them through the app, the platform owner included =====
create table if not exists usage_sessions (
  id           uuid primary key,                                  -- made by the app, for one tab; belongs to who began it
  who          uuid not null,                                     -- the account number: a pseudonym, not anonymous
  internal     boolean not null default false,                    -- the platform owner's own, or an automated test: never counted
  started_at   timestamptz not null default now(),
  last_at      timestamptz not null default now(),
  schema       smallint not null,
  env          text not null check (env in ('production', 'staging', 'dev')),
  version      text check (version ~ '^[0-9a-f]{7}$'),
  form         text check (form in ('phone', 'tablet', 'desktop')),
  mode         text check (mode in ('browser', 'installed')),
  os           text check (os in ('iOS', 'iPadOS', 'Android', 'Windows', 'macOS', 'ChromeOS', 'Linux', 'Other')),
  os_major     smallint check (os_major between 1 and 999),
  browser      text check (browser in ('Chrome', 'Safari', 'Edge', 'Firefox', 'Samsung Internet', 'Other')),
  browser_major smallint check (browser_major between 1 and 9999),
  size         text check (size in ('xs', 'sm', 'md', 'lg', 'xl')),
  orientation  text check (orientation in ('portrait', 'landscape')),
  events       integer not null default 0,
  dropped      integer not null default 0                         -- what the app or the database left out: how complete this is
);
create index if not exists usage_sessions_who on usage_sessions (who, started_at desc);
create index if not exists usage_sessions_last on usage_sessions (last_at);

create table if not exists usage_events (
  id             uuid primary key,                                -- made by the app: the same one sent twice is kept once
  at             timestamptz not null,                            -- the database's time, less how long the app held it (10 minutes at most)
  session_id     uuid not null references usage_sessions(id) on delete cascade,
  name           text not null references event_names(name),
  association_id text,
  role           text check (role in ('admin', 'umpire', 'both', 'none')),        -- there, then: the database's own answer
  screen         text check (screen ~ '^[a-z_]{2,24}$'),
  result         text check (result in ('ok', 'nothing', 'refused', 'invalid', 'network', 'unknown', 'failed', 'stopped')),
  op             text check (op ~ '^[A-Za-z]{2,40}$'),            -- what the app was doing (the store's own word for it)
  op_id          uuid,
  ms             integer check (ms between 0 and 600000)
);
create index if not exists usage_events_session on usage_events (session_id);
create index if not exists usage_events_at on usage_events (at);

-- Faults, put together by what they are. No account numbers here: the platform owner may read this one.
create table if not exists error_groups (
  fingerprint   text not null check (fingerprint ~ '^[0-9a-f]{32}$'),
  env           text not null check (env in ('production', 'staging', 'dev')),
  kind          text not null,
  severity      text not null check (severity in ('error', 'warning', 'info')),
  name          text, code text, op text, place text,
  screen        text,
  first_seen    timestamptz not null default now(),
  last_seen     timestamptz not null default now(),
  first_version text, last_version text,
  versions      text[] not null default '{}',                     -- the last 10 it was seen in
  times         bigint not null default 0,
  primary key (env, fingerprint)
);
create table if not exists error_samples (
  id             uuid primary key,
  at             timestamptz not null,
  env            text not null, fingerprint text not null,
  session_id     uuid references usage_sessions(id) on delete cascade,
  association_id text,
  screen         text, version text,
  op_id          uuid,
  stack          text check (length(stack) <= 1200),              -- our own files, lines and functions only
  times          integer not null default 1,
  foreign key (env, fingerprint) references error_groups(env, fingerprint) on delete cascade
);
create index if not exists error_samples_group on error_samples (env, fingerprint, at desc);
create index if not exists error_samples_session on error_samples (session_id);
create index if not exists error_samples_at on error_samples (at);

-- ===== What stays when the raw records go. Days and months can't be added up to people, so who was active stays (13 months) =====
create table if not exists usage_days (
  day            date not null,                                   -- the association's own day; Sydney's for all of Square Ump ('')
  association_id text not null default '',
  who            uuid not null,
  sessions       integer not null, screens integer not null,
  admin          boolean not null, umpire boolean not null,
  phone          boolean not null, tablet boolean not null, desktop boolean not null,
  installed      boolean not null, in_browser boolean not null,
  primary key (association_id, day, who)
);
create index if not exists usage_days_who on usage_days (who, day);
create table if not exists usage_features (                       -- who did what in a month: adoption, and coming back to it
  month          date not null, association_id text not null default '', who uuid not null, name text not null,
  times          integer not null, days integer not null, admin boolean not null, umpire boolean not null,
  primary key (association_id, month, name, who)
);
create table if not exists usage_metrics (                        -- totals only, 36 months
  day            date not null, association_id text not null default '',
  metric         text not null check (metric ~ '^[a-z_]{2,40}$'), dim text not null default '' check (length(dim) <= 60),
  value          numeric not null, made_at timestamptz not null default now(),
  primary key (association_id, metric, day, dim)
);

-- ===== A bug report's technical details: beside it, not on it. 30 days =====
create table if not exists feedback_diagnostics (
  feedback_id bigint primary key references feedback(id) on delete cascade, at timestamptz not null default now(), session_id uuid, data jsonb not null check (octet_length(data::text) <= 12000)
);
alter table feedback add column if not exists ref text;           -- what the person is given: 48 random bits, opens nothing by itself
alter table feedback add column if not exists token uuid;         -- one press of Send: sent twice, kept once
create unique index if not exists feedback_ref on feedback (ref) where ref is not null;
create unique index if not exists feedback_token on feedback (email, token) where token is not null;

do $$ declare t text; begin
  foreach t in array array['event_names', 'usage_sessions', 'usage_events', 'error_groups', 'error_samples', 'usage_days', 'usage_features', 'usage_metrics', 'feedback_diagnostics'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
  end loop;
end $$;
grant select on error_groups to authenticated;
drop policy if exists eg_read on error_groups;
create policy eg_read on error_groups for select to authenticated using ((select is_platform_admin()));

-- ===== The one way in =====
-- Text from the app that fits its pattern, or nothing. Never a refusal: one odd value does not lose the rest.
create or replace function usage_text(v jsonb, pattern text) returns text language sql immutable set search_path = ''
as $$ select case when jsonb_typeof(v) = 'string' and (v #>> '{}') ~ pattern then v #>> '{}' end $$;
create or replace function usage_int(v jsonb, lo int, hi int) returns int language sql immutable set search_path = ''
as $$ select case when jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^[0-9]{1,9}$' and (v #>> '{}')::int between lo and hi then (v #>> '{}')::int end $$;
create or replace function usage_id(v jsonb) returns uuid language sql immutable set search_path = ''
as $$ select case when jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (v #>> '{}')::uuid end $$;
revoke execute on function usage_text(jsonb, text), usage_int(jsonb, int, int), usage_id(jsonb) from public, anon, authenticated;

-- One visit and up to 50 things that happened in it, in one request. Who, when, the role and what may be kept are the database's own.
-- Whatever is not on a list is left out and counted. Answers which switches are on, so an open app stops when one is turned off.
create or replace function log_usage(visit jsonb, items jsonb) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); mail text := public.jwt_email(); sid uuid := public.usage_id(visit -> 'id'); e_on boolean := public.telemetry_on('errors'); u_on boolean := public.telemetry_on('usage');
  s public.usage_sessions; it jsonb; aid text; known text; r text; t timestamptz; n int := 0; lost int := coalesce(public.usage_int(visit -> 'dropped', 0, 10000), 0);
  roles jsonb := '{}'; f text; k text; sev text; many int; today int;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not e_on and not u_on then return jsonb_build_object('errors', false, 'usage', false); end if;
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
      coalesce(public.usage_text(visit -> 'env', '^(production|staging|dev)$'), 'production'), public.usage_text(visit -> 'version', '^[0-9a-f]{7}$'),
      public.usage_text(visit -> 'form', '^(phone|tablet|desktop)$'), public.usage_text(visit -> 'mode', '^(browser|installed)$'),
      public.usage_text(visit -> 'os', '^(iOS|iPadOS|Android|Windows|macOS|ChromeOS|Linux|Other)$'), public.usage_int(visit -> 'osMajor', 1, 999),
      public.usage_text(visit -> 'browser', '^(Chrome|Safari|Edge|Firefox|Samsung Internet|Other)$'), public.usage_int(visit -> 'browserMajor', 1, 9999),
      public.usage_text(visit -> 'size', '^(xs|sm|md|lg|xl)$'), public.usage_text(visit -> 'orientation', '^(portrait|landscape)$'))
    on conflict (id) do nothing returning * into s;
  end if;
  if s.id is null or s.who <> me then raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;      -- someone else's visit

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
    t := now() - make_interval(secs => coalesce(public.usage_int(it -> 'ago', 0, 600), 0));

    if public.usage_text(it -> 'name', '^[a-z_]{2,40}$') is not null and (u_on or (e_on and it ->> 'name' = 'operation_failed')) then
      select x.name into known from public.event_names x where x.name = it ->> 'name';
      if known is null or public.usage_id(it -> 'id') is null then lost := lost + 1; continue; end if;
      insert into public.usage_events (id, at, session_id, name, association_id, role, screen, result, op, op_id, ms)
      values (public.usage_id(it -> 'id'), t, sid, known, aid, case when aid is not null then roles ->> aid end, public.usage_text(it -> 'screen', '^[a-z_]{2,24}$'),
        public.usage_text(it -> 'result', '^(ok|nothing|refused|invalid|network|unknown|failed|stopped)$'), public.usage_text(it -> 'op', '^[A-Za-z]{2,40}$'),
        public.usage_id(it -> 'opId'), public.usage_int(it -> 'ms', 0, 600000))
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
  update public.usage_sessions x set last_at = now(), events = x.events + n, dropped = x.dropped + lost where x.id = sid;
  return jsonb_build_object('errors', e_on, 'usage', u_on);
end $$;
revoke execute on function log_usage(jsonb, jsonb) from public, anon, authenticated;
grant execute on function log_usage(jsonb, jsonb) to authenticated;

-- ===== Reporting a problem =====
-- The technical details someone chose to attach, built again from what is allowed: anything else is left behind.
create or replace function clean_diagnostics(d jsonb) returns jsonb language sql immutable set search_path = ''
as $$ select case when jsonb_typeof(d) = 'object' then jsonb_strip_nulls(jsonb_build_object(
    'v', public.usage_int(d -> 'v', 1, 99), 'env', public.usage_text(d -> 'env', '^(production|staging|dev)$'), 'version', public.usage_text(d -> 'version', '^[0-9a-f]{7}$'),
    'screen', public.usage_text(d -> 'screen', '^[a-z_]{2,24}$'), 'online', case when jsonb_typeof(d -> 'online') = 'boolean' then d -> 'online' end,
    'os', public.usage_text(d -> 'os', '^[A-Za-z]{2,10}$'), 'osMajor', public.usage_int(d -> 'osMajor', 1, 999), 'browser', public.usage_text(d -> 'browser', '^[A-Za-z ]{2,20}$'),
    'browserMajor', public.usage_int(d -> 'browserMajor', 1, 9999), 'form', public.usage_text(d -> 'form', '^(phone|tablet|desktop)$'), 'mode', public.usage_text(d -> 'mode', '^(browser|installed)$'),
    'trail', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('ago', public.usage_int(x -> 'ago', 0, 86400), 'what', public.usage_text(x -> 'what', '^(screen|step|save|fault)$'),
                'name', public.usage_text(x -> 'name', '^[A-Za-z_]{2,40}$'), 'result', public.usage_text(x -> 'result', '^(ok|nothing|refused|invalid|network|unknown|failed|stopped)$'),
                'code', public.usage_text(x -> 'code', '^[A-Za-z0-9_]{2,20}$'), 'ms', public.usage_int(x -> 'ms', 0, 600000), 'op', public.usage_id(x -> 'op'), 'place', public.usage_text(x -> 'place', '^[\w.$<>-]{1,80}(:[\w.$<> -]{0,80})?$'))) order by i)
              from jsonb_array_elements(case when jsonb_typeof(d -> 'trail') = 'array' then d -> 'trail' else '[]' end) with ordinality e(x, i) where i <= 30 and jsonb_typeof(x) = 'object'))) end $$;
revoke execute on function clean_diagnostics(jsonb) from public, anon, authenticated;

-- Send a bug report or suggestion, and get its reference. The same press sent twice is one report with one reference. Technical details
-- that can't be kept never stop the report. The rules of the plain insert (0025, 0034: 10 a day, their own association) hold here too.
create or replace function send_feedback(kind text, message text, name text default null, aid text default null, page text default null, device text default null, version text default null,
  press uuid default null, diagnostics jsonb default null, visit uuid default null) returns text language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email(); got public.feedback; d jsonb;
begin
  if coalesce(me, '') = '' then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('feedback:' || me));
  if press is not null then select * into got from public.feedback f where f.email = me and f.token = press; if got.id is not null then return got.ref; end if; end if;
  if aid is not null and not public.in_assoc(aid) then aid := null; end if;
  insert into public.feedback (kind, message, name, association_id, page, device, version, email, token, ref)
  values (send_feedback.kind, send_feedback.message, left(send_feedback.name, 120), aid, left(send_feedback.page, 200), left(send_feedback.device, 200), left(send_feedback.version, 40), me, press,
    'SU-' || upper(regexp_replace(left(replace(gen_random_uuid()::text, '-', ''), 12), '(.{4})(.{4})(.{4})', '\1-\2-\3'))) returning * into got;
  if diagnostics is not null and public.telemetry_on('diagnostics') then
    begin
      d := public.clean_diagnostics(diagnostics);
      if d is not null then insert into public.feedback_diagnostics (feedback_id, session_id, data) values (got.id, (select s.id from public.usage_sessions s where s.id = visit and s.who = auth.uid()), d); end if;
    exception when others then null;                              -- the report is what matters
    end;
  end if;
  return got.ref;
end $$;
revoke execute on function send_feedback(text, text, text, text, text, text, text, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function send_feedback(text, text, text, text, text, text, text, uuid, jsonb, uuid) to authenticated;

-- Looking into one report (PLT-2): written down first, with why, like any other look at an association's data. Only what belongs to that
-- report: its details, and the faults of that visit.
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
      from public.error_samples e join public.error_groups g on g.env = e.env and g.fingerprint = e.fingerprint where e.session_id = d.session_id), '[]'::jsonb));
end $$;
revoke execute on function support_report(text, text) from public, anon, authenticated;
grant execute on function support_report(text, text) to authenticated;

-- ===== Every night: add up yesterday, then let the raw records go =====
-- One finished day, worked out again from the start each time (so running it twice changes nothing). '' is all of Square Ump, in Sydney's
-- days; an association has its own. Visits of the platform owner and of automated tests are left out.
create or replace function roll_up_usage(d date) returns void language plpgsql security definer set search_path = ''
as $$
declare a record; f timestamptz; u timestamptz; m date := date_trunc('month', d)::date;
begin
  for a in select '' as id, 'Australia/Sydney' as zone union all
           select x.id, public.assoc_zone(x.id) from public.associations x where exists (select 1 from public.usage_events e where e.association_id = x.id and e.at >= d - 1 and e.at < d + 2) loop
    f := d::timestamp at time zone a.zone; u := (d + 1)::timestamp at time zone a.zone;
    drop table if exists pg_temp.day_events;
    create temp table day_events on commit drop as
      select e.*, s.who, s.form, s.mode, s.os, s.os_major, s.browser, s.browser_major, s.version, s.env, n.kind, n.flow, n.about is not null as known from public.usage_events e
        join public.usage_sessions s on s.id = e.session_id and not s.internal join public.event_names n on n.name = e.name
       where e.at >= f and e.at < u and (a.id = '' or e.association_id = a.id);
    -- Active: someone who opened a screen. An app that only started, or refreshed itself, is not.
    delete from public.usage_days x where x.association_id = a.id and x.day = d;
    insert into public.usage_days select d, a.id, e.who, count(distinct e.session_id), count(*) filter (where e.kind = 'view'), coalesce(bool_or(e.role in ('admin', 'both')), false), coalesce(bool_or(e.role in ('umpire', 'both')), false),
        coalesce(bool_or(e.form = 'phone'), false), coalesce(bool_or(e.form = 'tablet'), false), coalesce(bool_or(e.form = 'desktop'), false), coalesce(bool_or(e.mode = 'installed'), false), coalesce(bool_or(e.mode = 'browser'), false)
      from pg_temp.day_events e group by e.who having count(*) filter (where e.kind = 'view') > 0;
    delete from public.usage_metrics x where x.association_id = a.id and x.day = d and x.metric like 'day\_%';
    insert into public.usage_metrics (day, association_id, metric, dim, value)
      select d, a.id, q.metric, left(q.dim, 60), q.value from (
        select 'day_people' as metric, '' as dim, count(*)::numeric as value from public.usage_days x where x.association_id = a.id and x.day = d
        union all select 'day_visits', '', count(distinct e.session_id) from pg_temp.day_events e
        union all select 'day_people_by_form', e.form, count(distinct e.who) from pg_temp.day_events e where e.form is not null group by e.form
        union all select 'day_people_by_mode', e.mode, count(distinct e.who) from pg_temp.day_events e where e.mode is not null group by e.mode
        union all select 'day_people_by_os', concat_ws(' ', e.os, e.os_major), count(distinct e.who) from pg_temp.day_events e where e.os is not null group by e.os, e.os_major
        union all select 'day_people_by_browser', concat_ws(' ', e.browser, e.browser_major), count(distinct e.who) from pg_temp.day_events e where e.browser is not null group by e.browser, e.browser_major
        union all select 'day_people_by_role', e.role, count(distinct e.who) from pg_temp.day_events e where e.role is not null group by e.role
        union all select 'day_people_by_version', e.version, count(distinct e.who) from pg_temp.day_events e where e.version is not null group by e.version
        union all select 'day_people_by_hour', to_char(e.at at time zone a.zone, 'HH24'), count(distinct e.who) from pg_temp.day_events e where e.kind = 'view' group by 2
        union all select 'day_views', e.screen, count(*) from pg_temp.day_events e where e.kind = 'view' and e.screen is not null group by e.screen
        union all select 'day_people_by_screen', e.screen, count(distinct e.who) from pg_temp.day_events e where e.kind = 'view' and e.screen is not null group by e.screen
        union all select 'day_moves', p.screen || ' > ' || p.nxt, count(*) from (select e.screen, lead(e.screen) over (partition by e.session_id order by e.at, e.id) as nxt from pg_temp.day_events e where e.kind = 'view') p where p.nxt is not null and p.screen is not null group by p.screen, p.nxt
        union all select 'day_first_screen', z.screen, count(*) from (select distinct on (e.session_id) e.screen from pg_temp.day_events e where e.kind = 'view' and e.screen is not null order by e.session_id, e.at, e.id) z group by z.screen
        union all select 'day_last_screen', z.screen, count(*) from (select distinct on (e.session_id) e.screen from pg_temp.day_events e where e.kind = 'view' and e.screen is not null order by e.session_id, e.at desc, e.id desc) z group by z.screen
        union all select 'day_done', e.name, count(*) from pg_temp.day_events e where e.kind = 'done' group by e.name
        union all select 'day_failed', concat_ws(' ', e.op, e.result), count(*) from pg_temp.day_events e where e.kind = 'failed' group by e.op, e.result
        union all select 'day_flow_started', e.flow, count(distinct e.session_id) from pg_temp.day_events e where e.kind = 'start' group by e.flow                      -- begun, and of those finished in the same visit
        union all select 'day_flow_finished', e.flow, count(distinct e.session_id) from pg_temp.day_events e where e.kind = 'done' and e.flow is not null
                    and exists (select 1 from pg_temp.day_events b where b.session_id = e.session_id and b.flow = e.flow and b.kind = 'start') group by e.flow
        union all select 'day_flow_seconds', w.flow, percentile_cont(0.5) within group (order by w.secs) from (select e.flow, e.session_id, extract(epoch from min(e.at) filter (where e.kind = 'done') - min(e.at) filter (where e.kind = 'start')) as secs
                    from pg_temp.day_events e where e.flow is not null group by e.flow, e.session_id) w where w.secs >= 0 group by w.flow
        union all select 'day_ms_p' || p.pc, e.name || coalesce(' ' || e.screen, ''), percentile_cont(p.pc / 100.0) within group (order by e.ms) from pg_temp.day_events e cross join (values (50), (95)) p(pc) where e.ms is not null and e.kind in ('open', 'view') group by p.pc, e.name, e.screen
      ) q where q.value is not null and q.dim is not null;
    -- The month so far: who did what, and people counted once however many days or devices.
    delete from public.usage_metrics x where x.association_id = a.id and x.day = m and x.metric like 'month\_people%';
    insert into public.usage_metrics (day, association_id, metric, dim, value) select m, a.id, q.metric, q.dim, q.value from (
      select 'month_people' as metric, '' as dim, count(distinct x.who)::numeric as value from public.usage_days x where x.association_id = a.id and x.day >= m and x.day < (m + interval '1 month')::date
      union all select 'month_people_by_form', v.form, count(distinct x.who) from public.usage_days x cross join lateral (values ('phone', x.phone), ('tablet', x.tablet), ('desktop', x.desktop)) v(form, used) where v.used and x.association_id = a.id and x.day >= m and x.day < (m + interval '1 month')::date group by v.form
      union all select 'month_people_by_mode', v.mode, count(distinct x.who) from public.usage_days x cross join lateral (values ('installed', x.installed), ('browser', x.in_browser)) v(mode, used) where v.used and x.association_id = a.id and x.day >= m and x.day < (m + interval '1 month')::date group by v.mode) q;
  end loop;
  drop table if exists pg_temp.day_events;
end $$;

-- A month's uses of each feature, from the raw records of that month that are still there. Only ever goes up, so a month whose first days
-- have gone keeps what was counted while they were here.
create or replace function roll_up_features(m date) returns void language sql security definer set search_path = ''
as $$
  insert into public.usage_features as x (month, association_id, who, name, times, days, admin, umpire)
  select m, g.aid, s.who, e.name, count(*), count(distinct (e.at at time zone 'Australia/Sydney')::date), coalesce(bool_or(e.role in ('admin', 'both')), false), coalesce(bool_or(e.role in ('umpire', 'both')), false)
    from public.usage_events e join public.usage_sessions s on s.id = e.session_id and not s.internal join public.event_names n on n.name = e.name and n.kind = 'done'
    cross join lateral (select '' as aid union select e.association_id where e.association_id is not null) g
   where e.at >= m::timestamp at time zone 'Australia/Sydney' and e.at < (m + interval '1 month')::timestamp at time zone 'Australia/Sydney' group by g.aid, s.who, e.name
  on conflict (association_id, month, name, who) do update set times = greatest(x.times, excluded.times), days = greatest(x.days, excluded.days), admin = x.admin or excluded.admin, umpire = x.umpire or excluded.umpire $$;

-- Each association's month from the real records, not from what browsers said: kept because its plan is otherwise only in the change history (400 days).
create or replace function snapshot_associations() returns void language sql security definer set search_path = ''
as $$
  insert into public.usage_metrics as x (day, association_id, metric, dim, value)
  select date_trunc('month', public.assoc_today(a.id))::date, a.id, v.metric, v.dim, v.value from public.associations a cross join lateral (values
    ('assoc_plan', a.plan, 1::numeric), ('assoc_admins', '', (select count(*) from public.officers o where o.association_id = a.id)),
    ('assoc_members', '', (select count(*) from public.memberships m where m.association_id = a.id and public.on_members_list(m))),
    ('assoc_members_signed_in', '', (select count(*) from public.memberships m where m.association_id = a.id and public.on_members_list(m) and exists (select 1 from auth.users u where lower(u.email) = m.email and u.last_sign_in_at is not null))),
    ('assoc_rounds_published', '', (select count(*) from public.rounds r where r.association_id = a.id and r.published and date_trunc('month', r.start_date) = date_trunc('month', public.assoc_today(a.id)::timestamp))),
    ('assoc_activated', '', (select (count(*) > 0)::int from public.rounds r where r.association_id = a.id and (r.published or r.data ? 'publishedAt')))) v(metric, dim, value)
  on conflict (association_id, metric, day, dim) do update set value = excluded.value, made_at = now() $$;

-- The nightly job. A raw day is let go only when it is 30 days old AND has been added up. How it went is kept as a total of its own, so a
-- night it did not run shows. It never touches the counts from before (events) or anything an association made.
create or replace function tidy_usage() returns text language plpgsql security definer set search_path = ''
as $$
declare d date; today date := (now() at time zone 'Australia/Sydney')::date; e bigint; s bigint; x bigint; g bigint; added int := 0; first_kept timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('tidy_usage'));
  for d in select q.day::date from generate_series(least(today - 31, coalesce((select min(v.at) from public.usage_events v)::date, today)), today - 1, interval '1 day') q(day) order by 1 loop
    continue when d < today - 2 and exists (select 1 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_added_up' and z.day = d);      -- the last two are done again: other time zones finish later
    perform public.roll_up_usage(d); added := added + 1;
    insert into public.usage_metrics (day, metric, value) values (d, 'job_added_up', 1) on conflict (association_id, metric, day, dim) do update set made_at = now();
  end loop;
  perform public.roll_up_features(date_trunc('month', today - 1)::date);
  if extract(day from today) <= 3 then perform public.roll_up_features((date_trunc('month', today) - interval '1 month')::date); end if;
  perform public.snapshot_associations();
  first_kept := (today - 30)::timestamp at time zone 'Australia/Sydney';
  delete from public.usage_events v where v.at < first_kept
     and exists (select 1 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_added_up' and z.day = (v.at at time zone 'Australia/Sydney')::date); get diagnostics e = row_count;
  delete from public.error_samples v where v.at < now() - interval '30 days'; get diagnostics x = row_count;
  delete from public.usage_sessions v where v.last_at < first_kept and not exists (select 1 from public.usage_events k where k.session_id = v.id); get diagnostics s = row_count;
  delete from public.feedback_diagnostics v where v.at < now() - interval '30 days';
  delete from public.error_groups v where v.last_seen < now() - interval '400 days'; get diagnostics g = row_count;
  delete from public.usage_days v where v.day < (today - interval '13 months')::date;
  delete from public.usage_features v where v.month < date_trunc('month', today - interval '13 months')::date;
  delete from public.usage_metrics v where v.day < (today - interval '36 months')::date;
  insert into public.usage_metrics (day, metric, dim, value) values (today, 'job_removed', 'events', e), (today, 'job_removed', 'visits', s), (today, 'job_removed', 'fault samples', x), (today, 'job_removed', 'fault groups', g)
    on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + excluded.value, made_at = now();
  return added || ' days added up, ' || e || ' records removed';
end $$;
revoke execute on function roll_up_usage(date), roll_up_features(date), snapshot_associations(), tidy_usage() from public, anon, authenticated;
select cron.schedule('tidy-usage', '37 16 * * *', $$select public.tidy_usage()$$);      -- 3:37 am in Sydney (2:37 in winter), after the change history

-- The totals, for the platform owner: no reason is asked, because nothing here is about one person. A count of people below 5 is not given
-- (null, "fewer than 5"), nor is a split of people so small that the rest gives it away. Not for the association's own figures or the job's.
create or replace function usage_totals(from_day date, to_day date, aid text default '') returns table (day date, metric text, dim text, value numeric, few boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_platform_admin() then raise exception 'Only Oxley Tech can do that.' using errcode = '42501'; end if;
  if to_day - from_day not between 0 and 1100 then raise exception 'Up to three years at a time.' using errcode = 'check_violation'; end if;
  return query with x as (select z.*, z.metric ~ '^(day|month)_people' as people from public.usage_metrics z where z.association_id = coalesce(aid, '') and z.day between from_day and to_day),
    small as (select x.day, x.metric from x where x.people and x.value between 1 and 4 group by 1, 2),
    -- Too few people that day in all: nothing else of that day says anything either.
    quiet as (select x.day, left(x.metric, 3) as span from x where x.metric in ('day_people', 'month_people') and x.value < 5)
  select x.day, x.metric, x.dim, case when hide.it then null else x.value end, hide.it from x
    cross join lateral (select (x.people and x.value between 1 and 4) or (x.metric like '%\_people\_by\_%' and exists (select 1 from small s where s.day = x.day and s.metric = x.metric) and x.value = (select min(y.value) from x y where y.day = x.day and y.metric = x.metric and y.value >= 5))
      or (x.metric ~ '^day_' and exists (select 1 from quiet q where q.day = x.day and q.span = 'day')) as it) hide
   order by x.day, x.metric, x.dim limit 20000;
end $$;
revoke execute on function usage_totals(date, date, text) from public, anon, authenticated;
grant execute on function usage_totals(date, date, text) to authenticated;
