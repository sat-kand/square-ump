-- Two things about the app's own records (0071). Run it after 0073, before the app's release. Safe to run more than once.
-- 1. A fault carries the version that ran, not the one its visit began on: a visit goes on over a release, and the fault of a new version was put
--    down to the old one. log_usage changes in two places.
-- 2. When an account or an association is deleted, what was recorded about its people goes the next night, not after 13 months. tidy_usage changes in one place.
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
  update public.usage_sessions x set last_at = now(), version = s.version, events = x.events + n, dropped = x.dropped + lost where x.id = sid;
  return jsonb_build_object('errors', e_on, 'usage', u_on);
end $$;
revoke execute on function log_usage(jsonb, jsonb) from public, anon, authenticated;
grant execute on function log_usage(jsonb, jsonb) to authenticated;

create or replace function tidy_usage() returns text language plpgsql security definer set search_path = '' set client_min_messages = 'warning'
as $$
declare d date; today date := (now() at time zone 'Australia/Sydney')::date; e bigint; s bigint; x bigint; g bigint; added int := 0; first_kept timestamptz; wrong int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('tidy_usage'));
  for d in select q.day::date from generate_series(least(today - 31, coalesce((select min(v.at) from public.usage_events v)::date, today)), today - 1, interval '1 day') q(day) order by 1 loop
    continue when d < today - 2 and exists (select 1 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_added_up' and z.day = d);      -- the last two are done again: other time zones finish later
    begin
      perform public.roll_up_usage(d); added := added + 1;
      insert into public.usage_metrics (day, metric, value) values (d, 'job_added_up', 1) on conflict (association_id, metric, day, dim) do update set made_at = now();
      delete from public.usage_metrics z where z.association_id = '' and z.metric = 'job_failed' and z.day = d;
    exception when others then wrong := wrong + 1;      -- tried again tomorrow, with the kind of fault kept where the job's own figures are
      insert into public.usage_metrics (day, metric, dim, value) values (d, 'job_failed', 'day ' || sqlstate, 1) on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + 1, made_at = now();
    end;
  end loop;
  begin
    perform public.roll_up_features(date_trunc('month', today - 1)::date);
    if extract(day from today) <= 3 then perform public.roll_up_features((date_trunc('month', today) - interval '1 month')::date); end if;
    perform public.snapshot_associations();
  exception when others then wrong := wrong + 1;
    insert into public.usage_metrics (day, metric, dim, value) values (today, 'job_failed', 'month ' || sqlstate, 1) on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + 1, made_at = now();
  end;
  first_kept := (today - 30)::timestamp at time zone 'Australia/Sydney';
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
    delete from public.usage_features v where not exists (select 1 from auth.users u where u.id = v.who);
  end if;
  delete from public.usage_days v where v.association_id <> '' and not exists (select 1 from public.associations a where a.id = v.association_id);
  delete from public.usage_features v where v.association_id <> '' and not exists (select 1 from public.associations a where a.id = v.association_id);
  delete from public.usage_days v where v.day < (today - interval '13 months')::date;
  delete from public.usage_features v where v.month < date_trunc('month', today - interval '13 months')::date;
  delete from public.usage_metrics v where v.day < (today - interval '36 months')::date;
  insert into public.usage_metrics (day, metric, dim, value) values (today, 'job_removed', 'events', e), (today, 'job_removed', 'visits', s), (today, 'job_removed', 'fault samples', x), (today, 'job_removed', 'fault groups', g)
    on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + excluded.value, made_at = now();
  return added || ' days added up, ' || e || ' records removed, ' || wrong || ' failed';
end $$;
revoke execute on function tidy_usage() from public, anon, authenticated;
