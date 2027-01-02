-- The checks the database tests are written with. Each prints PASS and the role it ran as, or stops the run.

-- Switch to a signed-in person ('' = nobody). `set role authenticated` or `set role anon` is what the app's requests run as.
create function as_user(e text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('email', e)::text, false); end $$;
create function expect(label text, ok boolean) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FAIL: %', label; end if; raise notice 'PASS (%): %', current_user, label; end $$;
-- Must be refused by a rule: no permission (42501), one of the app's own messages (P0001) or a constraint (class 23).
-- Any other error means the statement itself is wrong and proves nothing, so it fails.
create function denied(label text, sql text) returns void language plpgsql as $$
declare why text;
begin
  begin execute sql; exception when others then why := sqlerrm;
    if sqlstate not in ('42501', 'P0001') and sqlstate not like '23%' then
      raise exception 'FAIL (stopped by a mistake in the test, not by a rule): %: % %', label, sqlstate, why; end if;
  end;
  if why is null then raise exception 'FAIL (was allowed): %', label; end if;
  raise notice 'PASS (%): % (%)', current_user, label, why;
end $$;
-- How many rows someone sees. A table closed to them shows none.
create function rows_visible(sql text) returns int language plpgsql as $$
declare n int; begin execute 'select count(*) from (' || sql || ') q' into n; return n;
exception when insufficient_privilege then return 0; end $$;
-- How many rows a change reached. Row-level security does not refuse an update or delete, it finds nothing to change.
create function rows_changed(sql text) returns int language plpgsql as $$
declare n int; begin execute sql; get diagnostics n = row_count; return n;
exception when insufficient_privilege then return 0; end $$;
-- An association is never deleted (0087). The tests put theirs away all the same, on a throwaway database.
create function drop_associations(variadic ids text[]) returns void language plpgsql as $$
begin
  alter table associations disable trigger keep_association; delete from associations where id = any (ids); alter table associations enable trigger keep_association;
end $$;
