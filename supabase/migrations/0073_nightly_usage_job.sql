-- The nightly usage job (0071) stopped at the first record with a loading time, as its totals 'day_ms_p50' and 'day_ms_p95' have a digit and the table took letters
-- only: nothing was added up and nothing let go. Run it after 0071, before the app's release. Safe to run more than once.
alter table usage_metrics drop constraint if exists usage_metrics_metric_check;
alter table usage_metrics add constraint usage_metrics_metric_check check (metric ~ '^[a-z][a-z0-9_]{1,39}$');

-- And one day that can't be added up no longer stops the rest: it is noted (job_failed) and tried again the next night, and everything else goes on.
-- A raw day waits a week for that at most: what people were told about 30 days counts for more than a total.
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
  delete from public.usage_days v where v.day < (today - interval '13 months')::date;
  delete from public.usage_features v where v.month < date_trunc('month', today - interval '13 months')::date;
  delete from public.usage_metrics v where v.day < (today - interval '36 months')::date;
  insert into public.usage_metrics (day, metric, dim, value) values (today, 'job_removed', 'events', e), (today, 'job_removed', 'visits', s), (today, 'job_removed', 'fault samples', x), (today, 'job_removed', 'fault groups', g)
    on conflict (association_id, metric, day, dim) do update set value = public.usage_metrics.value + excluded.value, made_at = now();
  return added || ' days added up, ' || e || ' records removed, ' || wrong || ' failed';
end $$;
revoke execute on function tidy_usage() from public, anon, authenticated;
