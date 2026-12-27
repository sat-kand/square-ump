-- Which changes belong to one save (docs/TELEMETRY.md, section 7). The app may send a random number with a save, in the header x-su-op;
-- the change history keeps it beside each change that save made. Run it with 0071, before the app's release: an app that sends none
-- leaves it empty, as today. Safe to run more than once.
--
-- It proves nothing and gives nothing: who, when and which association come from the database, as before, and none of the functions that
-- write the history changes. The columns fill themselves in.

-- The number of the save this request is part of, or nothing. Never an error: a header that is odd is a header that is not there.
create or replace function request_op() returns uuid language sql stable set search_path = ''
as $$ select case when h ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[0-9]{1,4})?$' then left(h, 36)::uuid end
        from (select substring(current_setting('request.headers', true) from '"x-su-op" *: *"([^"]{36,41})"') as h) q $$;
-- Which request of it: a save can take several.
create or replace function request_step() returns smallint language sql stable set search_path = ''
as $$ select case when public.request_op() is not null then substring(current_setting('request.headers', true) from '"x-su-op" *: *"[^".]{36}\.([0-9]{1,4})"')::smallint end $$;
revoke execute on function request_op(), request_step() from public, anon, authenticated;

alter table audit_log add column if not exists op_id uuid;
alter table audit_log add column if not exists op_step smallint;
alter table audit_log alter column op_id set default public.request_op();
alter table audit_log alter column op_step set default public.request_step();
create index if not exists audit_log_op on audit_log (op_id) where op_id is not null;

-- As 0071, and: which changes the saves in that report made. Only that person's own, in that association: a number someone put in a report
-- opens nothing of anyone else's. What was changed, never the values.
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
         and l.op_id in (select public.usage_id(x -> 'op') from jsonb_array_elements(coalesce(d.data -> 'trail', '[]'::jsonb)) x) group by 1, 2, 3) q), '[]'::jsonb));
end $$;
revoke execute on function support_report(text, text) from public, anon, authenticated;
grant execute on function support_report(text, text) to authenticated;
