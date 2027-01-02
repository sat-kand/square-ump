-- What every table, function and policy must have, read from the catalogue. A new one is checked without being added here.
create temp view app_tables as select c.oid, c.relname::text as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');
create temp view app_functions as select p.oid, p.oid::regprocedure::text as name, p.prosecdef as definer, p.proconfig as config, p.prorettype = 'trigger'::regtype as is_trigger
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not in ('as_user', 'expect', 'denied', 'rows_visible', 'rows_changed', 'drop_associations')
   and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');

do $$ declare t record; f record; r text; begin
  perform expect('there are tables and functions to check', (select count(*) from app_tables) >= 38 and (select count(*) from app_functions) >= 67);
  foreach r in array array['anon', 'authenticated'] loop
    perform expect(r || ' cannot skip row-level security, and is no more than itself', not exists (
      select 1 from pg_roles where rolname = r and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb))
      and not exists (select 1 from pg_auth_members m join pg_roles x on x.oid = m.member where x.rolname = r));
  end loop;

  for t in select * from app_tables order by name loop
    perform expect(t.name || ': row-level security is on', t.rls);
    perform expect(t.name || ': row-level security is forced', t.forced);
    perform expect(t.name || ': closed to signed-out visitors', not has_table_privilege('anon', t.oid, 'delete')
      and not has_any_column_privilege('anon', t.oid, 'select') and not has_any_column_privilege('anon', t.oid, 'insert') and not has_any_column_privilege('anon', t.oid, 'update'));
    -- Logs and reports may be about no association; anything else belongs to one.
    perform expect(t.name || ': a row belongs to an association for good', t.name in ('audit_log', 'error_samples', 'events', 'feedback', 'mail_queue', 'sync_runs', 'usage_events')
      or not exists (select 1 from pg_attribute a where a.attrelid = t.oid and a.attname = 'association_id')
      or exists (select 1 from pg_attribute a join pg_index i on i.indrelid = a.attrelid and i.indisprimary and a.attnum = any(i.indkey)
                  where a.attrelid = t.oid and a.attname = 'association_id' and a.attnotnull));
  end loop;

  -- Emptying a table (truncate) is not covered by row-level security, so nobody using the app may hold it (0048).
  for t in select c.relname::text as name, c.relacl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v') order by 1 loop
    perform expect(t.name || ': nothing beyond read, add, change and delete', not exists (select 1 from aclexplode(t.relacl) a
      where a.grantee in (0, 'anon'::regrole, 'authenticated'::regrole) and a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')));
  end loop;
  create table made_later (id int);
  perform expect('a table made later starts closed to the app', not exists (select 1 from pg_class c, aclexplode(c.relacl) a
    where c.oid = 'made_later'::regclass and a.grantee in (0, 'anon'::regrole, 'authenticated'::regrole)));
  drop table made_later;

  for f in select * from app_functions where definer order by name loop
    perform expect(f.name || ': runs with the owner''s rights, so its search path is fixed', exists (select 1 from unnest(f.config) c where c like 'search_path=%'));
  end loop;
  perform expect('a signed-out visitor can call two functions: the public page, and which Terms apply', (
    select array_agg(name order by name) from app_functions where not is_trigger and has_function_privilege('anon', oid, 'execute')) = array['association_site(text)', 'legal_version()']);
  perform expect('no app function uses the platform owner''s or PlayHQ''s without the server', not exists (
    select 1 from app_functions where name ~ '^(platform_|playhq_)' and has_function_privilege('authenticated', oid, 'execute')));
  -- AL-1: a table is in the change history, or here with why it isn't. A new one fails until someone has decided (docs/security/AUDIT-LOGGING.md, section 3).
  perform expect('every table is in the change history or on the list of those that are not', (
    select array_agg(c.relname::text order by c.relname) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       and coalesce((select bit_or(g.tgtype) from pg_trigger g where g.tgrelid = c.oid and g.tgfoid = 'public.write_audit()'::regprocedure and g.tgenabled in ('O', 'A')), 0) & 28 <> 28) = array[
    'audit_log', 'availability', 'daily_adds', 'error_groups', 'error_samples', 'event_names', 'events', 'feedback', 'feedback_diagnostics', 'game_notes', 'import_turns', 'invite_details', 'kept_agreements', 'lifecycle', 'mail_queue', 'meeting_keys', 'meeting_links',
    'meeting_minutes', 'member_answers', 'membership_ends', 'membership_years', 'people', 'playhq_links', 'playhq_turns', 'playhq_use', 'report_locked', 'round_locked', 'sync_runs', 'terms_acceptances', 'terms_versions', 'usage_days', 'usage_events', 'usage_features', 'usage_left_out', 'usage_metrics', 'usage_people', 'usage_sessions', 'usage_sums']);
  perform expect('nobody using the app can write in the change history', not exists (select 1 from unnest(array['anon', 'authenticated']) w(who), unnest(array['insert', 'update', 'delete']) d(what) where has_table_privilege(w.who, 'public.audit_log', d.what)));
  perform expect('every policy says which role it is for', not exists (select 1 from pg_policies where schemaname in ('public', 'storage') and 'public' = any(roles)));
  perform expect('every view runs with the rights of whoever asks', not exists (
    select 1 from pg_class where relnamespace = 'public'::regnamespace and (relkind = 'm' or (relkind = 'v' and not coalesce('security_invoker=true' = any(reloptions), false)))));
end $$;
