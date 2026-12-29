-- Meeting minutes, and each person's associations with the meetings held while they were a member, past ones included
-- (owner, 27 December 2026; matrix MTG-2, MTG-7, MTG-8, MEM-15). Run before or after the app. Safe to run more than once.

-- ===== The membership year a date falls in =====
create or replace function membership_year_at(config jsonb, d date) returns integer language sql immutable set search_path = ''
as $$ select extract(year from d)::integer - case when extract(month from d)
  < case when config #>> '{membership,yearStart}' ~ '^([1-9]|1[0-2])$' then (config #>> '{membership,yearStart}')::integer else 7 end then 1 else 0 end $$;
revoke execute on function membership_year_at(jsonb, date) from public, anon, authenticated;
create or replace function membership_year_of(config jsonb) returns integer language sql stable set search_path = ''
as $$ select public.membership_year_at(config, (now() at time zone public.safe_zone(coalesce(nullif(config ->> 'timezone', ''), 'Australia/Sydney')))::date) $$;     -- an unknown zone: Sydney, as everywhere

-- ===== The day a membership stopped =====
-- membership_years keeps who was on the list for a whole year. This keeps the last day of someone who left, was taken off or was
-- suspended during it, so they still see what was held until then. Read only by the functions below.
create table if not exists membership_ends (
  association_id text not null references associations(id) on delete cascade,
  year integer not null, email text not null references people(email) on update cascade on delete cascade,
  until date not null, how text not null check (how in ('left', 'removed', 'suspended')),
  primary key (association_id, email, year));
alter table membership_ends enable row level security;
alter table membership_ends force row level security;
revoke all on membership_ends from public, anon, authenticated;
grant all on membership_ends to service_role;

create or replace function keep_membership_end() returns trigger language plpgsql security definer set search_path = ''
as $$
declare aid text := coalesce(new.association_id, old.association_id); c jsonb; cur integer;
        was boolean := tg_op <> 'INSERT' and public.on_members_list(old); still boolean := tg_op <> 'DELETE' and public.on_members_list(new);
begin
  if tg_op = 'UPDATE' and was = still and coalesce(old.suspended, false) = coalesce(new.suspended, false) then return null; end if;
  select a.config into c from public.associations a where a.id = aid;
  if c is null then return null; end if;                                                        -- the association itself is going
  cur := public.membership_year_of(c);
  if still and not coalesce(new.suspended, false) then delete from public.membership_ends e where e.association_id = aid and e.email = new.email and e.year = cur; return null; end if;
  if not was or old.renewed_year is distinct from cur or (tg_op = 'UPDATE' and new.invite = 'declined')
     or not exists (select 1 from public.people p where p.email = old.email) then return null; end if;      -- never a member this year; or the person is being deleted
  insert into public.membership_ends as e (association_id, year, email, until, how)
    values (aid, cur, old.email, public.assoc_today(aid), case when still then 'suspended' when public.jwt_email() = old.email then 'left' else 'removed' end)
    on conflict (association_id, email, year) do update set how = excluded.how;                  -- suspended, then taken off: the first day stands
  return null;
end $$;
revoke execute on function keep_membership_end() from public, anon, authenticated;
drop trigger if exists trg_keep_membership_end on memberships;
create trigger trg_keep_membership_end after insert or update or delete on memberships for each row execute function keep_membership_end();

-- Suspended before today: the day is not known, so nothing of this year; earlier years stay theirs.
insert into membership_ends (association_id, year, email, until, how)
  select m.association_id, y.year, m.email, date '1900-01-01', 'suspended' from memberships m join associations a on a.id = m.association_id
    join membership_years y on y.association_id = m.association_id and y.email = m.email and y.year = membership_year_of(a.config)
   where coalesce(m.suspended, false) on conflict do nothing;

-- The association moves its year's start (0028): these move with it.
create or replace function move_membership_year() returns trigger language plpgsql security definer set search_path = public as $$
declare was integer := membership_year_of(old.config); cur integer := membership_year_of(new.config);
begin
  if was = cur then return null; end if;
  update memberships set renewed_year = renewed_year + cur - was, joined_year = joined_year + cur - was where association_id = new.id and renewed_year is not null;
  delete from membership_years where association_id = new.id and year = was;
  delete from membership_ends where association_id = new.id and year = cur;
  update membership_ends set year = cur where association_id = new.id and year = was;
  return null;
