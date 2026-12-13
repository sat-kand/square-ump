-- The activity log (audit_log) is closed to the app's users. It grows with every change, and its read rule asked
-- "is this person an admin of this row's association?" row by row: for someone who is not an admin, the database read
-- the whole log before answering "nothing", which ran out of time, so any signed-in account could keep the database
-- busy. The app never reads the log (the database writes it, and the platform owner reads it in the Supabase
-- dashboard), so signed-in users simply have no access to it now: a request is refused at once.
-- (If an admin page for the log is ever built, give it a database function that reads one association's rows.)

drop policy if exists audit_read on audit_log;
revoke select on audit_log from authenticated;
drop function if exists my_officer_associations();      -- tried on staging first, not needed

-- Usage events (platform owner only): the check made once per query instead of once per row.
drop policy if exists ev_read on events;
create policy ev_read on events for select to authenticated using ((select is_platform_admin()));
