-- F45, F53 and F59, second half. RUN ONLY AFTER the app that reads member_answers, meeting_links and former_rounds
-- (0043) is live. Safe to run more than once.

-- F53: a whole round is for current members and admins; anyone else gets former_rounds().
drop policy if exists rounds_read on rounds;
create policy rounds_read on rounds for select to authenticated using (
  association_id = any ((select officer_assocs())::text[])
  or (published and association_id = any ((select reader_assocs())::text[])));

-- F59: what is written to meetings.link is put away, leaving a placeholder that says there is one.
create or replace function put_away_link() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- A row already there (an insert that turns into an update, or nothing) is the update's to handle.
  if tg_op = 'INSERT' and exists (select 1 from meetings where association_id = new.association_id and id = new.id) then return new; end if;
  if new.link is null then
    delete from meeting_links where association_id = new.association_id and meeting_id = new.id;
  elsif new.link <> 'https://hidden.invalid' then
    insert into meeting_links values (new.association_id, new.id, new.link)
      on conflict (association_id, meeting_id) do update set link = excluded.link;
    new.link := 'https://hidden.invalid';
  end if;
  return new;
end $$;
drop trigger if exists zz_put_away_link on meetings;
create trigger zz_put_away_link before insert or update on meetings for each row execute function put_away_link();
update meetings set link = link where link is not null and link <> 'https://hidden.invalid';

-- F45: the same for join answers.
create or replace function put_away_answers() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.answers is null then return new; end if;
  if tg_op = 'INSERT' and exists (select 1 from memberships where association_id = new.association_id and email = new.email) then return new; end if;
  insert into member_answers values (new.association_id, new.email, new.answers)
    on conflict (association_id, email) do update set data = excluded.data;
  new.answers := null;
  return new;
end $$;
drop trigger if exists zz_put_away_answers on memberships;
create trigger zz_put_away_answers before insert or update on memberships for each row execute function put_away_answers();
-- Moving them is not a change anyone made: the membership's own checks stand aside, and the old copies in the audit go.
begin;
alter table memberships disable trigger user;
insert into member_answers select association_id, email, answers from memberships where answers is not null
  on conflict (association_id, email) do update set data = excluded.data;
update memberships set answers = null where answers is not null;
alter table memberships enable trigger user;
update audit_log set old_row = old_row - 'answers', new_row = new_row - 'answers'
 where table_name = 'memberships' and (old_row ? 'answers' or new_row ? 'answers');
commit;
