-- Subscriptions by hand, and an association that has not paid is read-only (SUB-2). Run it before or after the app's release: without the app's part nobody is told why.
-- Safe to run more than once. It charges nobody: both tables start empty, and an association without an invoice is as it was.
--   Who: Oxley Tech only, in the SQL editor (platform_*). A Full Admin sees the invoice that is due; nobody else sees that money is the reason.
--   Unpaid is worked out, never stored: an invoice neither paid nor cancelled, from the day after its due day on the association's own clock. So it starts
--   and ends by itself, and a suspension or a closing is never touched by it. docs/SUBSCRIPTIONS.md says how it is used.

create table if not exists subscriptions (
  association_id text primary key references associations (id),              -- no cascade: a record of money outlives everything else
  kind text not null check (kind in ('pilot', 'trial', 'paid')),             -- none at all: free
  until date,                                                               -- a pilot or trial: when to talk again. Nothing happens by itself
  notice_on date, agreed_on date, agreed_by text check (length(agreed_by) <= 120 and agreed_by !~ '@'),      -- their role and where it is written, never an address
  price_cents integer check (price_cents between 1 and 10000000), every text check (every in ('month', 'year')), starts_on date,
  ends_on date, note text check (length(note) <= 300 and note !~ '@'),
  constraint paid_is_agreed check (kind <> 'paid' or (notice_on is not null and agreed_on is not null and agreed_by is not null and price_cents is not null and every is not null and starts_on is not null)),
  constraint thirty_days_notice check (kind <> 'paid' or starts_on >= notice_on + 30),      -- Terms, section 10
  constraint agreed_before_it_starts check (kind <> 'paid' or starts_on >= agreed_on));
create table if not exists invoices (
  association_id text not null references associations (id), number text not null check (number ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,29}$'),
  issued_on date not null, period_from date not null, period_to date not null, amount_cents integer not null check (amount_cents between 1 and 10000000), due_on date not null,
  paid_on date, void_on date, note text check (length(note) <= 300 and note !~ '@'),
  primary key (association_id, number), constraint invoices_number_once unique (number),
  constraint invoice_days check (period_to >= period_from and due_on >= issued_on), constraint paid_or_void check (paid_on is null or void_on is null));
create index if not exists invoices_open on invoices (association_id, due_on) where paid_on is null and void_on is null;
alter table subscriptions enable row level security; alter table subscriptions force row level security;
alter table invoices enable row level security; alter table invoices force row level security;
revoke all on subscriptions, invoices from public, anon, authenticated, service_role;
drop trigger if exists audit_subscriptions on subscriptions;
create trigger audit_subscriptions after insert or update or delete on subscriptions for each row execute function write_audit();
drop trigger if exists audit_invoices on invoices;
create trigger audit_invoices after insert or update or delete on invoices for each row execute function write_audit();

-- An invoice fits what was agreed, and once written only whether it is paid changes. Put right by cancelling it and writing another.
create or replace function guard_invoice() returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions;
begin
  if tg_op = 'DELETE' then raise exception 'An invoice is never deleted. Cancel it: platform_void_invoice.'; end if;
  if tg_op = 'UPDATE' then
    if (new.association_id, new.number, new.issued_on, new.period_from, new.period_to, new.amount_cents, new.due_on) is distinct from (old.association_id, old.number, old.issued_on, old.period_from, old.period_to, old.amount_cents, old.due_on) then
      raise exception 'An invoice does not change. Cancel it and write a new one.'; end if;
    return new;
  end if;
  select * into s from public.subscriptions x where x.association_id = new.association_id;
  if s.kind is distinct from 'paid' then raise exception 'No price has been agreed with this association: nothing is charged without it.'; end if;
  if new.issued_on < s.agreed_on or new.period_from < s.starts_on or new.due_on < s.starts_on then raise exception 'Nothing is charged for the time before %, when the agreed subscription starts.', s.starts_on; end if;
  if new.period_from > s.ends_on then raise exception 'The subscription ends on %.', s.ends_on; end if;
  return new;
end $$;
revoke execute on function guard_invoice() from public, anon, authenticated, service_role;
drop trigger if exists guard_invoice on invoices;
create trigger guard_invoice before insert or update or delete on invoices for each row execute function guard_invoice();