end $$;

-- ===== Which meetings are for me =====
-- The one answer to it. Office bearers': only while linked as one. All members': held in the year in progress for a member now
-- (renewal pending included), and in any other year they were a member, up to the day that stopped.
create or replace function meeting_for_me(aid text, aud text, held date) returns boolean language sql stable security definer set search_path = ''
as $$ select case aud when 'bearers' then public.is_office_bearer(aid) when 'all' then exists (
    select 1 from public.associations a cross join lateral (select public.membership_year_at(a.config, held) as y, public.membership_year_of(a.config) as cur) t
     where a.id = aid and (t.y >= t.cur and public.is_approved_member(aid)
       or exists (select 1 from public.membership_years m where m.association_id = aid and m.email = public.jwt_email() and m.year = t.y)
          and not exists (select 1 from public.membership_ends e where e.association_id = aid and e.email = public.jwt_email() and e.year = t.y)
       or exists (select 1 from public.membership_ends e where e.association_id = aid and e.email = public.jwt_email() and e.year = t.y and held <= e.until)))
  else false end $$;
revoke execute on function meeting_for_me(text, text, date) from public, anon, authenticated;
grant execute on function meeting_for_me(text, text, date) to authenticated;

-- Reading the table, replying and checking in stay with members of today.
drop policy if exists mt_read on meetings;
create policy mt_read on meetings for select to authenticated using (
  officer_can(association_id, 'meetings') or (audience = 'all' and is_officer(association_id))
  or (is_approved_member(association_id) and meeting_for_me(association_id, audience, meeting_date)));
create or replace function meeting_visible(aid text, mid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from meetings m where m.association_id = aid and m.id = mid
                     and ((m.audience = 'all' and is_officer(aid)) or (is_approved_member(aid) and meeting_for_me(aid, m.audience, m.meeting_date)))) $$;

-- ===== Minutes =====
create table if not exists meeting_minutes (
  association_id text not null, meeting_id text not null,
  items jsonb not null,                                       -- [{ "title": "Finals", "text": "…" }]
  version integer not null default 1,                         -- goes up with each save, so two people never overwrite each other unseen
  saved_by text not null, saved_at timestamptz not null default now(),      -- a name, never an address
  published_at timestamptz,                                   -- empty: for the admins to review
  primary key (association_id, meeting_id),
  foreign key (association_id, meeting_id) references meetings (association_id, id) on delete cascade);
alter table meeting_minutes enable row level security;
alter table meeting_minutes force row level security;
drop policy if exists mm_read on meeting_minutes;
create policy mm_read on meeting_minutes for select to authenticated using (association_id = any ((select officers_with('{meetings}'))::text[]));
revoke all on meeting_minutes from public, anon, authenticated;
grant select on meeting_minutes to authenticated;             -- written only by save_minutes
grant all on meeting_minutes to service_role;
drop trigger if exists limit_row on meeting_minutes;
create trigger limit_row before insert or update on meeting_minutes for each row execute function limit_size('', '200000');

-- Who saved or published them, and when. Not what they say: they are kept whole beside the meeting.
create or replace function audit_minutes() returns trigger language plpgsql security definer set search_path = ''
as $$
declare r public.meeting_minutes := case when tg_op = 'DELETE' then old else new end;
begin
  insert into public.audit_log (association_id, actor, table_name, action, row_key, new_row)
    values (r.association_id, public.audit_actor(), 'meeting_minutes', tg_op, r.meeting_id, jsonb_build_object('version', r.version, 'published', r.published_at is not null));
  return null;
end $$;
revoke execute on function audit_minutes() from public, anon, authenticated;
drop trigger if exists audit_meeting_minutes on meeting_minutes;
create trigger audit_meeting_minutes after insert or update or delete on meeting_minutes for each row execute function audit_minutes();

