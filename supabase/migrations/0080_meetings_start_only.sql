-- MTG-1, MTG-4: a meeting has a start time only, and check-in closes 4 hours after it. Run on a database before the app that
-- comes with it: that app sends no end time. Safe to run more than once. The end_time column stays, unused, so the app
-- still live while this one is released keeps working; a later migration can drop it.
alter table meetings alter column end_time drop not null;
alter table meetings drop constraint if exists meetings_end_time_check;      -- or a start moved past an old end would be refused

-- Opens half an hour before the start, closes 4 hours after it, both counted in real time (as 0058).
create or replace function meeting_window(aid text, mid text, out opens timestamptz, out closes timestamptz) language sql stable security definer set search_path = ''
as $$ select (m.meeting_date + m.start_time) at time zone z.zone - interval '30 minutes', (m.meeting_date + m.start_time) at time zone z.zone + interval '4 hours'
        from public.meetings m cross join (select public.assoc_zone(aid) as zone) z where m.association_id = aid and m.id = mid $$;

-- One association's page: the years they were a member, and the meetings of those years that are over (or have minutes out).
create or replace function my_association(aid text) returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'years', y.years, 'yearStart', a.config #>> '{membership,yearStart}', 'meetings', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'date', m.meeting_date, 'start', to_char(m.start_time, 'HH24:MI'), 'mode', m.mode,
               'venue', coalesce(m.venue, ''), 'audience', m.audience, 'year', public.membership_year_at(a.config, m.meeting_date), 'minutes', n.meeting_id is not null,
               'reply', t.reply, 'attended', t.attended, 'officerStatus', t.officer_status) order by m.meeting_date desc, m.start_time desc)
        from public.meetings m
        left join public.meeting_minutes n on n.association_id = aid and n.meeting_id = m.id and n.published_at is not null
        left join public.meeting_attendance t on t.association_id = aid and t.meeting_id = m.id and t.email = public.jwt_email()
       where m.association_id = aid and public.meeting_for_me(aid, m.audience, m.meeting_date)
         and (n.meeting_id is not null or (select w.closes from public.meeting_window(aid, m.id) w) <= now())), '[]'))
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
  select jsonb_build_object('id', m.id, 'orgName', a.name, 'title', m.title, 'date', m.meeting_date, 'start', to_char(m.start_time, 'HH24:MI'),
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
     and (n.meeting_id is not null or (select w.closes from public.meeting_window(aid, m.id) w) <= now()) $$;
revoke execute on function my_meeting(text, text) from public, anon, authenticated;
grant execute on function my_meeting(text, text) to authenticated;