-- ===== unpaid =====
-- From midnight after the due day, on a clock in that zone.
create or replace function past_due(due date, zone text, at timestamptz) returns boolean language sql stable set search_path = '' as $$ select due < (at at time zone public.safe_zone(zone))::date $$;
revoke execute on function past_due(date, text, timestamptz) from public, anon, authenticated, service_role;
create or replace function unpaid(aid text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.invoices i where i.association_id = aid and i.paid_on is null and i.void_on is null and public.past_due(i.due_on, public.assoc_zone(aid), now())) $$;
revoke execute on function unpaid(text) from public, anon, authenticated, service_role;

-- Every rule that lets someone change something asks this (SUB-1), so this one line makes an unpaid association read-only everywhere.
create or replace function assoc_open(aid text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.associations a where a.id = aid and a.plan in ('trial', 'active')) and not public.unpaid(aid) $$;

-- What a Full Admin is shown: the first open invoice, from seven days before it is due.
create or replace function billing_notice(aid text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('invoice', i.number, 'due', i.due_on, 'overdue', i.due_on < public.assoc_today(aid)) from public.invoices i
   where i.association_id = aid and i.paid_on is null and i.void_on is null and i.due_on <= public.assoc_today(aid) + 7 and public.is_full_officer(aid) order by i.due_on, i.number limit 1 $$;
revoke execute on function billing_notice(text) from public, anon, authenticated, service_role;
-- read_only: nothing can be saved now, without why. Only there when it is so, as most of the time nothing is sent.
create or replace function standing_of(aid text, plan text) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when plan in ('trial', 'active') and not exists (select 1 from public.invoices i where i.association_id = aid and i.paid_on is null and i.void_on is null) then '{}'::jsonb
              else case when plan not in ('trial', 'active') or public.unpaid(aid) then '{"read_only": true}'::jsonb else '{}'::jsonb end || coalesce((select jsonb_build_object('billing', b) from public.billing_notice(aid) b where b is not null), '{}'::jsonb) end $$;
revoke execute on function standing_of(text, text) from public, anon, authenticated, service_role;

create or replace function own_associations(ids text[] default null) returns setof jsonb language sql stable security definer set search_path = '' as $$
  select case when a.id = any (r.readers) or public.owner_reads(a.id) then to_jsonb(a)
              when m.email is not null and not coalesce(m.rejected, false) and (coalesce(m.suspended, false) or m.renewed_year is not null)
                then jsonb_set(public.assoc_card(a), '{config}', (public.assoc_card(a) -> 'config') || coalesce((select jsonb_object_agg(k, v) from jsonb_each(a.config) c(k, v)
                       where k in ('groups', 'gradeGroups', 'gradeComps', 'reportForm', 'season')), '{}'::jsonb) || jsonb_build_object('alerts', coalesce(a.notify_email, '') <> ''))
              else public.assoc_card(a) end || public.standing_of(a.id, a.plan)
    from (select public.reader_assocs() as readers) r cross join public.associations a
    left join public.memberships m on m.association_id = a.id and m.email = public.jwt_email() and m.email <> ''
   where (ids is null or a.id = any (ids)) and (m.email is not null or a.id = any (r.readers) or (ids is not null and public.owner_reads(a.id)))
$$;
-- The public page stays when an association has not paid; only joining waits, as a request could not be saved.
create or replace function association_site(p_site text) returns jsonb language sql stable security definer set search_path = 'public' as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'logo', coalesce(a.config ->> 'logo', ''),
    'about', left(coalesce(a.config ->> 'about', ''), 1000),
    'contact', jsonb_build_object('name', coalesce(a.config #>> '{contact,name}', ''), 'email', coalesce(a.config #>> '{contact,email}', '')),
    'bearers', (select coalesce(jsonb_agg(jsonb_build_object('role', b.v ->> 'role', 'name', coalesce(
                  (select nullif(p.name, '') from memberships m join people p on p.email = m.email
                    where m.association_id = a.id and m.pid = b.v ->> 'pid' and m.details_shared), b.v ->> 'name')) order by b.n), '[]')
                from jsonb_array_elements(case when jsonb_typeof(a.config -> 'bearers') = 'array' then a.config -> 'bearers' else '[]' end) with ordinality b(v, n)),
    'joining', jsonb_build_object('open', coalesce(a.config #>> '{joining,open}', 'true') <> 'false' and not public.unpaid(a.id)))
  from associations a where a.site = lower(p_site) and a.plan in ('trial', 'active');
$$;
create or replace function association_cards(ids text[] default null) returns setof jsonb language sql stable security definer set search_path = '' as $$
  select public.assoc_card(a) || case when public.unpaid(a.id) then '{"read_only": true}'::jsonb else '{}'::jsonb end from public.associations a where a.plan in ('trial', 'active') and (ids is null or a.id = any (ids)) order by a.name $$;

-- ===== by hand, in the SQL editor =====
create or replace function platform_trial(aid text, kind text, until date, note text default null) returns text language plpgsql security definer set search_path = '' as $$
begin
  if kind not in ('pilot', 'trial') then raise exception 'pilot or trial?'; end if;
  insert into public.subscriptions as s (association_id, kind, until, note) values (aid, kind, until, note)
    on conflict (association_id) do update set kind = excluded.kind, until = excluded.until, note = excluded.note where s.kind <> 'paid';
  if not found then raise exception 'A paid subscription has been agreed here. End it first: platform_end_subscription.'; end if;
  return format('%s: %s until %s. Nothing happens by itself on that day.', aid, kind, until);
end $$;
-- A price that was told to them on one day and agreed to on another. A new price is agreed the same way, with new notice.
create or replace function platform_agree(aid text, notice_on date, agreed_on date, agreed_by text, price_cents integer, every text, starts_on date, note text default null) returns text language plpgsql security definer set search_path = '' as $$
begin
  insert into public.subscriptions as s (association_id, kind, notice_on, agreed_on, agreed_by, price_cents, every, starts_on, note) values (aid, 'paid', notice_on, agreed_on, agreed_by, price_cents, every, starts_on, note)
    on conflict (association_id) do update set kind = 'paid', until = null, notice_on = excluded.notice_on, agreed_on = excluded.agreed_on, agreed_by = excluded.agreed_by, price_cents = excluded.price_cents, every = excluded.every,
      starts_on = excluded.starts_on, ends_on = null, note = excluded.note;
  return format('%s: $%s a %s from %s. No invoice has been written.', aid, to_char(price_cents / 100.0, 'FM999990.00'), every, starts_on);
end $$;
create or replace function platform_invoice(aid text, number text, issued_on date, period_from date, period_to date, amount_cents integer, due_on date) returns text language plpgsql security definer set search_path = '' as $$
begin
  insert into public.invoices (association_id, number, issued_on, period_from, period_to, amount_cents, due_on) values (aid, number, issued_on, period_from, period_to, amount_cents, due_on);
  return format('%s for %s: $%s, due %s. Without a payment written down, %s is read-only from %s.', number, aid, to_char(amount_cents / 100.0, 'FM999990.00'), due_on, aid, due_on + 1);
end $$;
create or replace function one_invoice(aid text, n text) returns public.invoices language plpgsql security definer set search_path = '' as $$
declare i public.invoices;
begin
  select * into i from public.invoices x where x.association_id = aid and x.number = n for update;
  if i.number is null then raise exception 'There is no invoice % for %.', n, aid; end if;
  return i;
end $$;
-- What is true now, in words, after each step: paying never lifts a suspension or a closing.
create or replace function how_it_stands(aid text) returns text language sql stable security definer set search_path = '' as $$
  select case when a.plan = 'closed' then 'It is closed for good.' when a.plan not in ('trial', 'active') then 'It is suspended, which this does not change.' when public.unpaid(aid) then 'It is read-only: an invoice is past its due day.' else 'It is open.' end from public.associations a where a.id = aid $$;
create or replace function platform_paid(aid text, number text, paid_on date) returns text language plpgsql security definer set search_path = '' as $$
declare i public.invoices := public.one_invoice(aid, number);
begin
  if i.void_on is not null then raise exception 'Invoice % was cancelled.', number; end if;
  if paid_on is null or paid_on > public.assoc_today(aid) + 1 or paid_on < i.issued_on - 60 then raise exception 'Check the day it was paid.'; end if;
  update public.invoices x set paid_on = platform_paid.paid_on where x.association_id = aid and x.number = platform_paid.number;
  return format('%s is paid. %s', number, public.how_it_stands(aid));
end $$;
create or replace function platform_not_paid(aid text, number text, why text) returns text language plpgsql security definer set search_path = '' as $$
declare i public.invoices := public.one_invoice(aid, number);
begin
  if i.paid_on is null then raise exception 'Invoice % is not marked as paid.', number; end if;
  if length(btrim(coalesce(why, ''))) < 3 then raise exception 'Say why.'; end if;
  update public.invoices x set paid_on = null, note = why where x.association_id = aid and x.number = platform_not_paid.number;
  return format('%s is open again. %s', number, public.how_it_stands(aid));
end $$;
create or replace function platform_void_invoice(aid text, number text, why text) returns text language plpgsql security definer set search_path = '' as $$
declare i public.invoices := public.one_invoice(aid, number);
begin
  if i.paid_on is not null then raise exception 'Invoice % is paid. A refund is written in its note; it is not cancelled.', number; end if;
  if length(btrim(coalesce(why, ''))) < 3 then raise exception 'Say why.'; end if;
  update public.invoices x set void_on = public.assoc_today(aid), note = why where x.association_id = aid and x.number = platform_void_invoice.number;
  return format('%s is cancelled. %s', number, public.how_it_stands(aid));
end $$;
create or replace function platform_end_subscription(aid text, ends_on date, why text) returns text language plpgsql security definer set search_path = '' as $$
begin
  if length(btrim(coalesce(why, ''))) < 3 then raise exception 'Say why.'; end if;
  update public.subscriptions s set ends_on = platform_end_subscription.ends_on, note = why where s.association_id = aid and s.kind = 'paid';
  if not found then raise exception 'There is no paid subscription here.'; end if;
  return format('%s: the subscription ends on %s. Nothing else changes by itself. %s', aid, ends_on, public.how_it_stands(aid));
end $$;
-- Everyone at a glance, and what is to be done today.
create or replace function platform_subscriptions() returns table (association text, name text, state text, invoice text, due date, amount text, to_do text) language sql stable security definer set search_path = '' as $$
  select a.id, a.name, case when a.plan = 'closed' then 'closed' when a.plan = 'suspended' then 'suspended' when i.due_on < t.today then 'unpaid: read-only' when i.number is not null then 'payment due' when s.ends_on < t.today then 'ended'
      when s.kind is null then 'free' else s.kind end, i.number, i.due_on, '$' || to_char(i.amount_cents / 100.0, 'FM999990.00'),
    case when a.plan = 'closed' then null when i.due_on = t.today + 7 then 'Send the reminder: due in seven days' when i.due_on = t.today then 'Send the reminder: due today' when i.due_on = t.today - 1 then 'Tell them it is read-only since today'
         when i.due_on < t.today then 'Unpaid for ' || (t.today - i.due_on) || ' days' when s.ends_on < t.today and a.plan <> 'suspended' then 'Ended on ' || s.ends_on || ': decide what happens now' when s.kind in ('pilot', 'trial') and s.until <= t.today + 30 then 'Talk about what comes after ' || s.until end
    from public.associations a cross join lateral (select public.assoc_today(a.id) as today) t left join public.subscriptions s on s.association_id = a.id
    left join lateral (select * from public.invoices x where x.association_id = a.id and x.paid_on is null and x.void_on is null order by x.due_on, x.number limit 1) i on true order by i.due_on nulls last, a.name $$;
do $$ declare f text; begin
  foreach f in array array['platform_trial(text, text, date, text)', 'platform_agree(text, date, date, text, integer, text, date, text)', 'platform_invoice(text, text, date, date, date, integer, date)', 'one_invoice(text, text)', 'how_it_stands(text)', 'platform_paid(text, text, date)',
      'platform_not_paid(text, text, text)', 'platform_void_invoice(text, text, text)', 'platform_end_subscription(text, date, text)', 'platform_subscriptions()'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon, authenticated, service_role'; end loop;
end $$;