-- Save for the other admins to review, or publish. Published minutes stay published when they are corrected.
-- seen: the version on screen (0: none yet). Someone saved since: refused, with nothing lost on either side.
create or replace function save_minutes(aid text, mid text, items jsonb, publish boolean, seen integer) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare had public.meeting_minutes; w record; mine text; r public.meeting_minutes;
begin
  if not public.officer_can(aid, 'meetings') then raise exception 'Minutes need the Meetings permission.' using errcode = '42501'; end if;
  if not public.assoc_open(aid) then raise exception 'This association is read-only.' using errcode = '42501'; end if;
  perform 1 from public.meetings m where m.association_id = aid and m.id = mid for update;      -- two saves of one meeting wait for each other
  if not found then raise exception 'This meeting is not there any more.' using errcode = 'P0001'; end if;
  select * into w from public.meeting_window(aid, mid);
  if now() < w.opens then raise exception 'Minutes can be written once the meeting starts.' using errcode = 'P0001'; end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 60 then raise exception 'Minutes need between 1 and 60 items.' using errcode = 'check_violation'; end if;
  if exists (select 1 from jsonb_array_elements(items) i where jsonb_typeof(i) <> 'object' or jsonb_typeof(i -> 'title') is distinct from 'string' or jsonb_typeof(i -> 'text') is distinct from 'string'
             or length(btrim(i ->> 'title')) not between 1 and 200 or length(i ->> 'text') > 5000 or i - 'title' - 'text' <> '{}') then
    raise exception 'Each item needs a heading of up to 200 letters, and up to 5,000 letters of notes.' using errcode = 'check_violation'; end if;
  if publish and not exists (select 1 from jsonb_array_elements(items) i where btrim(i ->> 'text') <> '') then raise exception 'Write something before publishing.' using errcode = 'check_violation'; end if;
  select * into had from public.meeting_minutes x where x.association_id = aid and x.meeting_id = mid;
  if coalesce(had.version, 0) <> coalesce(seen, -1) then
    raise exception '% saved these minutes while you were writing. Copy your changes, then reload the page.', coalesce(had.saved_by, 'Another admin') using errcode = 'P0001', hint = 'minutes_changed'; end if;
  mine := coalesce((select nullif(btrim(coalesce(p.name, concat_ws(' ', p.first_name, p.last_name))), '') from public.people p where p.email = public.jwt_email()), 'An admin');
  insert into public.meeting_minutes as x (association_id, meeting_id, items, saved_by, published_at) values (aid, mid, save_minutes.items, mine, case when publish then now() end)
    on conflict (association_id, meeting_id) do update set items = excluded.items, saved_by = excluded.saved_by, saved_at = now(), version = x.version + 1, published_at = coalesce(x.published_at, excluded.published_at)
    returning * into r;
  return to_jsonb(r) - 'association_id';
end $$;
revoke execute on function save_minutes(text, text, jsonb, boolean, integer) from public, anon, authenticated;
grant execute on function save_minutes(text, text, jsonb, boolean, integer) to authenticated;

-- ===== What a person sees of their associations =====
-- The ones they were a member of and are not now: how it ended, and when, where that is known.
create or replace function my_past_associations() returns table (association_id text, name text, how text, until date) language sql stable security definer set search_path = ''
as $$
  with mine as (
    select y.association_id from public.membership_years y where y.email = public.jwt_email()
    union select e.association_id from public.membership_ends e where e.email = public.jwt_email()
    union select m.association_id from public.memberships m where m.email = public.jwt_email() and m.renewed_year is not null and m.invite is distinct from 'declined')
  select a.id, a.name, case when coalesce(m.suspended, false) then 'suspended' when e.how is not null then e.how
      when m.renewed_year < public.membership_year_of(a.config) - 1 then 'lapsed' else 'ended' end, case when not coalesce(m.suspended, false) then e.until end
    from mine join public.associations a on a.id = mine.association_id
    left join public.memberships m on m.association_id = a.id and m.email = public.jwt_email()
    left join lateral (select x.how, x.until from public.membership_ends x where x.association_id = a.id and x.email = public.jwt_email() and x.how <> 'suspended'
                        and x.until > date '1900-01-01' and x.year >= coalesce(m.renewed_year, 0) order by x.year desc limit 1) e on true
   where public.jwt_email() <> '' and (m.email is null or not public.on_members_list(m) or coalesce(m.suspended, false))
   order by a.name $$;
