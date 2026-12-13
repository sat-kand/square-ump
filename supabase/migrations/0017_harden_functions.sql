-- Hardening, from Supabase's Security Advisor (Dec 2026). Changes no data and no behaviour for signed-in people.
--
-- 1. Signed-out visitors cannot call any of the app's database functions. Postgres lets everyone (PUBLIC) run a new
--    function, and Supabase also grants it to anon; the helper checks used by the access rules (is_officer, assoc_open, ...)
--    could therefore be called signed out. They read nothing useful, but could confirm, say, that an association exists.
--    The app never calls the database signed out (anon has no table access either), so nothing it does changes.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' loop
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;
end $$;
-- New functions are not open to signed-out visitors either.
alter default privileges in schema public revoke execute on functions from public, anon;

-- The access rules run these as the signed-in person, so signed-in people keep them (Supabase granted them already;
-- said again here so this file does not depend on that).
grant execute on function jwt_email(), is_platform_admin(), is_officer(text), is_member(text), in_assoc(text), assoc_open(text),
  officer_of_person(text), round_published(text, text), game_round_published(text, text), appointed_to(text, text, text),
  can_give_availability(text), is_full_officer(text), officer_can(text, text), own_pid(text, text),
  report_editable(text, text, text) to authenticated;
-- ...and the three the app calls directly.
grant execute on function start_context(), save_games(text, text, jsonb), officer_add_person(text, jsonb) to authenticated;

-- 2. A fixed search path for the functions that did not have one, so a function always finds the app's own tables.
alter function jwt_email() set search_path = public;
alter function in_assoc(text) set search_path = public;
alter function save_games(text, text, jsonb) set search_path = public;
alter function guard_publish() set search_path = public;
alter function guard_assoc_perms() set search_path = public;
alter function guard_member_perms() set search_path = public;
alter function guard_assoc() set search_path = public;
alter function guard_membership() set search_path = public;
alter function sync_appointment_status() set search_path = public;
