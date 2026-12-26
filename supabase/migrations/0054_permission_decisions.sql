-- The permission decisions of 26 December 2026 that were still to build (docs/security/PERMISSION-MATRIX.md, section 7):
-- ADM-1, ADM-3, ALC-1, ASC-3 (first half), AVL-1, AVL-2, AVL-4, EXP-2, MEM-6, MEM-7, MEM-10, NOT-2, PRO-8, REP-5 (first half), WDR-2.
-- Run BEFORE the app is merged, after 0053: the app that is live now keeps working. 0055 follows after the merge.
-- Safe to run more than once.

-- ===== ADM-3: admin rights pause while the person's own membership is suspended or rejected =====
-- Declining an invitation is their own choice and pauses nothing: an admin need not be a member. An association is never left
-- without a Full Admin: one who has no other working beside them keeps their rights.
create or replace function membership_stopped(aid text, e text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.memberships m where m.association_id = aid and m.email = e
         and (coalesce(m.suspended, false) or (coalesce(m.rejected, false) and m.invite is distinct from 'declined'))) $$;
revoke execute on function membership_stopped(text, text) from public, anon, authenticated;

-- The admin rights of the person asking, as they stand now. Every check below goes through this one.
create or replace function my_officers() returns setof public.officers language plpgsql stable security definer set search_path = ''
as $$
declare me text := public.jwt_email();
begin
  if me = '' then return; end if;
  return query select o.* from public.officers o
   where o.email = me
     and (not public.membership_stopped(o.association_id, o.email)
          or (o.perms is null and not exists (select 1 from public.officers x where x.association_id = o.association_id and x.perms is null
                and x.email <> o.email and not public.membership_stopped(x.association_id, x.email))));
end $$;
revoke execute on function my_officers() from public, anon, authenticated;

create or replace function is_officer(aid text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.my_officers() where association_id = aid) $$;
create or replace function is_full_officer(aid text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.my_officers() where association_id = aid and perms is null) $$;
create or replace function officer_can(aid text, p text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.my_officers() where association_id = aid and (perms is null or p = any (perms))) $$;
create or replace function officer_assocs() returns text[] language sql stable security definer set search_path = ''
as $$ select coalesce(array_agg(association_id), '{}') from public.my_officers() $$;
create or replace function officer_sees_members(aid text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.my_officers() where association_id = aid and (perms is null or perms && array['members','allocate','availability'])) $$;
create or replace function officer_of_person(p text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.my_officers() o join public.memberships m on m.association_id = o.association_id
        where m.email = p and m.details_shared and (o.perms is null or 'members' = any (o.perms))) $$;
-- The associations where the person asking is a Full Admin or has one of these permissions. For lists: asked once for the whole
-- read, not once for each row.
create or replace function officers_with(any_of text[]) returns text[] language sql stable security definer set search_path = ''
as $$ select coalesce(array_agg(association_id), '{}') from public.my_officers() where perms is null or perms && any_of $$;
revoke execute on function officers_with(text[]) from public, anon, authenticated;
grant execute on function officers_with(text[]) to authenticated;
-- AVL-4: someone else's answers are for Availabilities and Allocate; Members no longer.
create or replace function edits_availability(aid text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.my_officers() where association_id = aid and (perms is null or perms && array['availability','allocate'])) $$;
create or replace function member_card(m memberships)
 RETURNS SETOF people
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER ROWS 1
 SET search_path TO 'public'
AS $function$
declare r memberships; p people; o officers; own boolean; shown boolean; sees_all boolean; contact boolean; d jsonb;
begin
  select * into r from memberships x where x.association_id = m.association_id and x.email = m.email;
  own := r.email = jwt_email();
  if not own then select * into o from my_officers() x where x.association_id = r.association_id; end if;
  if own is null or (not own and o.email is null) then return; end if;
  shown := r.details_shared or coalesce(r.invite = 'pending', false);
  sees_all := own or (shown and (o.perms is null or 'members' = any (o.perms)));
  contact := own or (shown and (o.perms is null or o.perms && array['members','allocate','availability']));
  select * into p from people x where x.email = r.email;
  if not own and r.invite = 'pending' and not r.details_shared then
    select x.data into d from invite_details x where x.association_id = r.association_id and x.email = r.email;
    p.dob := nullif(d ->> 'dob', '')::date;
    p.address := nullif(d ->> 'address', '');
    p.phone := nullif(d ->> 'phone', '');
    p.accreditation := nullif(d ->> 'accreditation', '');
    p.accreditation_provider := nullif(d ->> 'accreditation_provider', '');
  end if;
  if not sees_all then p.dob := null; p.address := null; end if;
  if not contact then p.phone := null; p.accreditation := null; p.accreditation_provider := null; end if;
  return next p;
