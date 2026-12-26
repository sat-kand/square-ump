-- Backlog items 4 and 5 (docs/security/SECURITY-BACKLOG.md). Nothing the app does changes: run it before or after the app's
-- release. It changes no data. Safe to run more than once.

-- Item 5. Supabase gives its app roles rights on every new table that the app never uses: truncate (emptying a table, which
-- row-level security does not cover), references, trigger and, from Postgres 17, maintain. Taken away from every table and
-- view; reading, adding, changing and deleting stay as they were. Read from what is really there, so it fits any version.
do $$ declare r record; begin
  for r in select distinct c.oid::regclass as tbl, a.privilege_type as p, a.grantee::regrole as who
             from pg_class c, aclexplode(c.relacl) a
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
              and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
              and a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE') loop
    execute format('revoke %s on table %s from %s', r.p, r.tbl, r.who);
  end loop;
end $$;
-- New tables start with nothing; the migration that makes one grants what it needs.
alter default privileges in schema public revoke all on tables from anon, authenticated;

-- Item 4. Row-level security is already on for these 12. Forced, it also covers their owner, as on every other table.
alter table events            force row level security;
alter table feedback          force row level security;
alter table match_reports     force row level security;
alter table meeting_links     force row level security;
alter table member_answers    force row level security;
alter table playhq_links      force row level security;
alter table report_locked     force row level security;
alter table report_reopens    force row level security;
alter table round_locked      force row level security;
alter table round_reopens     force row level security;
alter table terms_acceptances force row level security;
alter table terms_versions    force row level security;
