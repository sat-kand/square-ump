-- Batch 5, the rest: emailing a list of members, and copying their addresses, is written down like a download (EXP-2), and the Privacy policy
-- that says so. Run before the app that comes with it. Safe to run more than once.

-- As 0061, with two more kinds: EMAIL (an email draft was opened) and COPY (the addresses were copied).
create or replace function note_action(aid text, what text, about text, ref text, details jsonb default '{}', who text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare me text := coalesce(who, public.audit_actor()); extra text;
begin
  if what not in ('DOWNLOAD', 'EMAIL', 'COPY', 'ACCESS', 'IMPORT', 'SYNC', 'CONNECT', 'DISCONNECT') then raise exception 'Unknown kind of record: %', what; end if;
  select k into extra from jsonb_object_keys(details) k where k not in ('outcome', 'records', 'format', 'category', 'reason', 'token', 'started') limit 1;
  if extra is not null or octet_length(details::text) > 600 or length(coalesce(ref, '')) > 120 or details::text || coalesce(ref, '') ~ '[^\s"@]+@[^\s"@]+' then
    raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;
  insert into public.audit_log (association_id, actor, table_name, action, row_key, new_row)
  values (aid, me, about, what, ref, jsonb_strip_nulls(details) || jsonb_build_object('role', case
    when me like '(%' then 'Oxley Tech' when who is null and public.is_platform_admin() and not public.is_officer(aid) then 'platform owner'
    when exists (select 1 from public.officers o where o.association_id = aid and o.email = me and o.perms is null) then 'Full Admin'
    when exists (select 1 from public.officers o where o.association_id = aid and o.email = me) then 'admin' else 'none' end));
end $$;

-- As 0061, and: format 'email' or 'copy', for Full Admins, who are the only ones offered it. What is recorded is that it was started in
-- Square Ump and for how many people: never who, what the email says, or whether one was sent, which nobody here can know.
create or replace function record_export(aid text, list text, ref text, how_many integer, format text, token text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare me text := public.jwt_email(); act text := case format when 'email' then 'EMAIL' when 'copy' then 'COPY' else 'DOWNLOAD' end;
begin
  if me = '' or not coalesce(case when act <> 'DOWNLOAD' or list in ('members', 'availability', 'reports') then public.is_full_officer(aid) when list = 'attendance' then public.officer_can(aid, 'meetings') when list = 'allocations' then public.officer_can(aid, 'allocate') end, false) then
    raise exception 'You don’t have the permission to do this. A Full Admin can give it to you.' using errcode = '42501'; end if;
  if (list in ('members', 'availability', 'reports') and length(coalesce(ref, '')) not between 1 and 100)
     or (list = 'attendance' and act <> 'DOWNLOAD') or (list in ('availability', 'reports') and act = 'DOWNLOAD')                -- no such button
     or (list = 'attendance' and not exists (select 1 from public.meetings m where m.association_id = aid and m.id = ref))
     or (list = 'allocations' and not exists (select 1 from public.rounds r where r.association_id = aid and r.id = ref)) then raise exception 'Which list?' using errcode = 'check_violation'; end if;
  if coalesce(how_many, -1) not between 0 and 100000 or format is null or format not in ('csv', 'pdf', 'email', 'copy') or length(token) not between 8 and 60 then raise exception 'That can’t be recorded.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('export:' || me));
  if token is not null and exists (select 1 from public.audit_log l where l.association_id = aid and l.at > now() - interval '1 hour' and l.action = act and l.actor = me and l.new_row ->> 'token' = record_export.token) then return; end if;
  if (select count(*) from public.audit_log l where l.association_id = aid and l.actor = me and l.action in ('DOWNLOAD', 'EMAIL', 'COPY') and l.at > now() - interval '24 hours') >= 200 then
    raise exception 'Too many lists taken out today. Try again tomorrow.' using errcode = 'check_violation'; end if;
  perform public.note_action(aid, act, case list when 'members' then 'memberships' when 'attendance' then 'meetings' when 'allocations' then 'rounds' when 'reports' then 'match_reports' else list end, ref,
    case when act = 'DOWNLOAD' then jsonb_build_object('outcome', 'allowed', 'format', format) else '{"outcome":"started"}' end || jsonb_build_object('records', how_many, 'token', token));
end $$;
revoke execute on function record_export(text, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function record_export(text, text, text, integer, text, text) to authenticated;

-- The Privacy policy of 27 December 2026. The database records a sign-in tick only for a published version (0046).
insert into terms_versions (version) values ('2026-12-27') on conflict do nothing;
