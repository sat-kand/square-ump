-- Permission matrix, three rules kept in full. Works with the app that is live now. Safe to run more than once.
--   FIX-1, ALC-5, WDR-1, REP-1, TEN-5: someone turned down or declined is as someone without a membership, for their old games too.
--   MEM-2: only a request that was never a membership is taken back by deleting it; a former member's line stays.
--   MEM-3: Availabilities adds a name from a sheet and nothing more, so no invitation.

create or replace function own_pid(aid text, p text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.memberships m where m.association_id = aid and m.email = public.jwt_email() and m.pid = p and not coalesce(m.rejected, false)) $$;

create or replace function own_games() returns text[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct x.association_id || '|' || x.game_id), '{}')
    from public.memberships m join public.appointments x on x.association_id = m.association_id and x.pid = m.pid
    join public.games g on g.association_id = x.association_id and g.id = x.game_id
    join public.rounds r on r.association_id = g.association_id and r.id = g.round_id and r.published
   where m.email = public.jwt_email() and not coalesce(m.rejected, false)
$$;

create or replace function own_rounds() returns text[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct r.association_id || '|' || r.id), '{}')
    from public.memberships m join public.appointments x on x.association_id = m.association_id and x.pid = m.pid
    join public.games g on g.association_id = x.association_id and g.id = x.game_id
    join public.rounds r on r.association_id = g.association_id and r.id = g.round_id and r.published
   where m.email = public.jwt_email() and not coalesce(m.rejected, false)
$$;

-- As in 0039, with renewed_year: it is set once someone has been a member.
drop policy if exists mem_delete on memberships;
create policy mem_delete on memberships for delete to authenticated using (
  assoc_open(association_id) and active = false
  and coalesce(deactivated, false) = false and coalesce(approved, false) = false
  and (officer_can(association_id, 'members')
    or (email = jwt_email() and renewed_year is null and not coalesce(rejected, false) and not coalesce(suspended, false))));

-- As in 0039, with the invitation.
drop policy if exists mem_insert on memberships;
create policy mem_insert on memberships for insert to authenticated with check (assoc_open(association_id) and (
  officer_can(association_id, 'members')
  or (officer_can(association_id, 'availability') and coalesce(non_member, false) and not active and invite is distinct from 'pending'
      and not coalesce(approved, false) and not coalesce(deactivated, false) and not coalesce(rejected, false)
      and not coalesce(suspended, false) and coalesce(membership, '') = '' and renewed_year is null and joined_year is null)
  or (email = jwt_email() and joining_open(association_id) and not active
      and not coalesce(approved, false) and not coalesce(deactivated, false) and not coalesce(non_member, false)
      and not coalesce(rejected, false) and not coalesce(suspended, false)
      and coalesce(membership, '') = '' and renewed_year is null and joined_year is null)));
