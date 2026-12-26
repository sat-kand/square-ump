-- MTG-7 (owner, 26 December 2026): whoever runs meetings sees who is invited to an admins' meeting. Their addresses only:
-- what each admin may do stays with the Full Admins (ADM-1). Safe to run more than once. Run before the app that comes with it.
create or replace function meeting_admins(aid text) returns setof text language sql stable security definer set search_path = ''
as $$ select o.email from public.officers o where o.association_id = aid and public.officer_can(aid, 'meetings') order by o.email $$;
revoke execute on function meeting_admins(text) from public, anon, authenticated;
grant execute on function meeting_admins(text) to authenticated;
-- The Privacy policy without the promise to delete an account in 30 days: the database records a tick only for a published
-- version (0046).
insert into terms_versions (version) values ('2026-12-26-2') on conflict do nothing;
