-- What the migrations leave in a database: one line for each thing they define, with a fingerprint of its definition, never the
-- definition or anyone's data. run-rls.sh writes it down after each migration, so state.txt knows which one last set each thing;
-- `npm run db:verify` compares a real database with that. One read-only statement: it also runs in the Supabase SQL editor, after
-- `set local search_path = ''` (names are written out in full then, whoever asks). Rights are not here: access-list.sql has them.
with pub(ns) as (select 'public'::regnamespace),
ours as (select c.oid, c.relname::text as name, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.reloptions from pg_class c, pub where c.relnamespace = ns),
fn as (select p.oid from pg_proc p, pub where p.pronamespace = ns and p.prokind in ('f', 'p')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')),
-- A table that a later migration adds is not there yet in an early state: asked through text, which is only read when it is.
rows(key, val) as (
  select x.kind || ' ' || coalesce((xpath('/row/k/text()', r))[1]::text, ''), (xpath('/row/v/text()', r))[1]::text
    from (values ('flag', 'public.feature_flags', 'select key as k, enabled_by_default::text as v from public.feature_flags'),
                 ('terms version', 'public.terms_versions', 'select version as k, 1 as v from public.terms_versions'),
                 ('nightly job', 'cron.job', 'select jobname as k, md5(schedule || command) as v from cron.job'),
                 ('bucket', 'storage.buckets', 'select id as k, concat_ws(''/'', public, file_size_limit, array_to_string(allowed_mime_types, '','')) as v from storage.buckets'),
                 ('data 0016: no old umpire counts left', 'public.associations', 'select '''' as k, count(*) = 0 as v from public.associations where config ?| array[''gradeUmpires'', ''juniorsUmpired'']'),
                 ('data 0036: no admin notes on games', 'public.game_notes', 'select '''' as k, count(*) = 0 as v from public.games where extra ?| array[''allocBy'', ''addedBy'', ''changeNote'']'),
                 ('data 0042: no typed words kept from a sheet', 'public.associations', 'select '''' as k, count(*) = 0 as v from public.associations a, jsonb_each(case when jsonb_typeof(a.config #> ''{availImport,answers}'') = ''object'' then a.config #> ''{availImport,answers}'' else ''{}'' end) t(word, x) where word !~ ''^#[0-9a-z]+$'''),
                 ('data 0044: no meeting link or join answer in the open', 'public.member_answers', 'select '''' as k, (select count(*) from public.memberships where answers is not null) + (select count(*) from public.meetings where link <> ''https://hidden.invalid'') = 0 as v')
         ) x(kind, needs, ask),
         lateral (select case when to_regclass(x.needs) is not null then query_to_xml(x.ask, true, true, '') end as doc) d,
         lateral unnest(case when d.doc is not null then xpath('/x/row', ('<x>' || d.doc::text || '</x>')::xml) end) r),
things(key, val) as (
  select 'table ' || name, concat_ws('/', relrowsecurity, relforcerowsecurity) from ours where relkind in ('r', 'p')
  union all select 'view ' || name, concat_ws('/', reloptions::text, pg_get_viewdef(oid)) from ours where relkind in ('v', 'm')
  union all select 'column ' || o.name || '.' || a.attname, concat_ws('/', format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated, pg_get_expr(d.adbin, d.adrelid))
    from ours o join pg_attribute a on a.attrelid = o.oid and a.attnum > 0 and not a.attisdropped left join pg_attrdef d on d.adrelid = o.oid and d.adnum = a.attnum where o.relkind in ('r', 'p')
  union all select 'constraint ' || o.name || '.' || k.conname, pg_get_constraintdef(k.oid) || k.convalidated from ours o join pg_constraint k on k.conrelid = o.oid where k.contype <> 'n'
  union all select 'index ' || i.relname, pg_get_indexdef(i.oid) from ours o join pg_index x on x.indrelid = o.oid join pg_class i on i.oid = x.indexrelid
  union all select 'trigger ' || o.name || '.' || t.tgname, t.tgenabled::text || pg_get_triggerdef(t.oid) from ours o join pg_trigger t on t.tgrelid = o.oid where not t.tgisinternal
  union all select 'rule ' || p.tablename || '.' || p.policyname, concat_ws('/', p.permissive, p.roles::text, p.cmd, p.qual, p.with_check) from pg_policies p
    where p.schemaname = 'public' or (p.schemaname = 'storage' and p.policyname like 'association\_logos%')
  union all select 'function ' || replace(fn.oid::regprocedure::text, 'public.', ''), pg_get_functiondef(fn.oid) from fn
  union all select 'type ' || t.typname, t.typtype::text from pg_type t, pub where t.typnamespace = ns and t.typtype in ('e', 'd')
  union all select 'data 0027: the backup account ' || r.rolname, concat_ws('/', r.rolcanlogin, r.rolbypassrls, r.rolsuper, r.rolconnlimit, r.rolconfig::text, pg_has_role(r.oid, 'pg_read_all_data', 'member')) from pg_roles r where r.rolname = 'backup_reader'
  union all select 'new tables open to ' || g.who, string_agg(a.privilege_type, ',' order by a.privilege_type) from pg_default_acl d, pub, aclexplode(d.defaclacl) a, lateral (select a.grantee::regrole::text) g(who)
    where d.defaclnamespace = ns and d.defaclobjtype = 'r' and d.defaclrole = current_user::regrole and g.who in ('anon', 'authenticated') group by g.who
  union all select trim(key), val from rows)
select key || '|' || left(md5(coalesce(val, '')), 12) as line from things order by key collate "C"
