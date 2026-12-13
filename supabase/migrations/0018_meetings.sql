-- Meetings: an association calls a meeting (in person, online or both), members can send an apology (or reply in
-- person / online when asked), and attendance is recorded by members themselves: scanning the meeting's printed
-- check-in sheet at the venue, or joining online through the app. Behind the app-wide 'meetings' feature flag (off;
-- the platform owner turns it on for everyone with: update feature_flags set enabled_by_default = true where key = 'meetings').
-- No times are kept for check-ins, replies or joins: only what each member did.

insert into feature_flags (key, description, enabled_by_default)
values ('meetings', 'Meetings: callups, apologies and attendance', false)
on conflict (key) do nothing;

-- A new admin permission, Meetings (call meetings, see attendance). A Full Admin has it already.
alter table officers drop constraint if exists officers_perms_known;
alter table officers add constraint officers_perms_known
  check (perms is null or perms <@ array['allocate','publish','availability','members','reports','meetings']::text[]);

-- An approved, current member (not waiting, refused or suspended).
create or replace function is_approved_member(aid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from memberships m where m.association_id = aid and m.email = jwt_email()
                     and (coalesce(m.approved, false) or coalesce(m.active, false))
                     and not coalesce(m.rejected, false) and not coalesce(m.suspended, false)) $$;

create table meetings (
  association_id text not null references associations(id) on delete cascade,
  id            text not null default replace(gen_random_uuid()::text, '-', ''),
  title         text not null check (length(btrim(title)) between 1 and 120),
  meeting_date  date not null,
  start_time    time not null,
  end_time      time not null check (end_time > start_time),
  mode          text not null default 'in_person' check (mode in ('in_person', 'online', 'both')),
  venue         text check (venue is null or length(venue) <= 200),
  link          text check (link is null or (link ~* '^https://' and length(link) <= 500)),
  audience      text not null default 'all' check (audience in ('all', 'admins')),      -- all members, or admins only
  agenda        text check (agenda is null or length(agenda) <= 2000),
  ask_reply     boolean not null default false,                                         -- off: members can only send an apology
  created_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (association_id, id)
);

-- Each meeting's own check-in code (in its printed QR). Kept apart so only admins can read it.
create table meeting_keys (
  association_id text not null,
  meeting_id     text not null,
  token          text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  primary key (association_id, meeting_id),
  foreign key (association_id, meeting_id) references meetings (association_id, id) on delete cascade
);

-- One line per member per meeting, made when they first reply, check in or join, or when an admin changes them.
create table meeting_attendance (
  association_id text not null,
  meeting_id     text not null,
  email          text not null check (email = lower(email)),
  reply          text check (reply in ('in_person', 'online', 'apology')),                 -- the member's own answer
  attended       text check (attended in ('in_person', 'online')),                         -- set only by checking in / joining
  officer_status text check (officer_status in ('in_person', 'online', 'apology', 'absent')), -- an admin's correction
  primary key (association_id, meeting_id, email),
  foreign key (association_id, meeting_id) references meetings (association_id, id) on delete cascade
);

alter table meetings enable row level security;            alter table meetings force row level security;
alter table meeting_keys enable row level security;        alter table meeting_keys force row level security;
alter table meeting_attendance enable row level security;  alter table meeting_attendance force row level security;

-- Meetings: members see their association's (not admin-only ones); admins with Meetings change them.
create policy mt_read on meetings for select to authenticated using (
  officer_can(association_id, 'meetings') or ((is_officer(association_id) or is_approved_member(association_id)) and audience = 'all')
  or (audience = 'admins' and is_officer(association_id)));
create policy mt_ins on meetings for insert to authenticated with check (officer_can(association_id, 'meetings') and assoc_open(association_id));
create policy mt_upd on meetings for update to authenticated using (officer_can(association_id, 'meetings') and assoc_open(association_id))
  with check (officer_can(association_id, 'meetings') and assoc_open(association_id));
create policy mt_del on meetings for delete to authenticated using (officer_can(association_id, 'meetings') and assoc_open(association_id));

create policy mk_read on meeting_keys for select to authenticated using (officer_can(association_id, 'meetings'));

create or replace function meeting_visible(aid text, mid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from meetings m where m.association_id = aid and m.id = mid
                     and (m.audience = 'all' and (is_approved_member(aid) or is_officer(aid)) or m.audience = 'admins' and is_officer(aid))) $$;

create policy ma_read on meeting_attendance for select to authenticated using (officer_can(association_id, 'meetings') or email = jwt_email());
create policy ma_ins on meeting_attendance for insert to authenticated with check (
  officer_can(association_id, 'meetings') or (email = jwt_email() and meeting_visible(association_id, meeting_id)));
create policy ma_upd on meeting_attendance for update to authenticated
  using (officer_can(association_id, 'meetings') or email = jwt_email())
  with check (officer_can(association_id, 'meetings') or (email = jwt_email() and meeting_visible(association_id, meeting_id)));
