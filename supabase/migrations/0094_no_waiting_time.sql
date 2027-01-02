-- New Terms apply at once, and everybody agrees to them at their next opening; and there is no fixed notice before a price (the owner, 2 January 2027; AUT-4, SUB-2).
-- Run it after 0093 and before the app's release; the app that is live works with it. Safe to run more than once. It puts no version in force and charges nobody.
-- 0089 announced a version 14 days ahead, and 0086 asked for 30 days between telling a price and its first day. Neither is promised in the new Terms. What stays: no one is charged
-- who has not agreed to the price in writing, nor for the time before that.
create or replace function legal_version() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('now', (select max(version) from public.terms_versions where effective_on <= public.legal_today())) $$;
revoke execute on function legal_version() from public;
grant execute on function legal_version() to anon, authenticated;

-- The owner's word, in the SQL editor:  select platform_terms('2027-01-02');
-- From that moment it applies, and who has not agreed to it is asked before anything else. again false: only where nothing changes for anyone, such as a spelling mistake.
drop function if exists platform_terms(text, date, boolean, text);
create or replace function platform_terms(v text, again boolean default true) returns text language plpgsql security definer set search_path = '' as $$
declare t public.terms_versions; today date := public.legal_today();
begin
  select * into t from public.terms_versions x where x.version = v for update;
  if t.version is null then raise exception 'There is no version %.', v; end if;
  if t.effective_on <= today then raise exception 'Version % is in force already. Changing it takes a new version.', v; end if;
  if v < (select max(x.version) from public.terms_versions x where x.effective_on <= today) then raise exception 'A newer version is in force.'; end if;
  update public.terms_versions x set effective_on = today, must_agree = coalesce(again, true) where x.version = v;
  return format('Version %s applies from now.%s', v, case when coalesce(again, true) then ' Everyone agrees to it at their next opening.' else ' Nobody is asked.' end);
end $$;
revoke execute on function platform_terms(text, boolean) from public, anon, authenticated, service_role;

alter table subscriptions drop constraint if exists thirty_days_notice;
alter table subscriptions drop constraint if exists paid_is_agreed;
alter table subscriptions drop column if exists notice_on;                 -- no agreement has been written down anywhere yet
alter table subscriptions add constraint paid_is_agreed check (kind <> 'paid' or (agreed_on is not null and agreed_by is not null and price_cents is not null and every is not null and starts_on is not null));
drop function if exists platform_agree(text, date, date, text, integer, text, date, text);
create or replace function platform_agree(aid text, agreed_on date, agreed_by text, price_cents integer, every text, starts_on date, note text default null) returns text language plpgsql security definer set search_path = '' as $$
begin
  insert into public.subscriptions as s (association_id, kind, agreed_on, agreed_by, price_cents, every, starts_on, note) values (aid, 'paid', agreed_on, agreed_by, price_cents, every, starts_on, note)
    on conflict (association_id) do update set kind = 'paid', until = null, agreed_on = excluded.agreed_on, agreed_by = excluded.agreed_by, price_cents = excluded.price_cents, every = excluded.every,
      starts_on = excluded.starts_on, ends_on = null, note = excluded.note;
  return format('%s: $%s a %s from %s. No invoice has been written.', aid, to_char(price_cents / 100.0, 'FM999990.00'), every, starts_on);
end $$;
revoke execute on function platform_agree(text, date, text, integer, text, date, text) from public, anon, authenticated, service_role;
