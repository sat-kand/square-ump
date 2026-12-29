-- The contact email of a public page is no longer sent with the page: bots read it there. It is given only by the
-- contact-email Edge Function, after Cloudflare Turnstile's check.
-- Run after the function, its secret and the app: an older app shows no email once this has run. Safe to run more than once.

-- As 0064, with the email left empty and only whether there is one.
create or replace function association_site(p_site text) returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'logo', coalesce(a.config ->> 'logo', ''),
    'about', left(coalesce(a.config ->> 'about', ''), 1000),
    'contact', jsonb_build_object('name', coalesce(a.config #>> '{contact,name}', ''), 'email', '',
      'hasEmail', coalesce(a.config #>> '{contact,email}', '') <> ''),
    'bearers', (select coalesce(jsonb_agg(jsonb_build_object('role', b.v ->> 'role', 'name', coalesce(
                  (select nullif(p.name, '') from memberships m join people p on p.email = m.email
                    where m.association_id = a.id and m.pid = b.v ->> 'pid' and m.details_shared), b.v ->> 'name')) order by b.n), '[]')
                from jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) with ordinality b(v, n)),
    'joining', jsonb_build_object('open', coalesce(a.config #>> '{joining,open}', 'true') <> 'false'))
  from associations a where a.site = lower(p_site) and a.plan in ('trial', 'active');
$$;
revoke execute on function association_site(text) from public;
grant execute on function association_site(text) to anon, authenticated;

-- The email itself, for the Edge Function only (service key). No visitor or signed-in person can run it.
create or replace function association_contact(p_site text) returns text
language sql stable security definer set search_path = public
as $$
  select coalesce(a.config #>> '{contact,email}', '')
  from associations a where a.site = lower(p_site) and a.plan in ('trial', 'active');
$$;
revoke execute on function association_contact(text) from public, anon, authenticated;
grant execute on function association_contact(text) to service_role;
