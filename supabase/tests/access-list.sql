-- Who can reach what in the public schema: one line for each table, view and callable function. run-rls.sh compares it with
-- access.txt, so no right is given or taken without showing in the commit. Reads the catalogue only, so the owner can also
-- run it on a real project (docs/security/SECURITY-BACKLOG.md, item 6). Row-level security then decides which rows.
with roles(r) as (values ('anon'), ('authenticated')),
rels as (
  select c.oid, c.relname::text as name, c.relkind, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
         coalesce('security_invoker=true' = any(c.reloptions), false) as invoker
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')),
verbs as (
  select x.oid, r.r, string_agg(case
      when has_table_privilege(r.r, x.oid, v.verb) then lower(v.verb)
      when v.verb in ('SELECT', 'INSERT', 'UPDATE') then lower(v.verb) || '(' || (
        select string_agg(a.attname, ',' order by a.attname) from pg_attribute a
         where a.attrelid = x.oid and a.attnum > 0 and not a.attisdropped and has_column_privilege(r.r, x.oid, a.attnum, v.verb)) || ')'
      end, ' ' order by v.n) as can
    from rels x cross join roles r
    cross join (values (1, 'SELECT'), (2, 'INSERT'), (3, 'UPDATE'), (4, 'DELETE'), (5, 'TRUNCATE'), (6, 'REFERENCES'), (7, 'TRIGGER')) v(n, verb)
   group by 1, 2)
select line from (
  select 1 as k, x.name, format('%s %s: %s; signed out: %s; signed in: %s',
           case when x.relkind in ('r', 'p') then 'table' else 'view' end, x.name,
           case when x.relkind in ('r', 'p') then case when not x.rls then 'NO ROW SECURITY' when x.forced then 'rls forced' else 'rls on' end
                when x.invoker then 'as the caller' else 'AS THE OWNER' end,
           coalesce((select can from verbs where oid = x.oid and r = 'anon'), 'nothing'),
           coalesce((select can from verbs where oid = x.oid and r = 'authenticated'), 'nothing')) as line
    from rels x
  union all
  select 2, p.proname::text || pg_get_function_identity_arguments(p.oid),
         format('function %s(%s): %s; for %s', p.proname, pg_get_function_identity_arguments(p.oid),
           case when p.prosecdef then 'definer' else 'invoker' end,
           case when has_function_privilege('anon', p.oid, 'execute') then 'everyone, signed out too'
                when has_function_privilege('authenticated', p.oid, 'execute') then 'signed in' else 'the server only' end)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
     and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
) s order by k, name collate "C";