end $function$;

-- ===== ADM-1: who the admins are is for a Full Admin; every admin sees their own line =====
drop policy if exists off_read on officers;
create policy off_read on officers for select to authenticated using (
  (email = jwt_email() and association_id = any ((select officer_assocs())::text[])) or is_full_officer(association_id));

-- ===== ALC-1: drafts, and the working board, are for Allocate, Publish and Availabilities =====
drop policy if exists rounds_read on rounds;
create policy rounds_read on rounds for select to authenticated using (association_id = any ((select officers_with('{allocate,publish,availability}'))::text[])
  or (published and association_id = any ((select reader_assocs())::text[])));
drop policy if exists app_read on appointments;
create policy app_read on appointments for select to authenticated using (association_id = any ((select officers_with('{allocate,publish,availability}'))::text[])
  or (association_id = any ((select reader_assocs())::text[]) and board_is_published(association_id, game_id))
  or ((association_id || '|' || game_id) = any ((select own_games())::text[]) and own_pid(association_id, pid) and board_is_published(association_id, game_id)));

-- ===== PRO-8: join answers are for the person and for Members =====
drop policy if exists mans_read on member_answers;
create policy mans_read on member_answers for select to authenticated using (email = (select jwt_email()) or association_id = any ((select officers_with('{members}'))::text[]));

-- ===== The long lists: the same people as before, asked once and not for every row =====
drop policy if exists mem_read on memberships;
create policy mem_read on memberships for select to authenticated using (email = (select jwt_email()) or association_id = any ((select officer_assocs())::text[]));
drop policy if exists av_read on availability;
create policy av_read on availability for select to authenticated using (email = (select jwt_email()) or association_id = any ((select officers_with('{members,allocate,availability}'))::text[]));
drop policy if exists my_read on membership_years;
create policy my_read on membership_years for select to authenticated using (email = (select jwt_email()) or association_id = any ((select officers_with('{members,allocate,availability}'))::text[]));
drop policy if exists wd_read on withdrawals;
create policy wd_read on withdrawals for select to authenticated using (association_id = any ((select officers_with('{members,allocate,availability}'))::text[]));
drop policy if exists mr_read on match_reports;
create policy mr_read on match_reports for select to authenticated using (email = (select jwt_email()) or association_id = any ((select officers_with('{reports}'))::text[]));
drop policy if exists ma_read on meeting_attendance;
create policy ma_read on meeting_attendance for select to authenticated using (email = (select jwt_email()) or association_id = any ((select officers_with('{meetings}'))::text[]));
drop policy if exists game_notes_read on game_notes;
create policy game_notes_read on game_notes for select to authenticated using (association_id = any ((select officer_assocs())::text[]));

-- ===== ASC-3: the settings are for members and admins; the others get what their own place needs =====
-- What anyone who may join sees of an association.
create or replace function assoc_card(a public.associations) returns jsonb language sql stable set search_path = ''
as $$ select jsonb_build_object('id', a.id, 'name', a.name, 'plan', a.plan, 'site', a.site, 'week_start', a.week_start,
      'config', coalesce(a.config, '{}'::jsonb) - array['availImport', 'memberImport', 'reportForm', 'groups', 'gradeGroups', 'gradeComps', 'groupChoices', 'about', 'contact', 'publicPage']) $$;
revoke execute on function assoc_card(public.associations) from public, anon, authenticated;
create or replace function association_cards(ids text[] default null) returns setof jsonb language sql stable security definer set search_path = ''
as $$ select public.assoc_card(a) from public.associations a where a.plan in ('trial', 'active') and (ids is null or a.id = any (ids)) order by a.name $$;
-- The associations the person has a place in. Whole for a member or an admin. Someone suspended or former gets the card and what
-- showing their own past games and reports needs; someone waiting, rejected or declined the card alone.
create or replace function own_associations(ids text[] default null) returns setof jsonb language sql stable security definer set search_path = ''
as $$
  select case when a.id = any (r.readers) or public.is_platform_admin() then to_jsonb(a)
              when m.email is not null and not coalesce(m.rejected, false) and (coalesce(m.suspended, false) or m.renewed_year is not null)
                then jsonb_set(public.assoc_card(a), '{config}', (public.assoc_card(a) -> 'config') || coalesce((select jsonb_object_agg(k, v) from jsonb_each(a.config) c(k, v)
                       where k in ('groups', 'gradeGroups', 'gradeComps', 'reportForm')), '{}'::jsonb) || jsonb_build_object('alerts', coalesce(a.notify_email, '') <> ''))
              else public.assoc_card(a) end
    from (select public.reader_assocs() as readers) r cross join public.associations a
    left join public.memberships m on m.association_id = a.id and m.email = public.jwt_email() and m.email <> ''
   where (ids is null or a.id = any (ids)) and (m.email is not null or a.id = any (r.readers) or (ids is not null and public.is_platform_admin()))
