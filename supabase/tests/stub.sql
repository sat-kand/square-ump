-- Stand-ins for what Supabase provides, so the migrations run on plain Postgres.
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;
alter role service_role bypassrls;                                 -- as on Supabase: rights still count, row rules do not
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, last_sign_in_at timestamptz, created_at timestamptz default now());
create function auth.jwt() returns jsonb language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to authenticated, anon;
grant usage on schema public to authenticated, anon;
-- What Supabase itself gives on every new table in public (checked on staging, December 2026): not reading or writing, but these.
alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated, service_role;
do $$ begin if current_setting('server_version_num')::int >= 170000 then
  alter default privileges in schema public grant maintain on tables to anon, authenticated, service_role; end if; end $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
-- The scheduler, the vault, outgoing requests and file storage: only enough for the migrations to run. (run-rls.sh leaves
-- out their "create extension" lines.)
create schema cron; create table cron.job (jobid bigint generated always as identity, jobname text primary key, schedule text, command text);
create function cron.schedule(text, text, text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values ($1, $2, $3) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create schema vault; create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, secret text, created_at timestamptz default now(), updated_at timestamptz default now());
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret, created_at, updated_at from vault.secrets;
create function vault.create_secret(text, text, text) returns uuid language sql as $$ insert into vault.secrets (secret, name) values ($1, $2) returning id $$;
create function vault.update_secret(uuid, text) returns void language sql as $$ update vault.secrets set secret = $2, updated_at = now() where id = $1 $$;
create schema net; create table net._http_response (id bigint, status_code int, error_msg text, content text, timed_out boolean);
create table net.http_request_queue (id bigint, method text, url text, headers jsonb, body bytea, timeout_milliseconds int);
create function net.http_post(url text, body jsonb default null, params jsonb default null, headers jsonb default null, timeout_milliseconds int default 0) returns bigint language sql as $$ select 1::bigint $$;
create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now(), owner uuid, owner_id text);
create function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated; grant select, insert, update, delete on storage.objects to anon, authenticated;