revoke execute on function my_past_associations() from public, anon, authenticated;
grant execute on function my_past_associations() to authenticated;

-- One association's page: the years they were a member, and the meetings of those years that are over (or have minutes out).
create or replace function my_association(aid text) returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'years', y.years, 'yearStart', a.config #>> '{membership,yearStart}', 'meetings', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'date', m.meeting_date, 'start', to_char(m.start_time, 'HH24:MI'), 'end', to_char(m.end_time, 'HH24:MI'), 'mode', m.mode,
               'venue', coalesce(m.venue, ''), 'audience', m.audience, 'year', public.membership_year_at(a.config, m.meeting_date), 'minutes', n.meeting_id is not null,
               'reply', t.reply, 'attended', t.attended, 'officerStatus', t.officer_status) order by m.meeting_date desc, m.start_time desc)
        from public.meetings m
        left join public.meeting_minutes n on n.association_id = aid and n.meeting_id = m.id and n.published_at is not null
        left join public.meeting_attendance t on t.association_id = aid and t.meeting_id = m.id and t.email = public.jwt_email()
       where m.association_id = aid and public.meeting_for_me(aid, m.audience, m.meeting_date)
         and (n.meeting_id is not null or (m.meeting_date + m.end_time) at time zone public.assoc_zone(aid) <= now())), '[]'))
    from public.associations a cross join lateral (
      select jsonb_agg(z.year order by z.year desc) as years from (
        select x.year from public.membership_years x where x.association_id = aid and x.email = public.jwt_email()
        union select x.year from public.membership_ends x where x.association_id = aid and x.email = public.jwt_email() and x.until > date '1900-01-01'
        union select public.membership_year_of(a.config) where public.is_approved_member(aid)) z) y
   where a.id = aid and public.jwt_email() <> '' and y.years is not null $$;
revoke execute on function my_association(text) from public, anon, authenticated;
grant execute on function my_association(text) to authenticated;

-- One of those meetings: its agenda, and once the minutes are published, them and the names of who attended and who apologised.
create or replace function my_meeting(aid text, mid text) returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', m.id, 'orgName', a.name, 'title', m.title, 'date', m.meeting_date, 'start', to_char(m.start_time, 'HH24:MI'), 'end', to_char(m.end_time, 'HH24:MI'),
           'mode', m.mode, 'venue', coalesce(m.venue, ''), 'audience', m.audience, 'agenda', coalesce(m.agenda, ''))
         || case when n.meeting_id is null then '{}'::jsonb else jsonb_build_object('minutes', n.items, 'publishedAt', n.published_at, 'attended', w.came, 'apologies', w.sorry) end
    from public.meetings m join public.associations a on a.id = m.association_id
    left join public.meeting_minutes n on n.association_id = aid and n.meeting_id = mid and n.published_at is not null
    left join lateral (
      select coalesce(jsonb_agg(p.who order by p.who) filter (where p.st in ('in_person', 'online')), '[]') as came, coalesce(jsonb_agg(p.who order by p.who) filter (where p.st = 'apology'), '[]') as sorry
        from (select coalesce(nullif(btrim(coalesce(q.name, concat_ws(' ', q.first_name, q.last_name))), ''), 'A member') as who,
                     coalesce(t.officer_status, t.attended, case when t.reply = 'apology' then 'apology' end) as st       -- as statusOf in js/meetings.js
                from public.meeting_attendance t left join public.people q on q.email = t.email
               where t.association_id = aid and t.meeting_id = mid) p) w on n.meeting_id is not null
   where m.association_id = aid and m.id = mid and public.jwt_email() <> '' and public.meeting_for_me(aid, m.audience, m.meeting_date)
     and (n.meeting_id is not null or (m.meeting_date + m.end_time) at time zone public.assoc_zone(aid) <= now()) $$;
revoke execute on function my_meeting(text, text) from public, anon, authenticated;
grant execute on function my_meeting(text, text) to authenticated;