$$;
revoke execute on function own_associations(text[]) from public, anon, authenticated;
grant execute on function own_associations(text[]) to authenticated;
create or replace function start_context()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with mine as (
    select association_id from memberships where email = jwt_email()
    union
    select association_id from officers where email = jwt_email()
  )
  select jsonb_build_object(
    'memberships', coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object('people', to_jsonb(p)))
                             from memberships m left join people p on p.email = m.email where m.email = jwt_email()), '[]'::jsonb),
    'officers',    coalesce((select jsonb_agg(jsonb_build_object('association_id', o.association_id, 'perms', to_jsonb(o.perms)))
                             from officers o where o.email = jwt_email()), '[]'::jsonb),
    'associations', coalesce((select jsonb_agg(a) from own_associations() a), '[]'::jsonb),
    'defaults',    coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'enabled_by_default', f.enabled_by_default)) from feature_flags f), '[]'::jsonb),
    'flags',       coalesce((select jsonb_agg(jsonb_build_object('association_id', af.association_id, 'key', af.key, 'enabled', af.enabled))
                             from association_flags af where af.association_id in (select association_id from mine)), '[]'::jsonb),
    'owner',       case when is_platform_admin() then jsonb_build_object('waiting', (select count(*) from feedback where status = 'new')) end
  );
$function$;

-- ===== AVL-1: a former member asks to join before giving availability =====
create or replace function can_give_availability(aid text) returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.memberships m join public.associations a on a.id = m.association_id
     where m.association_id = aid and m.email = public.jwt_email()
       and not coalesce(m.rejected, false) and not coalesce(m.suspended, false)
       and not (coalesce(m.non_member, false) and m.renewed_year is not null)
       and (coalesce(m.approved, false) or coalesce(m.active, false) or coalesce(m.deactivated, false)
            or a.config #>> '{joining,membershipRequired}' = 'false'))
$$;

-- ===== AVL-2, WDR-2: a day that has passed is fixed =====
-- Today where the association is.
create or replace function assoc_today(aid text) returns date language sql stable security definer set search_path = ''
as $$ select (now() at time zone public.safe_zone(coalesce(nullif(a.config ->> 'timezone', ''), nullif(a.timezone, ''), 'Australia/Sydney')))::date from public.associations a where a.id = aid $$;
revoke execute on function assoc_today(text) from public, anon, authenticated;
grant execute on function assoc_today(text) to authenticated;
-- A whole season is saved at once, so past days are put back as they were and the rest of the save goes through.
create or replace function keep_past_answers() returns trigger language plpgsql set search_path = '' as $$
declare today text; was jsonb; now_ jsonb;
begin
  if current_user <> 'authenticated' or public.is_platform_admin() or jsonb_typeof(new.data) is distinct from 'object' then return new; end if;
  today := public.assoc_today(new.association_id)::text;
  was := case when tg_op = 'UPDATE' and jsonb_typeof(old.data -> 'days') = 'object' then old.data -> 'days' else '{}' end;
  now_ := case when jsonb_typeof(new.data -> 'days') = 'object' then new.data -> 'days' else '{}' end;
  if was = now_ then return new; end if;
  now_ := coalesce((select jsonb_object_agg(k, v) from jsonb_each(now_) d(k, v) where not (k ~ ':\d{4}-\d{2}-\d{2}$' and right(k, 10) < today)), '{}'::jsonb)
       || coalesce((select jsonb_object_agg(k, v) from jsonb_each(was) d(k, v) where k ~ ':\d{4}-\d{2}-\d{2}$' and right(k, 10) < today), '{}'::jsonb);
  if now_ <> '{}' or new.data ? 'days' then new.data := new.data || jsonb_build_object('days', now_); end if;      -- a sheet emptied of its days stays as it was sent
  return new;
end $$;
revoke execute on function keep_past_answers() from public, anon, authenticated;
drop trigger if exists keep_past_answers on availability;
create trigger keep_past_answers before insert or update on availability for each row execute function keep_past_answers();

create or replace function pull_out_ahead(aid text, d jsonb) returns boolean language sql stable set search_path = ''
as $$ select not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(d -> 'games') = 'array' then d -> 'games' else '[]' end) g
                          where coalesce(g ->> 'date', '') < public.assoc_today(aid)::text) $$;
