-- The activity log (audit_log) is trimmed every night, so it never grows without end. Only old entries go: the app
-- never reads the log (0019), so nothing anyone sees in the app changes. Production keeps 400 days (a full season and
-- some); staging keeps 7 days (supabase/staging-only/trim_audit_log.sql), because the tests change thousands of rows
-- on every run. Runs inside the database with Supabase's built-in scheduler (pg_cron): no outside service, no cost.

create extension if not exists pg_cron;

create index if not exists audit_log_at_idx on audit_log (at);     -- finds the old entries without reading the whole log

-- Deletes entries older than keep_days, 5,000 at a time. Only those old rows are touched: new entries keep being
-- written while it runs. Returns how many went.
create or replace function trim_audit_log(keep_days int) returns bigint
language plpgsql security definer set search_path = public as $$
declare total bigint := 0; n bigint;
begin
  if keep_days < 7 then raise exception 'Keep at least 7 days'; end if;
  loop
    delete from audit_log where id in (select id from audit_log where at < now() - make_interval(days => keep_days) limit 5000);
    get diagnostics n = row_count;
    total := total + n;
    exit when n < 5000;
  end loop;
  return total;
end $$;
revoke execute on function trim_audit_log(int) from public, anon, authenticated;   -- only the scheduler and the dashboard run it

-- Every night at 3:17 am Sydney summer time (16:17 UTC). Scheduling again under the same name replaces the job.
select cron.schedule('trim-audit-log', '17 16 * * *', $$select public.trim_audit_log(400)$$);
