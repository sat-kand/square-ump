-- Agreeing anew to Terms that changed in substance, ready and not in use (the owner, 2 January 2027). Run it after 0089 and before the app's release; the app that is live works with it.
-- Safe to run more than once. It gives no version a day, so nobody is asked anything: that takes platform_terms with "again" set to true, the owner's approval of that version, and a lawyer's look.
--   Who has to agree anew is asked at the next opening (my_terms: 'updated'), and can't go on before. What they agreed to, and when, is a line of its own in terms_acceptances.
--   New here: under 18, a parent or guardian agrees anew as well. Until now only the first agreement asked for that.
--   It counts for versions after 2026-12-31, so nothing changes for anyone who still has to agree to that one.
drop function if exists accept_terms(text);
create or replace function accept_terms(v text, guardian boolean default false) returns void language plpgsql security definer set search_path = 'public' as $$
declare anew boolean; child boolean := known_minor(jwt_email());
begin
  if coalesce(jwt_email(), '') = '' then raise exception 'sign in first'; end if;
  select t.must_agree into anew from terms_versions t where t.version = v and t.effective_on <= legal_today();
  if not found then raise exception 'not a version'; end if;
  if not exists (select 1 from terms_acceptances where email = jwt_email()) then
    if not exists (select 1 from people where email = jwt_email() and coalesce(first_name, '') <> '' and coalesce(last_name, '') <> ''
                     and coalesce(phone, '') <> '' and dob is not null) then
      raise exception 'Give your name, date of birth and mobile first';
    end if;
    anew := true;
  end if;
  if child and anew and (v > '2026-12-31' or not exists (select 1 from terms_acceptances where email = jwt_email())) and not coalesce(accept_terms.guardian, false) then raise exception 'A parent or guardian needs to agree'; end if;
  insert into terms_acceptances (email, version, guardian) values (jwt_email(), v, child and coalesce(accept_terms.guardian, false)) on conflict do nothing;
end $$;
revoke execute on function accept_terms(text, boolean) from public, anon, service_role;
grant execute on function accept_terms(text, boolean) to authenticated;

-- Reads only, for the owner: how many of the people who use the app have agreed to each version, and how many still have to.
create or replace function platform_terms_agreed() returns table (version text, applies_from date, everyone_agrees_anew boolean, agreed bigint, still_to_agree bigint) language sql stable security definer set search_path = '' as $$
  select t.version, t.effective_on, t.must_agree, (select count(*) from public.terms_acceptances a where a.version = t.version), case when t.must_agree and t.effective_on <= public.legal_today()
      then (select count(distinct a.email) from public.terms_acceptances a where not exists (select 1 from public.terms_acceptances b where b.email = a.email and b.version >= t.version)) end
    from public.terms_versions t order by t.version $$;
revoke execute on function platform_terms_agreed() from public, anon, authenticated, service_role;
