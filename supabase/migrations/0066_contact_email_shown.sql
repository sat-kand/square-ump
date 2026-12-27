-- The contact email of a public page is sent with the page again, as before 0065: the check in front of it was too slow
-- (owner, 27 December 2026). Run before or after the app. Safe to run more than once.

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

drop function if exists association_contact(text);
