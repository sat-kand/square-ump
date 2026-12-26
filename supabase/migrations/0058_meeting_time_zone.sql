-- MTG-4: a meeting opens and closes on its association's own clock. The window was read from associations.timezone, which
-- Settings never changes (it saves config.timezone), so it was always Sydney's. Now one helper answers "which zone", for
-- meeting_window and assoc_today alike. Safe to run more than once, before or after the app that comes with it.

-- The zone chosen in Settings; an unknown or missing one is Sydney, as everywhere else (safe_zone, 0045). For the server's own functions.
create or replace function assoc_zone(aid text) returns text language sql stable security definer set search_path = ''
as $$ select public.safe_zone(coalesce(nullif(a.config ->> 'timezone', ''), nullif(a.timezone, ''), 'Australia/Sydney')) from public.associations a where a.id = aid $$;
revoke execute on function assoc_zone(text) from public, anon, authenticated;

create or replace function assoc_today(aid text) returns date language sql stable security definer set search_path = ''
as $$ select (now() at time zone public.assoc_zone(aid))::date $$;

-- The half hour is counted in real time from the start and the end, not on the clock face: on the morning the clocks change
-- those differ, and "half an hour before 3:00" can be a time that never happens.
create or replace function meeting_window(aid text, mid text, out opens timestamptz, out closes timestamptz) language sql stable security definer set search_path = ''
as $$ select (m.meeting_date + m.start_time) at time zone z.zone - interval '30 minutes', (m.meeting_date + m.end_time) at time zone z.zone + interval '30 minutes'
        from public.meetings m cross join (select public.assoc_zone(aid) as zone) z where m.association_id = aid and m.id = mid $$;
