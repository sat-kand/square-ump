-- Security findings F26, F10 and F12. Safe to run more than once.

-- F26: the app signs people in with an emailed code or Google, never a password. Supabase's own sign-up endpoint still
-- takes passwords, so someone could set one on another person's address before that person first signs in. A session
-- made with a password is therefore nobody. The exception is the automated test accounts: .test addresses get no mail,
-- so none can belong to a real person.
create or replace function jwt_email() returns text language sql stable set search_path = public as $$
  select case
    when t.email not like '%@thirdumpire.test' and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(t.amr) = 'array' then t.amr else '[]'::jsonb end) m
       where coalesce(m ->> 'method', m #>> '{}') = 'password') then ''
    else t.email end
  from (select lower(coalesce(auth.jwt() ->> 'email', '')) as email, auth.jwt() -> 'amr' as amr) t
$$;

-- F10, F12: members read whole game rows, so what only admins should see is kept beside them: who last saved a game,
-- which player umpire added it, and the board's note on it.
create table if not exists game_notes (
  association_id text not null,
  game_id        text not null,
  alloc_by       jsonb,
  added_by       jsonb,
  change_note    text,
  primary key (association_id, game_id),
  foreign key (association_id, game_id) references games (association_id, id) on delete cascade deferrable initially deferred
);
alter table game_notes enable row level security;
alter table game_notes force row level security;
revoke all on game_notes from anon;
grant select, insert, update, delete on game_notes to authenticated, service_role;

drop policy if exists game_notes_read on game_notes;
create policy game_notes_read on game_notes for select to authenticated using (is_officer(association_id));
drop policy if exists game_notes_ins on game_notes;
create policy game_notes_ins on game_notes for insert to authenticated with check (officer_can(association_id, 'allocate') and assoc_open(association_id));
drop policy if exists game_notes_upd on game_notes;
create policy game_notes_upd on game_notes for update to authenticated using (officer_can(association_id, 'allocate') and assoc_open(association_id)) with check (officer_can(association_id, 'allocate') and assoc_open(association_id));
drop policy if exists game_notes_del on game_notes;
create policy game_notes_del on game_notes for delete to authenticated using (officer_can(association_id, 'allocate') and assoc_open(association_id));

-- The app still sends the three with the game, and so do older copies of it: they are moved across as the row is
-- written. One that is not sent is left as it was.
create or replace function move_game_notes() returns trigger language plpgsql set search_path = public as $$
begin
  if new.extra ?| array['allocBy', 'addedBy', 'changeNote'] then
    insert into game_notes as n (association_id, game_id, alloc_by, added_by, change_note)
    values (new.association_id, new.id, new.extra -> 'allocBy', new.extra -> 'addedBy', new.extra ->> 'changeNote')
    on conflict (association_id, game_id) do update set
      alloc_by    = case when new.extra ? 'allocBy' then excluded.alloc_by else n.alloc_by end,
      added_by    = case when new.extra ? 'addedBy' then excluded.added_by else n.added_by end,
      change_note = case when new.extra ? 'changeNote' then excluded.change_note else n.change_note end;
    new.extra := new.extra - 'allocBy' - 'addedBy' - 'changeNote';
  end if;
  return new;
end $$;
drop trigger if exists move_game_notes on games;
create trigger move_game_notes before insert or update on games for each row execute function move_game_notes();

-- What is already stored moves the same way: writing each such row back fires the trigger.
update games set extra = extra where extra ?| array['allocBy', 'addedBy', 'changeNote'];
