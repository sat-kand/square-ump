-- Security findings F49, F50 and F57.

-- F49: what an admin does to meetings and attendance is kept in the change history, as the app and the Privacy Policy say.
drop trigger if exists audit_meetings on meetings;
create trigger audit_meetings after insert or update or delete on meetings for each row execute function write_audit();

-- A member's own reply or check-in is not logged (no time is kept for it). A line someone else writes or removes is,
-- and so is any admin correction.
drop trigger if exists audit_attendance_added on meeting_attendance;
create trigger audit_attendance_added after insert on meeting_attendance for each row
  when (new.officer_status is not null or new.email is distinct from public.jwt_email()) execute function write_audit();
drop trigger if exists audit_attendance_changed on meeting_attendance;
create trigger audit_attendance_changed after update on meeting_attendance for each row
  when (new.officer_status is distinct from old.officer_status or new.email is distinct from public.jwt_email()) execute function write_audit();
drop trigger if exists audit_attendance_removed on meeting_attendance;
create trigger audit_attendance_removed after delete on meeting_attendance for each row execute function write_audit();

-- F50: a round stays with its association. (Moving a published one in would have got round the Publish permission.)
create or replace function guard_publish() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') and current_setting('su.renaming', true) = 'on' then return new; end if;
  if tg_op = 'UPDATE' and current_user in ('authenticated', 'anon') and (new.association_id <> old.association_id or new.id <> old.id) then
    raise exception 'A round cannot be moved';
  end if;
  if is_platform_admin() or officer_can(new.association_id, 'publish') then return new; end if;
  if tg_op = 'INSERT' then
    if new.published then raise exception 'You do not have permission to publish'; end if;
    return new;
  end if;
  if new.published is distinct from old.published
     or (new.data -> 'publishedAlloc') is distinct from (old.data -> 'publishedAlloc')
     or (new.data -> 'publishedAt') is distinct from (old.data -> 'publishedAt') then
    raise exception 'You do not have permission to publish';
  end if;
  return new;
end $$;

-- F57: the daily email always shows the sender's signed-in address; the name beside it is whatever they typed.
create or replace function feedback_email(ids bigint[], site text) returns jsonb language sql stable security definer set search_path = public as $$
  with f as (select fb.*, a.name as org from feedback fb left join associations a on a.id = fb.association_id where fb.id = any(ids)),
  n as (select count(*) as total, count(*) filter (where kind = 'bug') as bugs, count(*) filter (where kind = 'idea') as ideas from f)
  select jsonb_build_object(
    'subject', 'Square Ump: ' || n.total || ' new report' || case when n.total = 1 then '' else 's' end || ' ('
      || concat_ws(', ', case when n.bugs > 0 then n.bugs || ' bug' || case when n.bugs = 1 then '' else 's' end end,
                         case when n.ideas > 0 then n.ideas || ' suggestion' || case when n.ideas = 1 then '' else 's' end end) || ')',
    'html', '<div style="background:#EEF2F8;padding:24px 12px;font-family:Inter,Arial,sans-serif;color:#1E293B"><div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #DCE3EF;border-radius:12px;padding:24px">'
      || '<h1 style="font-size:20px;margin:0 0 14px;color:#0B2A6E">New on Square Ump</h1>'
      || (select string_agg('<div style="padding:14px 0;border-top:1px solid #E6EBF3"><span style="font-size:12px;font-weight:bold;padding:3px 10px;border-radius:12px;'
           || case when kind = 'bug' then 'background:#FBE9E7;color:#A3261B">Bug' else 'background:#E3EAFB;color:#1638A8">Suggestion' end || '</span>'
           || '<p style="margin:10px 0 4px;font-size:16px;line-height:1.45;font-weight:bold">' || html_text(left(split_part(message, E'\n', 1), 200)) || '</p>'
           || '<p style="margin:0;font-size:14px;line-height:1.5;color:#52607A">' || html_text(concat_ws(' · ', nullif(name, email), email, org)) || '<br>' || html_text(concat_ws(' · ', page, device)) || '</p></div>', '' order by at) from (select * from f order by at limit 50) x)
      || case when n.total > 50 then '<p style="font-size:14px">and ' || (n.total - 50) || ' more.</p>' else '' end
      || '<p style="margin:18px 0 0"><a href="' || html_text(site) || '/feedback" style="display:inline-block;background:#3EE6B0;color:#0B2A6E;font-weight:bold;font-size:15px;padding:12px 20px;border-radius:8px;text-decoration:none">Open Feedback</a></p></div>'
      || '<p style="max-width:560px;margin:14px auto 0;font-size:13px;color:#52607A">Sent once a day at 7 am, only when there is something new.</p></div>')
  from n
$$;
