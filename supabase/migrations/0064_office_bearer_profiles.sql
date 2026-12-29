-- An office bearer can be linked to a member (config bearers: pid): the public page shows that member's name as it is now.
-- Run before or after the app: the older app and the newer one both work either way. Safe to run more than once.

-- What the public page of that address shows, and nothing else (as 0032, with the linked name). Only the role and the
-- name leave: never the member's id. The name is the member's own only where their details are shared with this
-- association, else the one typed in Settings.
create or replace function association_site(p_site text) returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'logo', coalesce(a.config ->> 'logo', ''),
    'about', left(coalesce(a.config ->> 'about', ''), 1000),
    'contact', jsonb_build_object('name', coalesce(a.config #>> '{contact,name}', ''), 'email', coalesce(a.config #>> '{contact,email}', '')),
    'bearers', (select coalesce(jsonb_agg(jsonb_build_object('role', b.v ->> 'role', 'name', coalesce(
                  (select nullif(p.name, '') from memberships m join people p on p.email = m.email
                    where m.association_id = a.id and m.pid = b.v ->> 'pid' and m.details_shared), b.v ->> 'name')) order by b.n), '[]')
                from jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) with ordinality b(v, n)),
    'joining', jsonb_build_object('open', coalesce(a.config #>> '{joining,open}', 'true') <> 'false'))
  from associations a where a.site = lower(p_site) and a.plan in ('trial', 'active');
$$;
revoke execute on function association_site(text) from public;
grant execute on function association_site(text) to anon, authenticated;

-- The card of an association (as 0054) no longer carries the office bearers: nothing reads them from it, and they now
-- hold members' ids.
create or replace function assoc_card(a public.associations) returns jsonb language sql stable set search_path = ''
as $$ select jsonb_build_object('id', a.id, 'name', a.name, 'plan', a.plan, 'site', a.site, 'week_start', a.week_start,
      'config', coalesce(a.config, '{}'::jsonb) - array['availImport', 'memberImport', 'reportForm', 'groups', 'gradeGroups', 'gradeComps', 'groupChoices', 'about', 'contact', 'bearers', 'publicPage']) $$;
revoke execute on function assoc_card(public.associations) from public, anon, authenticated;
