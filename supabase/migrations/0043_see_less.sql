-- Low findings F45, 47, 51, 53, 59, 73 and 78. Safe to run with the app that is live now, and more than once.
-- 0044 finishes F45, F53 and F59 once the new app is live.

-- ----- F73, F51: helpers answer only people entitled to ask -----
revoke execute on function round_published(text, text), game_round_published(text, text) from public, anon, authenticated;
create or replace function appointed_to(aid text, gid text, p text) returns boolean language sql stable security definer set search_path = public
as $$ select (own_pid(aid, p) or is_officer(aid)) and game_round_published(aid, gid)
             and exists (select 1 from appointments where association_id = aid and game_id = gid and pid = p) $$;
create or replace function board_is_published(aid text, gid text) returns boolean language sql stable security definer set search_path = public
as $$ select in_assoc(aid) and exists (select 1 from games g join rounds r on r.association_id = g.association_id and r.id = g.round_id
                     where g.association_id = aid and g.id = gid and r.published and not coalesce(r.data ? 'publishedAlloc', false)) $$;
create or replace function round_editable(aid text, rid text) returns boolean language sql stable security definer set search_path = public
as $$
  with last as (
    select coalesce((select day from round_locked where association_id = aid and round_id = rid), round_last_day(aid, rid)) as day),
  tz as (select coalesce(nullif(config ->> 'timezone', ''), nullif(timezone, ''), 'Australia/Sydney') as zone from associations where id = aid)
  select (in_assoc(aid) or is_platform_admin()) and (
         exists (select 1 from round_reopens where association_id = aid and round_id = rid and until > now())
      or exists (select 1 from last, tz where last.day is null or (now() at time zone tz.zone)::date <= last.day + 7))
$$;

-- ----- F53: someone no longer a current member sees their own lines only -----
drop policy if exists app_read on appointments;
create policy app_read on appointments for select to authenticated using (
  association_id = any ((select officer_assocs())::text[])
  or (association_id = any ((select reader_assocs())::text[]) and board_is_published(association_id, game_id))
  or (association_id || '|' || game_id = any ((select own_games())::text[]) and own_pid(association_id, pid) and board_is_published(association_id, game_id)));

-- Their past rounds, with only their own names in the published copy.
create or replace function former_rounds(aid text) returns setof jsonb language sql stable security definer set search_path = public
as $$
  select to_jsonb(r) || jsonb_build_object('data',
      coalesce((select jsonb_object_agg(k, v) from jsonb_each(r.data) d(k, v) where k in ('dates', 'publishedAt', 'formats', 'season', 'changedAt', 'starts')), '{}'::jsonb)
      || case when r.data ? 'publishedAlloc' then jsonb_build_object('publishedAlloc', coalesce((
           select jsonb_object_agg(g.key, days.o)
             from jsonb_each(r.data -> 'publishedAlloc') g
             cross join lateral (select jsonb_object_agg(d.key, mine.l) as o from jsonb_each(g.value) d
               cross join lateral (select jsonb_agg(e) as l from jsonb_array_elements(d.value) e
                                    where jsonb_typeof(e) = 'object' and own_pid(aid, e ->> 'p')) mine
              where mine.l is not null) days
            where days.o is not null), '{}'::jsonb)) else '{}'::jsonb end)
    from rounds r where r.association_id = aid and r.published and aid || '|' || r.id = any (own_rounds())
$$;
revoke execute on function former_rounds(text) from public, anon;
grant execute on function former_rounds(text) to authenticated;

-- ----- F78: the season calendar is for current members, like the fixtures; an uploader is never named by email -----
do $$ declare t text; begin
  foreach t in array array['seasons', 'groups', 'grades'] loop
    execute format('drop policy if exists %1$s_read on %1$I', t);
    execute format('create policy %1$s_read on %1$I for select to authenticated using (association_id = any ((select reader_assocs())::text[]) or is_platform_admin())', t);
  end loop;
end $$;
create or replace function hide_uploader_email() returns trigger language plpgsql set search_path = public as $$
begin
  if new.data #>> '{uploaded,by}' like '%@%' then new.data := new.data #- '{uploaded,by}'; end if;
  return new;
end $$;
drop trigger if exists hide_uploader_email on seasons;
create trigger hide_uploader_email before insert or update on seasons for each row execute function hide_uploader_email();
update seasons set data = data #- '{uploaded,by}' where data #>> '{uploaded,by}' like '%@%';

-- ----- F47: who called a meeting is in the audit of the database, not on a row every member reads -----
create or replace function hide_meeting_caller() returns trigger language plpgsql set search_path = public as $$
begin new.created_by := null; return new; end $$;
drop trigger if exists hide_meeting_caller on meetings;
create trigger hide_meeting_caller before insert or update on meetings for each row execute function hide_meeting_caller();
update meetings set created_by = null where created_by is not null;

-- ----- F59: the online link, kept where only Meetings admins read it (0044 moves it there) -----
create table if not exists meeting_links (
  association_id text not null,
  meeting_id     text not null,
  link           text not null,
  primary key (association_id, meeting_id),
  foreign key (association_id, meeting_id) references meetings (association_id, id) on delete cascade deferrable initially deferred
);
alter table meeting_links enable row level security;
drop policy if exists ml_read on meeting_links;
create policy ml_read on meeting_links for select to authenticated using (officer_can(association_id, 'meetings'));
revoke all on meeting_links from anon, authenticated;
grant select on meeting_links to authenticated;
grant all on meeting_links to service_role;

create or replace function meeting_join_online(aid text, mid text) returns text
language plpgsql security definer set search_path = public as $$
declare m meetings; w record; url text;
begin
  select * into m from meetings where association_id = aid and id = mid;
  if m.id is null or not meeting_visible(aid, mid) then raise exception 'not_member'; end if;
  url := coalesce((select link from meeting_links where association_id = aid and meeting_id = mid), m.link);
  if m.mode = 'in_person' or url is null then raise exception 'not_online'; end if;
  select * into w from meeting_window(aid, mid);
  if now() < w.opens then raise exception 'not_yet'; end if;
  if now() > w.closes then raise exception 'over'; end if;
  perform set_config('app.meeting_checkin', '1', true);
  insert into meeting_attendance (association_id, meeting_id, email, attended) values (aid, mid, jwt_email(), 'online')
    on conflict (association_id, meeting_id, email) do update set attended = coalesce(meeting_attendance.attended, 'online');
  return url;
end $$;

-- ----- F45: join answers, kept where only their owner and admins who handle members or allocation read them -----
create table if not exists member_answers (
  association_id text not null,
  email          text not null,
  data           jsonb not null,
  primary key (association_id, email),
  foreign key (association_id, email) references memberships (association_id, email) on delete cascade on update cascade deferrable initially deferred
);
alter table member_answers enable row level security;
drop policy if exists mans_read on member_answers;
create policy mans_read on member_answers for select to authenticated using (email = jwt_email() or officer_sees_members(association_id));
revoke all on member_answers from anon, authenticated;
grant select on member_answers to authenticated;
grant all on member_answers to service_role;
create or replace function join_answers(m memberships) returns jsonb language sql stable set search_path = public
as $$ select data from member_answers where association_id = m.association_id and email = m.email $$;
revoke execute on function join_answers(memberships) from public, anon;
grant execute on function join_answers(memberships) to authenticated;
