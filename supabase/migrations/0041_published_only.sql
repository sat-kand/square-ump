-- Low findings F28 and F55 (first half). Safe to run with the app that is live now, and more than once.

-- F28: what members see of a published round is its published copy (rounds.data.publishedAlloc). The appointments rows
-- are the admins' working board, which can be ahead of it. Only a round published before copies were kept has none.
create or replace function board_is_published(aid text, gid text) returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from games g join rounds r on r.association_id = g.association_id and r.id = g.round_id
                     where g.association_id = aid and g.id = gid and r.published and not coalesce(r.data ? 'publishedAlloc', false)) $$;
revoke execute on function board_is_published(text, text) from public, anon;
grant execute on function board_is_published(text, text) to authenticated;
drop policy if exists app_read on appointments;
create policy app_read on appointments for select to authenticated using (
  association_id = any ((select officer_assocs())::text[])
  or ((association_id = any ((select reader_assocs())::text[]) or association_id || '|' || game_id = any ((select own_games())::text[]))
      and board_is_published(association_id, game_id)));

-- F55: what someone not (yet) in an association may know about it: enough to list it and to join. Its admins' email
-- addresses and working settings are left out. 0042 then stops them reading the row itself.
create or replace function association_cards(ids text[] default null) returns setof jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'plan', a.plan, 'site', a.site, 'week_start', a.week_start,
      'config', coalesce(a.config, '{}'::jsonb) - array['availImport', 'memberImport', 'reportForm', 'groups', 'gradeGroups', 'gradeComps', 'groupChoices', 'about', 'contact', 'publicPage'])
    from associations a where a.plan in ('trial', 'active') and (ids is null or a.id = any (ids)) order by a.name
$$;
revoke execute on function association_cards(text[]) from public, anon;
grant execute on function association_cards(text[]) to authenticated;
