-- The same totals, worked out faster: with 100 associations the weeks, months and seasons took 20 seconds of the night, and five times as many
-- could have run into the database's limit of two minutes, which undoes the whole night. And after an outage a
-- night adds up days for half a minute, not a whole one: with 500 associations the whole one came to 100 seconds. Run it after 0075. Safe to run more than once.
-- Nothing recorded changes, and every figure stays the same (supabase/tests/usage-figures.mjs).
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
    -- Both sides grouped by person instead of joined: the database can't know how many people there are here, and a join then compares everyone with everyone.
    union all select 'people_by_associations', least(q.n, 3)::text, count(*) from (select z.who, sum(z.n) as n from (
        select p.who, 0 as n, true as here from p where aid = '' union all
        select x.who, count(distinct x.association_id), false from public.usage_people x where aid = '' and x.association_id <> '' and x.env = e
          and x.month between date_trunc('month', f)::date and t and x.active & public.usage_bits(x.month, f, t) <> 0 group by x.who) z group by z.who having bool_or(z.here) and sum(z.n) > 0) q group by 2
    -- Which screens and what kit are known for whole months only.
    union all select 'people_by_screen', w.d, count(*) from p cross join lateral (select z.d, z.i from unnest(public.usage_words('screens')) with ordinality z(d, i)) w where f = date_trunc('month', f)::date and t >= (date_trunc('month', t) + interval '1 month')::date - 1 and p.screens & (1::bigint << (w.i::int - 1)) <> 0 group by 2
    union all select case when w.i <= 8 then 'people_by_os' else 'people_by_browser' end, case when w.i = 14 then 'Other' else w.d end, count(*) from p cross join lateral (select z.d, z.i from unnest(public.usage_words('kit')) with ordinality z(d, i)) w
        where f = date_trunc('month', f)::date and t >= (date_trunc('month', t) + interval '1 month')::date - 1 and p.kit & (1 << (w.i::int - 1)) <> 0 group by 1, 2)
  select coalesce(jsonb_object_agg(m, dims), '{}') from (select m, jsonb_object_agg(d, n) as dims from v where m <> 'people' or n > 0 group by m) q $$;

-- As in 0075, but for the half minute.
create or replace function tidy_usage() returns text language plpgsql security definer set search_path = '' set client_min_messages = 'warning'
as $$
declare d date; today date := (now() at time zone 'Australia/Sydney')::date; e bigint; s bigint; x bigint; g bigint; added int := 0; first_kept timestamptz; wrong int := 0; since date; began timestamptz := clock_timestamp();
begin
  perform pg_advisory_xact_lock(hashtext('tidy_usage'));
  for d in select q.day::date from generate_series(least(today - 31, coalesce((select (min(v.at) at time zone 'Australia/Sydney')::date from public.usage_events v), today)), today - 1, interval '1 day') q(day) order by 1 loop
    continue when d < today - 2 and exists (select 1 from public.usage_metrics z where z.association_id = '' and z.metric = 'job_added_up' and z.day = d);      -- the last two are done again: other time zones finish later, and an app without signal sends up to a day late
    -- After an outage of weeks: half a minute's work a night, oldest first. More could run into the database's own time limit, which undoes the whole night.
    exit when added > 0 and clock_timestamp() > began + coalesce(nullif(current_setting('square_ump.job_time', true), ''), '30 s')::interval;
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
