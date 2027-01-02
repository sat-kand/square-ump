-- While an invoice is unpaid, an umpire can still pull out of a published game they were given (SUB-2 and WDR-1, the owner, 2 January 2027). Run it before the app's release.
-- The app that is live works with it. Safe to run more than once. It changes no rule of any table: an unpaid association stays read-only everywhere, and a suspended or
-- closed one refuses this too. This one function is the only way, and it does only what pulling out needs: nobody can send it an answer, a name or a place.
--   It writes the pull-out down, takes the umpire off the board, flags the game and marks that day "Not available" for them: what the app and Allocate do together when the
--   association is open. Allocate could not do its part now, as nothing can be saved there. What was published stays as it is, as ever, until an admin publishes again.
--   The email to the association, where the owner has switched it on, follows from the pull-out as always (0083 to 0085).
-- Takes one umpire off one day of one game on the board, as Allocate does it: the place is empty, the game says so, the counts on the round's tile are right, and the board has
-- to be looked at before it is published again. What is published is not touched. False: they were not on it (any more).
create or replace function free_place(aid text, rid text, gid text, day date, umpire text, who text, iso text) returns boolean language plpgsql security definer set search_path = '' as $$
declare n int; off int; full_ boolean; last_ boolean;
begin
  select coalesce(g.slots, 0) into n from public.games g where g.association_id = aid and g.id = gid;
  full_ := n > 0 and not exists (select 1 from public.game_days d where d.association_id = aid and d.game_id = gid and (select count(*) from public.appointments p where p.association_id = aid and p.game_id = gid and p.date = d.date) < n);
  delete from public.appointments p where p.association_id = aid and p.game_id = gid and p.date = day and p.pid = umpire; get diagnostics off = row_count;
  if off = 0 then return false; end if;
  insert into public.game_notes (association_id, game_id, change_note) values (aid, gid, who || ' is no longer available on ' || to_char(day, 'Dy, FMDD ') || case extract(month from day) when 6 then 'June' when 7 then 'July' when 9 then 'Sept' else to_char(day, 'Mon') end)
    on conflict (association_id, game_id) do update set change_note = excluded.change_note;
  last_ := not exists (select 1 from public.appointments p where p.association_id = aid and p.game_id = gid and p.pid = umpire);
  update public.rounds r set data = r.data || jsonb_build_object('changedAt', iso) || case when r.data ?| array['savedAt', 'draftSavedAt', 'publishedAt'] then '{"needsSave": true}'::jsonb else '{}'::jsonb end
       || case when n > 0 and jsonb_typeof(r.data #> '{stats,filled}') = 'number' then jsonb_build_object('stats', (r.data -> 'stats') || jsonb_build_object('filled', greatest(0, (r.data #>> '{stats,filled}')::int - off))
            || case when full_ and jsonb_typeof(r.data #> '{stats,gamesFilled}') = 'number' then jsonb_build_object('gamesFilled', greatest(0, (r.data #>> '{stats,gamesFilled}')::int - 1)) else '{}'::jsonb end
            || case when last_ and jsonb_typeof(r.data #> array['stats', 'byUmpire', umpire]) = 'number' then jsonb_build_object('byUmpire', case when (r.data #>> array['stats', 'byUmpire', umpire])::int > 1
                 then (r.data #> '{stats,byUmpire}') || jsonb_build_object(umpire, (r.data #>> array['stats', 'byUmpire', umpire])::int - 1) else (r.data #> '{stats,byUmpire}') - umpire end) else '{}'::jsonb end) else '{}'::jsonb end
   where r.association_id = aid and r.id = rid;
  return true;
end $$;
revoke execute on function free_place(text, text, text, date, text, text, text) from public, anon, authenticated, service_role;

create or replace function pull_out(aid text, games jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e text := public.jwt_email(); org public.associations; me public.memberships; who text; today date; season text; x record; k text; said jsonb;
  iso text := to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'); done jsonb := '[]'; fresh jsonb := '[]'; freed int := 0; answers public.availability;
begin
  if e = '' then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into org from public.associations a where a.id = aid;
  select * into me from public.memberships m where m.association_id = aid and m.email = e and not coalesce(m.rejected, false);
  if org.id is null or me.pid is null then raise exception 'You are not on a game here.' using errcode = '42501'; end if;
  if org.plan not in ('trial', 'active') then raise exception 'This association is read-only, so this was not saved. Contact it directly.' using errcode = '42501'; end if;
  if jsonb_typeof(games) is distinct from 'array' or jsonb_array_length(games) not between 1 and 20 or exists (select 1 from jsonb_array_elements(games) g
       where jsonb_typeof(g) <> 'object' or jsonb_typeof(g -> 'gameId') is distinct from 'string' or coalesce(g ->> 'date', '') !~ '^\d{4}-\d{2}-\d{2}$') then
    raise exception 'This pull-out can’t be read.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtextextended('pull-out ' || aid || ' ' || me.pid, 0));            -- pressed twice, or on two devices: one after the other
  today := public.assoc_today(aid); who := coalesce((select nullif(btrim(p.name), '') from public.people p where p.email = e), e);
  perform 1 from public.rounds r where r.association_id = aid and r.id in (select g.round_id from public.games g where g.association_id = aid and g.id in (select z ->> 'gameId' from jsonb_array_elements(games) z)) order by r.id for update;      -- an admin saving the same board waits
  for x in select g.id, g.grade, g.home_name, g.away_name, r.id as round, coalesce(g.comp, r.comp) as comp, r.published_stamp, r.data, w.day, w.day::date as date
             from (select distinct z ->> 'gameId' as id, z ->> 'date' as day from jsonb_array_elements(games) z) w
             left join public.games g on g.association_id = aid and g.id = w.id and not coalesce(g.removed, false) left join public.rounds r on r.association_id = aid and r.id = g.round_id and r.published
            order by r.id, g.id, w.day loop
    -- theirs, as it was published, and not over
    if x.round is null or x.date < today or (case when jsonb_typeof(x.data -> 'publishedAlloc') = 'object'
         then jsonb_path_exists(x.data -> 'publishedAlloc' -> x.id -> x.day, '$[*] ? (@.p == $p)', jsonb_build_object('p', me.pid))
         else exists (select 1 from public.appointments p where p.association_id = aid and p.game_id = x.id and p.date = x.date and p.pid = me.pid) end) is not true then
      raise exception 'You are not on this game any more, or it is over. Reload the page.' using errcode = '42501'; end if;
    k := (select v.key from (select org.config -> 'gradeGroups' ->> x.grade as key, 1 as n union all select x.comp, 2 union all select org.config #>> '{groups,0,key}', 3) v
           where exists (select 1 from jsonb_array_elements(case when jsonb_typeof(org.config -> 'groups') = 'array' then org.config -> 'groups' else '[]' end) q where q ->> 'key' = v.key) order by v.n limit 1);
    k := coalesce(k, x.comp, 'all');
    said := jsonb_build_object('roundId', x.round, 'gameId', x.id, 'date', x.day, 'comp', k, 'label', concat_ws(': ', nullif(case when x.grade ~* '^Senior\s+A\s+Grade$' then 'A' when x.grade ~* '^Senior\s+A\s+Reserve$' then 'Ar' when x.grade ~* '^Senior\s+Women' then 'Women'
      else regexp_replace(regexp_replace(x.grade, '^Senior\s+B0*(\d+)$', 'B\1', 'i'), '^Senior\s+', '', 'i') end, ''), coalesce(x.home_name, '') || ' v ' || coalesce(x.away_name, '')));
    done := done || said;
    -- once for each publication, as with the email: a second press finds it done
    continue when exists (select 1 from public.withdrawals w, jsonb_array_elements(case when jsonb_typeof(w.data -> 'games') = 'array' then w.data -> 'games' else '[]' end) y
         where w.association_id = aid and w.pid = me.pid and y ->> 'gameId' = x.id and y ->> 'date' = x.day
           and case when x.published_stamp is not null then w.created_at >= x.published_stamp else to_char(w.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') >= coalesce(x.data ->> 'publishedAt', '') end);
    if public.free_place(aid, x.round, x.id, x.date, me.pid, who, iso) then freed := freed + 1; said := said || '{"freed": true}'; end if;
    fresh := fresh || said;
  end loop;
  if fresh <> '[]' then
    insert into public.withdrawals (association_id, id, email, pid, handled, data) values (aid, 'w-' || me.pid || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10), e, me.pid, true,
      jsonb_build_object('name', who, 'games', fresh, 'createdAt', iso, 'handledAt', iso, 'freed', freed));
    -- their own answer for those days, and what My statistics counts: nothing else on it changes
    select s.id into season from public.seasons s where s.association_id = aid order by s.updated_at desc limit 1;
    if season is not null and public.can_give_availability(aid) then
      select * into answers from public.availability v where v.association_id = aid and v.season_id = season and v.email = e for update;
      if answers.email is null then
        insert into public.availability (association_id, season_id, email, data) values (aid, season, e, jsonb_build_object('seasonId', season, 'email', e, 'name', who, 'days', '{}'::jsonb, 'modes', '{"regular": true, "player": false}'::jsonb, 'picks', '[]'::jsonb)) returning * into answers;
      end if;
      update public.availability v set updated_at = now(), data = v.data || jsonb_build_object('updatedAt', iso,
          'days', case when jsonb_typeof(v.data -> 'days') = 'object' then v.data -> 'days' else '{}'::jsonb end || (select jsonb_object_agg(f ->> 'comp' || ':' || (f ->> 'date'), 'no') from jsonb_array_elements(fresh) f),
          'declined', (select coalesce(jsonb_agg(d.v order by d.i), '[]') from jsonb_array_elements(case when jsonb_typeof(v.data -> 'declined') = 'array' then v.data -> 'declined' else '[]' end) with ordinality d(v, i)
                         where not exists (select 1 from jsonb_array_elements(fresh) f where f ->> 'gameId' = d.v ->> 'gameId' and f ->> 'date' = d.v ->> 'date'))
                      || (select jsonb_agg((f - 'label' - 'freed') || jsonb_build_object('at', iso)) from jsonb_array_elements(fresh) f))
          -- a game they chose themselves as a player umpire is given back for that day too
          || case when jsonb_typeof(v.data -> 'picks') = 'array' then jsonb_build_object('picks', (select coalesce(jsonb_agg(q.p order by q.i), '[]') from (select case when jsonb_typeof(c.v -> 'dates') = 'array' then jsonb_set(c.v, '{dates}', (select coalesce(jsonb_agg(t order by t), '[]') from jsonb_array_elements_text(c.v -> 'dates') t
                   where not exists (select 1 from jsonb_array_elements(fresh) f where f ->> 'gameId' = c.v ->> 'gameId' and f ->> 'date' = t))) else c.v end as p, c.i from jsonb_array_elements(v.data -> 'picks') with ordinality c(v, i)) q where q.p -> 'dates' is distinct from '[]')) else '{}'::jsonb end
       where v.association_id = aid and v.season_id = season and v.email = e;
    end if;
  end if;
  return jsonb_build_object('games', done, 'at', iso);
end $$;
revoke execute on function pull_out(text, jsonb) from public, anon, service_role;
grant execute on function pull_out(text, jsonb) to authenticated;
