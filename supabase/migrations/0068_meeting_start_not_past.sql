-- MTG-1: a new meeting, or one moved to another date or start time, cannot start in the past, on the association's own clock.
-- Other changes to a meeting already held are still allowed. Safe to run more than once, before or after the app.
-- An AFTER trigger, because meeting_window reads the saved row; it opens half an hour before the start. Five minutes' grace
-- covers a form saved a moment after the minute it names.
create or replace function guard_meeting_start() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and (tg_op = 'INSERT' or new.meeting_date <> old.meeting_date or new.start_time <> old.start_time)
     and (select opens + interval '35 minutes' from public.meeting_window(new.association_id, new.id)) < now() then
    raise exception 'A meeting cannot start in the past';
  end if;
  return null;
end $$;
revoke execute on function guard_meeting_start() from public, anon;

drop trigger if exists trg_guard_meeting_start on meetings;
create trigger trg_guard_meeting_start after insert or update on meetings for each row execute function guard_meeting_start();
