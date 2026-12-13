-- Fast refusals on the big admin-only tables. The activity log (audit_log) grows with every change, and its read rule
-- asked "is this person an admin of this row's association?" row by row. For someone who is not an admin, the
-- database had to check every row before answering "nothing": with a large log that took seconds and ended in an
-- error, so any signed-in account could keep the database busy. Now the person's admin associations are looked up
-- once, and the log's index finds only those rows: a non-admin gets "nothing" at once, an admin gets the same rows as before.

-- The associations the signed-in person is an admin of (any permissions; the platform owner: every association),
-- looked up once per query. One list, so the rule below is a single condition the log's index can answer.
create or replace function my_officer_associations() returns text[]
language sql stable security definer set search_path = public
as $$ select case when is_platform_admin() then (select coalesce(array_agg(id), '{}') from associations)
                  else (select coalesce(array_agg(association_id), '{}') from officers where email = jwt_email()) end $$;
revoke execute on function my_officer_associations() from public, anon;
grant execute on function my_officer_associations() to authenticated;

drop policy if exists audit_read on audit_log;
create policy audit_read on audit_log for select to authenticated
  using (association_id = any ((select my_officer_associations())::text[]));

-- Usage events (platform owner only): the same check, once per query instead of once per row.
drop policy if exists ev_read on events;
create policy ev_read on events for select to authenticated using ((select is_platform_admin()));