revoke execute on function pull_out_ahead(text, jsonb) from public, anon, authenticated;
grant execute on function pull_out_ahead(text, jsonb) to authenticated;
drop policy if exists wd_ins on withdrawals;
create policy wd_ins on withdrawals for insert to authenticated with check (assoc_open(association_id) and email = jwt_email() and handled = false
  and pid = (select m.pid from memberships m where m.association_id = withdrawals.association_id and m.email = jwt_email())
  and (association_id = any ((select reader_assocs())::text[])
       or exists (select 1 from unnest((select own_games())::text[]) k where starts_with(k, withdrawals.association_id || '|')))
  and pull_out_ok(data) and pull_out_ahead(association_id, data));

-- ===== NOT-2: only a pull-out sets off an alert email =====
create or replace function may_alert(aid text, address text) returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.withdrawals w where w.association_id = aid and w.email = public.jwt_email() and w.email <> '' and w.created_at > now() - interval '1 hour')
         and exists (select 1 from public.associations a where a.id = aid and a.notify_email = address and address <> '') $$;
revoke execute on function may_alert(text, text) from public, anon, authenticated;
grant execute on function may_alert(text, text) to authenticated;
-- As in 0033 and later; an empty address is filled in here.
create or replace function limit_mail()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if jwt_email() = '' then return new; end if;
  new.sender := jwt_email();
  if new.to_email = '' then new.to_email := coalesce((select a.notify_email from associations a where a.id = new.association_id), ''); end if;   -- someone who may not see the address
  new.created_at := now();
  if (select count(*) from mail_queue where sender = new.sender and created_at > now() - interval '24 hours') >= 50 then
    raise exception 'Too many emails today.' using errcode = 'check_violation';
  end if;
  return new;
end $function$;
drop policy if exists mq_ins on mail_queue;
create policy mq_ins on mail_queue for insert to authenticated with check (assoc_open(association_id) and may_alert(association_id, to_email));

-- ===== MEM-6, MEM-7: nobody approves themselves, but a Full Admin; nobody at all lifts their own suspension =====
create or replace function guard_own_status() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' or public.is_platform_admin() or coalesce(new.email, old.email) <> public.jwt_email() then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' and coalesce(old.suspended, false) and (tg_op = 'DELETE' or not coalesce(new.suspended, false)) then
    raise exception 'You cannot lift your own suspension. Another Full Admin can, or Oxley Tech.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if not public.is_full_officer(new.association_id) and (case when tg_op = 'INSERT' then coalesce(new.approved, false) or coalesce(new.active, false)
       else new.approved is distinct from old.approved or new.active is distinct from old.active or new.deactivated is distinct from old.deactivated or new.rejected is distinct from old.rejected end) then
    raise exception 'You cannot decide about your own membership. Another admin can.';
  end if;
  return new;
end $$;
revoke execute on function guard_own_status() from public, anon, authenticated;
drop trigger if exists guard_own_status on memberships;
create trigger guard_own_status before insert or update or delete on memberships for each row execute function guard_own_status();

-- ===== MEM-10: a member leaves by themselves when they have no games to come =====
-- They become a former member: off the list, with their past games and reports as they were. Admin rights are separate and stay.
create or replace function leave_association(aid text) returns void language plpgsql security definer set search_path = ''
as $$
declare m public.memberships; today text;
begin
  select * into m from public.memberships x where x.association_id = aid and x.email = public.jwt_email() and x.email <> '' for update;
  if m.email is null or not public.assoc_open(aid) or not public.on_members_list(m) or coalesce(m.suspended, false) then
    raise exception 'There is no membership here to leave.';
  end if;
  today := public.assoc_today(aid)::text;
  if exists (select 1 from public.appointments p join public.games g on g.association_id = p.association_id and g.id = p.game_id
               join public.rounds r on r.association_id = g.association_id and r.id = g.round_id and r.published
              where p.association_id = aid and p.pid = m.pid and p.date::text >= today
                and jsonb_typeof(r.data -> 'publishedAlloc') is distinct from 'object')      -- only what was published counts; the board may have moved on
     or exists (select 1 from public.rounds r, jsonb_each(case when jsonb_typeof(r.data -> 'publishedAlloc') = 'object' then r.data -> 'publishedAlloc' else '{}' end) g,
                  jsonb_each(case when jsonb_typeof(g.value) = 'object' then g.value else '{}' end) d,
                  jsonb_array_elements(case when jsonb_typeof(d.value) = 'array' then d.value else '[]' end) a
                 where r.association_id = aid and r.published and d.key >= today and a ->> 'p' = m.pid) then
    raise exception 'You have games to come here. Pull out of them first, or ask the association.' using hint = 'games_to_come';
  end if;
  perform set_config('su.answering', 'on', true);
  update public.memberships set approved = false, active = false, deactivated = false, non_member = true, invite = null where association_id = aid and email = m.email;
  perform set_config('su.answering', '', true);
