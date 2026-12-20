-- Each association connects its own PlayHQ account (Settings › Fixtures), or brings its fixtures in by hand.
--
-- The association's PlayHQ organisation ID and API key are kept in Supabase Vault: encrypted at rest with a key
-- Supabase manages, which is never in this database's tables, the repo or the app. Only the `playhq` Edge Function
-- (server side, with the service role) can save, read or delete them, through the three functions below. No signed-in
-- person, admin or not, can read them back: the app only ever sees the last 4 characters.
--
-- associations.playhq_linked says whether an association has connected its own key. Only the Edge Function (or the
-- platform owner) changes it. associations.playhq_org_id stays as it was: the platform owner's own setup, used with the
-- server's shared key until the association connects its own.

create extension if not exists supabase_vault with schema vault;

alter table associations add column if not exists playhq_linked boolean not null default false;

create table if not exists playhq_links (
  association_id text primary key references associations(id) on delete cascade,
  secret_id uuid not null,                     -- the Vault secret holding {"org": ..., "key": ...}
  org_end text not null,                       -- the last 4 characters, to show in Settings
  key_end text not null,
  added_by text not null,
  added_at timestamptz not null default now()
);
alter table playhq_links enable row level security;   -- no access rules: nobody but the service role reads or writes it
revoke all on playhq_links from anon, authenticated;

-- Save (or replace) an association's PlayHQ link.
create or replace function playhq_link_save(p_aid text, p_org text, p_key text, p_by text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare v_id uuid; v_secret text;
begin
  if p_org !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Not a PlayHQ organisation ID'; end if;
  if coalesce(length(p_key), 0) < 8 or length(p_key) > 200 then raise exception 'Not a PlayHQ API key'; end if;
  v_secret := jsonb_build_object('org', lower(p_org), 'key', p_key)::text;
  select secret_id into v_id from playhq_links where association_id = p_aid;
  if v_id is not null and exists (select 1 from vault.secrets where id = v_id) then
    perform vault.update_secret(v_id, v_secret);
  else
    v_id := vault.create_secret(v_secret, 'playhq:' || p_aid || ':' || gen_random_uuid(), 'PlayHQ link for ' || p_aid);
  end if;
  insert into playhq_links (association_id, secret_id, org_end, key_end, added_by, added_at)
  values (p_aid, v_id, right(lower(p_org), 4), right(p_key, 4), lower(p_by), now())
  on conflict (association_id) do update set secret_id = excluded.secret_id, org_end = excluded.org_end,
    key_end = excluded.key_end, added_by = excluded.added_by, added_at = excluded.added_at;
  update associations set playhq_linked = true where id = p_aid;
end $$;

-- An association's PlayHQ organisation ID and key, for the Edge Function to call PlayHQ with. Nothing if not connected.
create or replace function playhq_link_get(p_aid text) returns table (org text, key text)
language sql stable security definer set search_path = public, vault as $$
  select (s.decrypted_secret::jsonb ->> 'org'), (s.decrypted_secret::jsonb ->> 'key')
  from playhq_links l join vault.decrypted_secrets s on s.id = l.secret_id
  where l.association_id = p_aid;
$$;

-- Delete an association's PlayHQ link: the secret goes from Vault at once.
create or replace function playhq_link_remove(p_aid text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare v_id uuid;
begin
  select secret_id into v_id from playhq_links where association_id = p_aid;
  delete from playhq_links where association_id = p_aid;
  if v_id is not null then delete from vault.secrets where id = v_id; end if;
  update associations set playhq_linked = false where id = p_aid;
end $$;

revoke execute on function playhq_link_save(text, text, text, text) from public, anon, authenticated;
revoke execute on function playhq_link_get(text) from public, anon, authenticated;
revoke execute on function playhq_link_remove(text) from public, anon, authenticated;
grant execute on function playhq_link_save(text, text, text, text), playhq_link_get(text), playhq_link_remove(text) to service_role;

-- Only the Edge Function (service role) or the platform owner may say an association is connected; admins cannot.
create or replace function guard_playhq_linked() returns trigger language plpgsql set search_path = public as $$
begin
  if new.playhq_linked is distinct from old.playhq_linked
     and not (current_user in ('postgres', 'service_role', 'supabase_admin')
              or coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') = 'service_role'
              or is_platform_admin()) then
    raise exception 'Connect PlayHQ in Settings › Fixtures';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_playhq_linked on associations;
create trigger trg_guard_playhq_linked before update on associations for each row execute function guard_playhq_linked();

-- Where the fixtures come from (config.fixtureSource: 'playhq' or 'manual') is a Full Admin setting, like the rest of Settings.
create or replace function guard_assoc_perms() returns trigger language plpgsql set search_path = public as $$
declare k text; need text;
begin
  if is_platform_admin() or is_full_officer(old.id) then return new; end if;
  if new.name is distinct from old.name or new.notify_email is distinct from old.notify_email
     or new.week_start is distinct from old.week_start or new.playhq_org_id is distinct from old.playhq_org_id
     or new.timezone is distinct from old.timezone then
    raise exception 'Only a Full Admin can change the association''s settings';
  end if;
  for k in select jsonb_object_keys(coalesce(old.config, '{}') || coalesce(new.config, '{}')) loop
    continue when (new.config -> k) is not distinct from (old.config -> k);
    need := case
      when k in ('timezone', 'playerUmpire', 'termsAccepted', 'fixtureSource') then 'full'
      when k in ('joining', 'membership', 'memberImport') then 'members'
      when k = 'reportForm' then 'reports'
      else null end;
    if need = 'full' or (need is not null and not officer_can(old.id, need)) then
      raise exception 'You do not have permission to change %', k;
    end if;
  end loop;
  return new;
end $$;