create policy ma_del on meeting_attendance for delete to authenticated using (officer_can(association_id, 'meetings'));

grant select, insert, update, delete on meetings, meeting_attendance to authenticated;
grant select on meeting_keys to authenticated;

-- When a meeting is over (in its association's time zone, half an hour after it ends).
create or replace function meeting_window(aid text, mid text, out opens timestamptz, out closes timestamptz)
language sql stable security definer set search_path = public
as $$ select ((m.meeting_date + m.start_time) - interval '30 minutes') at time zone a.timezone,
             ((m.meeting_date + m.end_time) + interval '30 minutes') at time zone a.timezone
        from meetings m join associations a on a.id = m.association_id where m.association_id = aid and m.id = mid $$;

-- Members change only their own reply, and only until the meeting is over; attendance is set by checking in or
-- joining (below) or by an admin.
create or replace function guard_meeting_attendance() returns trigger language plpgsql set search_path = public as $$
begin
  if officer_can(new.association_id, 'meetings') or current_setting('app.meeting_checkin', true) = '1' then return new; end if;
  if tg_op = 'INSERT' then
    if new.attended is not null or new.officer_status is not null then raise exception 'Attendance is recorded by checking in'; end if;
  else
    if new.attended is distinct from old.attended or new.officer_status is distinct from old.officer_status
       or new.email <> old.email or new.meeting_id <> old.meeting_id or new.association_id <> old.association_id then
      raise exception 'Attendance is recorded by checking in';
    end if;
  end if;
  if now() > (select closes from meeting_window(new.association_id, new.meeting_id)) then raise exception 'This meeting is over'; end if;
  return new;
end $$;
create trigger trg_guard_meeting_attendance before insert or update on meeting_attendance for each row execute function guard_meeting_attendance();

-- Every meeting gets its check-in code when it is made.
create or replace function add_meeting_key() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into meeting_keys (association_id, meeting_id) values (new.association_id, new.id) on conflict do nothing; return new; end $$;
create trigger trg_add_meeting_key after insert on meetings for each row execute function add_meeting_key();

create or replace function touch_meeting() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); new.association_id := old.association_id; new.id := old.id; return new; end $$;
create trigger trg_touch_meeting before update on meetings for each row execute function touch_meeting();

-- Checking in at the venue: the code from the meeting's printed sheet, during the meeting (half an hour either side).
create or replace function meeting_check_in(aid text, mid text, tok text) returns text
language plpgsql security definer set search_path = public as $$
declare m meetings; w record;
begin
  select * into m from meetings where association_id = aid and id = mid;
  if m.id is null or not meeting_visible(aid, mid) then raise exception 'not_member'; end if;
  if not exists (select 1 from meeting_keys k where k.association_id = aid and k.meeting_id = mid and k.token = tok) then raise exception 'wrong_code'; end if;
  if m.mode = 'online' then raise exception 'not_in_person'; end if;
  select * into w from meeting_window(aid, mid);
  if now() < w.opens then raise exception 'not_yet'; end if;
  if now() > w.closes then raise exception 'over'; end if;
  perform set_config('app.meeting_checkin', '1', true);
  insert into meeting_attendance (association_id, meeting_id, email, attended) values (aid, mid, jwt_email(), 'in_person')
    on conflict (association_id, meeting_id, email) do update set attended = 'in_person';
  return 'ok';
end $$;

-- Joining online through the app: recorded (unless they already checked in at the venue), and the meeting's link back.
create or replace function meeting_join_online(aid text, mid text) returns text
language plpgsql security definer set search_path = public as $$
declare m meetings; w record;
begin
  select * into m from meetings where association_id = aid and id = mid;
  if m.id is null or not meeting_visible(aid, mid) then raise exception 'not_member'; end if;
  if m.mode = 'in_person' or m.link is null then raise exception 'not_online'; end if;
  select * into w from meeting_window(aid, mid);
  if now() < w.opens then raise exception 'not_yet'; end if;
  if now() > w.closes then raise exception 'over'; end if;
  perform set_config('app.meeting_checkin', '1', true);
  insert into meeting_attendance (association_id, meeting_id, email, attended) values (aid, mid, jwt_email(), 'online')
    on conflict (association_id, meeting_id, email) do update set attended = coalesce(meeting_attendance.attended, 'online');
  return m.link;
end $$;

-- Only signed-in people call these (0017: nothing is open to signed-out visitors).
revoke execute on function is_approved_member(text), meeting_visible(text, text), meeting_window(text, text), guard_meeting_attendance(),
  add_meeting_key(), touch_meeting(), meeting_check_in(text, text, text), meeting_join_online(text, text) from public, anon;
grant execute on function is_approved_member(text), meeting_visible(text, text), meeting_window(text, text),
  meeting_check_in(text, text, text), meeting_join_online(text, text) to authenticated;
