-- What a database holds, one line each: every table with its number of rows and a sum over all its content, every rule on
-- who may read or change what, every function, trigger and index. The backup is good when the restored copy gives the
-- same lines as the live database. Read-only.
set timezone = 'UTC'; set datestyle = 'ISO, YMD'; set intervalstyle = 'postgres'; set extra_float_digits = 1; set bytea_output = 'hex'; set search_path = '';
select format('select %L, count(*), coalesce(sum(pg_catalog.hashtextextended(t::text, 0)::numeric), 0) from %I.%I t;', 'table ' || n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname in ('users', 'identities')))
order by n.nspname, c.relname
\gexec
-- A counter moves on while the copy is made (it is not part of a snapshot), so what matters is that it is past every number used.
select format('select %L, coalesce(max(t.%I), 0) <= (select last_value from %I.%I) from %I.%I t;', 'counter ' || c.relname || ' is past its table', a.attname, n.nspname, c.relname, n.nspname, r.relname)
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
join pg_catalog.pg_depend d on d.classid = 'pg_catalog.pg_class'::regclass and d.objid = c.oid and d.refclassid = 'pg_catalog.pg_class'::regclass and d.deptype in ('a', 'i') and d.refobjsubid > 0
join pg_catalog.pg_class r on r.oid = d.refobjid join pg_catalog.pg_attribute a on a.attrelid = r.oid and a.attnum = d.refobjsubid
where c.relkind = 'S' and n.nspname = 'public' order by c.relname
\gexec
select 'security ' || c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1;
select 'rule ' || tablename || '.' || policyname, md5(concat_ws('|', permissive, roles::text, cmd, qual, with_check)) from pg_catalog.pg_policies where schemaname = 'public' order by 1;
select distinct 'access ' || c.relname || ' ' || coalesce(nullif(a.grantee, 0)::regrole::text, 'everyone') || ' ' || a.privilege_type
from pg_catalog.pg_class c, pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault(case c.relkind when 'S' then 's' else 'r' end::"char", c.relowner))) a
where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'S') order by 1;
select distinct 'access ' || p.oid::regprocedure::text || ' ' || coalesce(nullif(a.grantee, 0)::regrole::text, 'everyone')
from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
where p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1;
select 'function ' || p.oid::regprocedure::text, md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p') and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1;
select 'trigger ' || t.tgname || ' ' || t.tgrelid::regclass::text, t.tgenabled, md5(pg_catalog.pg_get_triggerdef(t.oid)) from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relnamespace = 'public'::regnamespace order by 1;
select 'index ' || indexname, md5(indexdef) from pg_catalog.pg_indexes where schemaname = 'public' order by 1;
