-- Meetings are for all members or for office bearers: "admins only" is gone (owner, 27 December 2026). A meeting that was
-- for admins becomes one for office bearers. An office bearer is an approved member linked to one in Settings (0064).
-- Run after the app. Safe to run more than once.

alter table meetings drop constraint if exists meetings_audience_check;
update meetings set audience = 'bearers' where audience = 'admins';
alter table meetings add constraint meetings_audience_check check (audience in ('all', 'bearers'));

create or replace function is_office_bearer(aid text) returns boolean language sql stable security definer set search_path = ''
as $$ select public.is_approved_member(aid) and exists (
        select 1 from public.memberships m join public.associations a on a.id = m.association_id,
          jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) b
         where m.association_id = aid and m.email = public.jwt_email() and b ->> 'pid' = m.pid) $$;
revoke execute on function is_office_bearer(text) from public, anon;
grant execute on function is_office_bearer(text) to authenticated;

drop policy if exists mt_read on meetings;
create policy mt_read on meetings for select to authenticated using (
  officer_can(association_id, 'meetings') or (audience = 'all' and (is_officer(association_id) or is_approved_member(association_id)))
  or (audience = 'bearers' and is_office_bearer(association_id)));

create or replace function meeting_visible(aid text, mid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from meetings m where m.association_id = aid and m.id = mid
                     and (m.audience = 'all' and (is_approved_member(aid) or is_officer(aid)) or m.audience = 'bearers' and is_office_bearer(aid))) $$;

-- Only there for the list of who an admins' meeting invited (0057).
drop function if exists meeting_admins(text);