end $$;
revoke execute on function leave_association(text) from public, anon, authenticated;
grant execute on function leave_association(text) to authenticated;

-- ===== REP-5: only a Full Admin removes a match report, and says why =====
create or replace function remove_report(aid text, gid text, p text, reason text) returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_full_officer(aid) or not public.assoc_open(aid) then raise exception 'Only a Full Admin can remove a report.' using errcode = '42501'; end if;
  if length(btrim(coalesce(reason, ''))) not between 3 and 500 then raise exception 'Say why the report is removed, in 3 to 500 letters.'; end if;
  delete from public.match_reports where association_id = aid and game_id = gid and pid = p;
  if not found then raise exception 'That report is not there any more.'; end if;
  -- The change history keeps the report as it was; the reason goes beside it.
  update public.audit_log set new_row = jsonb_build_object('reason', btrim(reason))
   where id = (select max(l.id) from public.audit_log l where l.table_name = 'match_reports' and l.association_id = aid and l.actor = public.jwt_email() and l.new_row is null);
end $$;
revoke execute on function remove_report(text, text, text, text) from public, anon, authenticated;
grant execute on function remove_report(text, text, text, text) to authenticated;
drop policy if exists mr_del on match_reports;
create policy mr_del on match_reports for delete to authenticated using (is_full_officer(association_id) and assoc_open(association_id));

-- ===== ASC-9: Members admins get the Membership form page, without the start of the membership year =====
create or replace function guard_assoc_perms()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare k text; need text;
begin
  if is_platform_admin() or is_full_officer(old.id) then return new; end if;
  if new.name is distinct from old.name or new.notify_email is distinct from old.notify_email
     or new.week_start is distinct from old.week_start or new.playhq_org_id is distinct from old.playhq_org_id
     or new.timezone is distinct from old.timezone then
    raise exception 'Only a Full Admin can change the association''s settings';
  end if;
  -- When the membership year starts moves everyone's renewal, so it is not part of how people join (ASC-4, ASC-9).
  if coalesce(new.config #>> '{membership,yearStart}', '7') <> coalesce(old.config #>> '{membership,yearStart}', '7') then             -- 7: July, when it was never set
    raise exception 'Only a Full Admin can change when the membership year starts';
  end if;
  for k in select jsonb_object_keys(coalesce(old.config, '{}') || coalesce(new.config, '{}')) loop
    continue when (new.config -> k) is not distinct from (old.config -> k);
    -- Groups decide how rounds are built, so they belong to whoever allocates or looks after availability.
    -- A key not listed here is Full Admin only, so a new setting is closed until someone opens it.
    need := case
      when k = 'updatedAt' then null
      when k in ('groups', 'gradeGroups', 'gradeComps', 'groupChoices') then 'allocation'
      when k = 'availImport' then 'availability'
      when k in ('joining', 'membership', 'memberImport') then 'members'
      when k = 'reportForm' then 'reports'
      else 'full' end;
    if need = 'full'
       or (need = 'allocation' and not (officer_can(old.id, 'allocate') or officer_can(old.id, 'availability')))
       or (need not in ('full', 'allocation') and not officer_can(old.id, need)) then
      raise exception 'You do not have permission to change %', k;
    end if;
  end loop;
  return new;
end $function$;

-- ===== EXP-2: who downloaded a list of members, which, and when =====
create or replace function record_download(aid text, list text, people integer) returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_full_officer(aid) then raise exception 'Only a Full Admin can download the members list.' using errcode = '42501'; end if;
  if length(coalesce(list, '')) not between 1 and 100 then raise exception 'Which list?'; end if;
  if (select count(*) from public.audit_log l where l.association_id = aid and l.actor = public.jwt_email() and l.action = 'DOWNLOAD' and l.at > now() - interval '24 hours') >= 200 then
    raise exception 'Too many downloads today. Try again tomorrow.' using errcode = 'check_violation';
  end if;
  insert into public.audit_log (association_id, actor, table_name, action, row_key, new_row)
  values (aid, public.jwt_email(), 'memberships', 'DOWNLOAD', list, jsonb_build_object('people', people));
end $$;
revoke execute on function record_download(text, text, integer) from public, anon, authenticated;
grant execute on function record_download(text, text, integer) to authenticated;
