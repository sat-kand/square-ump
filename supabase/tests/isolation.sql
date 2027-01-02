-- Every table, tried by people it is not for: nobody signed in, someone in no association, and an admin of another one.
-- Runs after rls.sql, on the rows that leaves. A new table is tried without being added here, but it needs a made-up row.
reset role; select as_user('');

-- Rows for the tables rls.sql leaves empty, put in past the triggers. A table with nothing in it would prove nothing.
set session_replication_role = replica;
insert into associations (id, name) values ('iso', 'Isolation');
insert into people (email, name) values ('iso@x.test', 'Iso');
insert into association_flags (association_id, key, enabled) values ('iso', 'playhq', false);
insert into game_notes (association_id, game_id) values ('iso', 'g');
insert into grades (association_id, name) values ('iso', 'A');
insert into groups (association_id, key, name) values ('iso', 'k', 'Seniors');
insert into meeting_attendance (association_id, meeting_id, email) values ('iso', 'm', 'iso@x.test');
insert into meeting_minutes (association_id, meeting_id, items, saved_by) values ('iso', 'm', '[]', 'Iso');
insert into membership_ends (association_id, year, email, until, how) values ('iso', 2001, 'iso@x.test', current_date, 'left');
insert into playhq_links (association_id, secret_id, org_end, key_end, added_by) values ('iso', gen_random_uuid(), 'x', 'x', 'iso@x.test');
insert into report_locked (association_id, game_id, day) values ('iso', 'g', current_date);
insert into round_locked (association_id, round_id, day) values ('iso', 'r', current_date);
insert into sync_runs (association_id) values ('iso');
insert into lifecycle (kind, target) values ('association', 'iso');
insert into kept_agreements (version, agreed_on) values ('2026-12-31', current_date);
insert into subscriptions (association_id, kind, notice_on, agreed_on, agreed_by, price_cents, every, starts_on) select a, 'paid', current_date - 90, current_date - 80, 'Full Admin, letter', 2000, 'month', current_date - 50 from unnest('{iso}'::text[]) a;
insert into invoices (association_id, number, issued_on, period_from, period_to, amount_cents, due_on) select a, 'INV-' || a, current_date - 40, current_date - 40, current_date - 10, 2000, current_date + 20 from unnest('{iso}'::text[]) a;
insert into daily_adds (email, association_id, kind, day, n) values ('iso@x.test', 'iso', 'games', current_date, 1);
insert into import_turns (association_id, email, kind, token) values ('iso', 'iso@x.test', 'members', 'iso-token');
insert into playhq_use (association_id, email, kind, day, n, since, lately) values ('iso', '', 'games', current_date, 1, now(), 1);
insert into playhq_turns (association_id, email, token) values ('iso', 'iso@x.test', 'iso-token');
insert into usage_sessions (id, who, schema, env) values ('00000000-0000-4000-8000-00000000150a', gen_random_uuid(), 1, 'staging');
insert into usage_events (id, at, session_id, name, association_id) values (gen_random_uuid(), now(), '00000000-0000-4000-8000-00000000150a', 'app_open', 'iso');
insert into error_groups (fingerprint, env, kind, severity) values (md5('iso'), 'staging', 'caught', 'error');
insert into error_samples (id, at, env, fingerprint, association_id) values (gen_random_uuid(), now(), 'staging', md5('iso'), 'iso');
insert into usage_days values (current_date, 'iso', gen_random_uuid(), 1, 1, true, false, true, false, false, true, false);
insert into usage_features (month, association_id, who, name, times, days, admin, umpire, env) values (current_date, 'iso', gen_random_uuid(), 'round_published', 1, 1, true, false, 'staging');
insert into usage_people (month, env, association_id, who, active, admin, umpire, phone, tablet, desktop, installed, in_browser, screens, kit) values (date_trunc('month', current_date)::date, 'staging', 'iso', gen_random_uuid(), 1, 1, 0, 1, 0, 0, 1, 0, 1, 1);
insert into usage_sums (association_id, span, env, start, data) values ('iso', 'day', 'staging', current_date, '{"people":{"":9}}');
insert into usage_left_out values ('iso', 'a test');
insert into usage_metrics (day, association_id, metric, value) values (current_date, 'iso', 'day_people', 9);
insert into feedback_diagnostics (feedback_id, data) values (-1, '{}');
set session_replication_role = origin;

do $$
declare t record; other text := 'o2@x.test';         -- an admin of the association 'other', and of nothing else (rls.sql)
begin
  perform expect('the other admin is an admin of one association only', (select array_agg(association_id) from officers where email = other) = array['other']
    and not exists (select 1 from memberships where email = other and association_id <> 'other'));
  for t in select c.relname::text as name, c.relkind = 'v' as is_view, exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'association_id') as of_assoc
             from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v') order by 1 loop
    reset role; perform as_user('');
    perform expect(t.name || ': has rows to hide', rows_visible(format('select 1 from %I', t.name)) > 0);

    set role anon;
    perform expect(t.name || ': signed out, nothing', rows_visible(format('select 1 from %I', t.name)) = 0);

    set role authenticated; perform as_user('stranger@nowhere.test');
    if t.name <> 'feature_flags' then             -- which features exist, the same for everyone
      perform expect(t.name || ': in no association, nothing', rows_visible(format('select 1 from %I', t.name)) = 0);
    end if;
    if not t.is_view then
      perform expect(t.name || ': in no association, nothing to change', rows_changed(format('delete from %I', t.name)) = 0);
    end if;

    perform as_user(other);
    if t.of_assoc then
      perform expect(t.name || ': an admin elsewhere sees no other association''s', rows_visible(format('select 1 from %I where association_id is distinct from %L', t.name, 'other')) = 0);
      if not t.is_view then
        perform expect(t.name || ': an admin elsewhere changes no other association''s', rows_changed(format('update %I set association_id = association_id where association_id is distinct from %L', t.name, 'other')) = 0);
        perform expect(t.name || ': an admin elsewhere removes no other association''s', rows_changed(format('delete from %I where association_id is distinct from %L', t.name, 'other')) = 0);
      end if;
    elsif t.name = 'associations' then
      perform expect('associations: an admin elsewhere sees their own only', rows_visible('select 1 from associations where id <> ''other''') = 0);
      perform expect('associations: an admin elsewhere changes no other', rows_changed('update associations set name = name where id <> ''other''') = 0);
    elsif t.name = 'people' then
      perform expect('people: an admin elsewhere sees only themselves and their own members', rows_visible(
        'select 1 from people p where p.email <> jwt_email() and not exists (select 1 from memberships m where m.email = p.email and m.association_id = ''other'')') = 0);
      perform expect('people: an admin elsewhere edits nobody', rows_changed('update people set name = name where email <> jwt_email()') = 0);
    elsif t.name <> 'feature_flags' then
      perform expect(t.name || ': an admin elsewhere, nothing', rows_visible(format('select 1 from %I', t.name)) = 0);
    end if;
  end loop;
  reset role;
end $$;
