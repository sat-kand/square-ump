-- Bug reports and suggestions from the people using Square Ump. Only the platform owner reads them. Safe to run more than once.
create table if not exists feedback (
  id             bigint generated always as identity primary key,
  at             timestamptz not null default now(),
  kind           text not null check (kind in ('bug', 'idea')),
  message        text not null check (char_length(btrim(message)) between 3 and 4000),
  email          text not null default jwt_email(),                              -- from their sign-in, never typed
  name           text check (char_length(name) <= 120),
  association_id text references associations(id) on delete set null,            -- the one they had open
  page           text check (char_length(page) <= 200),
  device         text check (char_length(device) <= 200),
  version        text check (char_length(version) <= 40),
  status         text not null default 'new' check (status in ('new', 'planned', 'fixed', 'closed')),
  notes          text not null default '' check (char_length(notes) <= 4000),    -- the owner's own
  emailed_at     timestamptz,                                                    -- in a daily email (migration 0026)
  email_request  bigint
);
create index if not exists feedback_at_idx on feedback (at desc);
alter table feedback enable row level security;

-- At most 10 a day from one person.
create or replace function feedback_today() returns int language sql stable security definer set search_path = public
as $$ select count(*)::int from feedback where email = jwt_email() and at > now() - interval '24 hours' $$;
revoke execute on function feedback_today() from public, anon;
grant execute on function feedback_today() to authenticated;

-- A person can only send what they say: when, who (their sign-in) and the status are the database's to fill in.
revoke all on feedback from anon, authenticated;
grant select on feedback to authenticated;                                       -- which rows: see the policies
grant insert (kind, message, name, association_id, page, device, version) on feedback to authenticated;
grant update (status, notes) on feedback to authenticated;
drop policy if exists feedback_send on feedback;
create policy feedback_send on feedback for insert to authenticated with check (
  email = jwt_email() and feedback_today() < 10 and (association_id is null or in_assoc(association_id)));
drop policy if exists feedback_read on feedback;
create policy feedback_read on feedback for select to authenticated using (is_platform_admin());
drop policy if exists feedback_update on feedback;
create policy feedback_update on feedback for update to authenticated using (is_platform_admin()) with check (is_platform_admin());

-- Start-up (0014) also says whether this is the platform owner, and how many new reports wait. Nothing for anyone else.
create or replace function start_context() returns jsonb
language sql stable set search_path = public
as $$
  with mine as (
    select association_id from memberships where email = jwt_email()
    union
    select association_id from officers where email = jwt_email()
  )
  select jsonb_build_object(
    'memberships', coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object('people', to_jsonb(p)))
                             from memberships m left join people p on p.email = m.email where m.email = jwt_email()), '[]'::jsonb),
    'officers',    coalesce((select jsonb_agg(jsonb_build_object('association_id', o.association_id, 'perms', to_jsonb(o.perms)))
                             from officers o where o.email = jwt_email()), '[]'::jsonb),
    'associations', coalesce((select jsonb_agg(to_jsonb(a)) from associations a where a.id in (select association_id from mine)), '[]'::jsonb),
    'defaults',    coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'enabled_by_default', f.enabled_by_default)) from feature_flags f), '[]'::jsonb),
    'flags',       coalesce((select jsonb_agg(jsonb_build_object('association_id', af.association_id, 'key', af.key, 'enabled', af.enabled))
                             from association_flags af where af.association_id in (select association_id from mine)), '[]'::jsonb),
    'owner',       case when is_platform_admin() then jsonb_build_object('waiting', (select count(*) from feedback where status = 'new')) end
  );
$$;
revoke execute on function start_context() from public, anon;
grant execute on function start_context() to authenticated;
