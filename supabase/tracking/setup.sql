-- Where a database keeps which migrations it has had (docs/DATABASE-MIGRATIONS.md). Nothing the app has is touched, nobody but
-- the database's owner can reach it, and it is not a numbered migration: it has to be there before the first one is recorded.
-- Printed by `npm run db:baseline`, never run by itself.
--
-- The history is Supabase's own table, exactly as its command line tool makes it, so that tool can take over any day.
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;
-- Beside it, what that table has no place for: fingerprint, commit, when, how it went, and on what evidence. Lines are only added.
-- It never says by itself that a migration ran: that is the history's word, and `npm run db:status` says when the two disagree.
create schema if not exists release_log;
create table if not exists release_log.environment (
  one boolean primary key default true check (one),
  name text not null check (name in ('staging', 'production')));
create table if not exists release_log.entries (
  id bigint generated always as identity primary key,
  version text not null check (version ~ '^[0-9]{4}$'),
  file text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  commit text,
  event text not null check (event in ('baseline', 'started', 'applied', 'failed')),
  evidence text not null check (evidence in ('ran here', 'definitions match', 'replaced, and what replaced it matches', 'its effect is not there', 'did not run')),
  note text check (length(note) <= 500),
  by_role text not null default session_user,
  at timestamptz not null default clock_timestamp());
create or replace function release_log.only_added() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'The release log is only added to'; end $$;
drop trigger if exists only_added on release_log.entries;
create trigger only_added before update or delete or truncate on release_log.entries for each statement execute function release_log.only_added();
alter table supabase_migrations.schema_migrations enable row level security;
alter table release_log.environment enable row level security;
alter table release_log.entries enable row level security;
revoke all on schema supabase_migrations, release_log from public, anon, authenticated, service_role;
revoke all on all tables in schema supabase_migrations, release_log from public, anon, authenticated, service_role;
revoke all on all functions in schema release_log from public, anon, authenticated, service_role;
