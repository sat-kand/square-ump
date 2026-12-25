-- What every table, function and policy must have, read from the catalogue. A new one is checked without being added here.
create temp view app_tables as select c.oid, c.relname::text as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');
create temp view app_functions as select p.oid, p.oid::regprocedure::text as name, p.prosecdef as definer, p.proconfig as config, p.prorettype = 'trigger'::regtype as is_trigger
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not in ('as_user', 'expect', 'denied', 'rows_visible', 'rows_changed')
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
    -- Backlog item 4 names the 12 left out. The list only gets shorter: a new table is forced from the start.
    perform expect(t.name || ': row-level security is forced, or it is a known exception', t.forced or t.name in ('events', 'feedback',
      'match_reports', 'meeting_links', 'member_answers', 'playhq_links', 'report_locked', 'report_reopens', 'round_locked',
      'round_reopens', 'terms_acceptances', 'terms_versions'));
    perform expect(t.name || ': closed to signed-out visitors', not has_table_privilege('anon', t.oid, 'delete')
      and not has_any_column_privilege('anon', t.oid, 'select') and not has_any_column_privilege('anon', t.oid, 'insert') and not has_any_column_privilege('anon', t.oid, 'update'));
    -- Logs and reports may be about no association; anything else belongs to one.
    perform expect(t.name || ': a row belongs to an association for good', t.name in ('audit_log', 'events', 'feedback', 'mail_queue', 'sync_runs')
      or not exists (select 1 from pg_attribute a where a.attrelid = t.oid and a.attname = 'association_id')
      or exists (select 1 from pg_attribute a join pg_index i on i.indrelid = a.attrelid and i.indisprimary and a.attnum = any(i.indkey)
                  where a.attrelid = t.oid and a.attname = 'association_id' and a.attnotnull));
  end loop;

  for f in select * from app_functions where definer order by name loop
    perform expect(f.name || ': runs with the owner''s rights, so its search path is fixed', exists (select 1 from unnest(f.config) c where c like 'search_path=%'));
  end loop;
  perform expect('the public page is the only function a signed-out visitor can call', (
    select array_agg(name) from app_functions where not is_trigger and has_function_privilege('anon', oid, 'execute')) = array['association_site(text)']);
  perform expect('no app function uses the platform owner''s or PlayHQ''s without the server', not exists (
    select 1 from app_functions where name ~ '^(platform_|playhq_)' and has_function_privilege('authenticated', oid, 'execute')));
  perform expect('every policy says which role it is for', not exists (select 1 from pg_policies where schemaname in ('public', 'storage') and 'public' = any(roles)));
  perform expect('every view runs with the rights of whoever asks', not exists (
    select 1 from pg_class where relnamespace = 'public'::regnamespace and (relkind = 'm' or (relkind = 'v' and not coalesce('security_invoker=true' = any(reloptions), false)))));
end $$;
