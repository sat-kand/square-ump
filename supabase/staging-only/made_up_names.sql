-- STAGING ONLY. Never run on production: it replaces real people for good (there is no undo: staging's backups are tried and thrown away).
-- Gives every member of one association (pdca), and people left over in no association, a made-up name, email, mobile, birth date, address and accreditation number,
-- everywhere they are stored. Emails people sign in to staging with are kept, so nobody is locked out; the automated test
-- accounts (@thirdumpire.test) are left alone. Run it again after real members have been brought into staging:
-- those already made up are skipped.
-- The activity log is not touched: staging deletes it after 7 days (trim_audit_log.sql).
set local session_replication_role = replica;              -- no activity log entries and no guards while this runs

create temp table mp on commit drop as
with p as (select p.*, row_number() over (order by md5(p.email)) - 1 + (select count(*) from people where email like '%@members.example.com')
             + (select case when exists (select 1 from people where email like '%@members.example.com') then count(*) else 0 end from auth.users) as i from people p
           where p.email !~ '@thirdumpire\.test$' and p.email not like '%@members.example.com'
             and (exists (select 1 from memberships m where m.email = p.email and m.association_id = 'pdca') or not exists (select 1 from memberships m where m.email = p.email))),
q as (select p.*, (array['Aaron','Bella','Callum','Daisy','Ethan','Freya','George','Holly','Isaac','Jade','Kieran','Lucy','Mason','Nina','Oscar','Poppy','Quinn','Ruby','Samuel','Tessa','Umar','Violet','William','Zara'])[1 + i % 24] as nf,
                  (array['Ashford','Barlow','Carter','Dawson','Ellison','Fletcher','Grantham','Hartley','Ingram','Jennings','Kendall','Lawson'])[1 + (i / 24 + i) % 12] as nl from p)
select i, email as old_email, name as old_name, nf, nl, nf || ' ' || nl as new_name,
       case when exists (select 1 from auth.users u where lower(u.email) = q.email) then email else lower(nf || '.' || nl) || '@members.example.com' end as new_email
from q;

create function pg_temp.esc(t text) returns text language sql immutable as $f$ select regexp_replace(t, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') $f$;

-- Old to new inside any text. Through a mark first, so that a new name is never taken for someone's old one.
create function pg_temp.swap(t text) returns text language plpgsql as $f$
declare r record;
begin
  for r in select i, old_email from mp where new_email <> old_email order by length(old_email) desc loop
    t := regexp_replace(t, pg_temp.esc(r.old_email), '~e' || r.i || '~', 'gi'); end loop;
  for r in select i, old_name from mp where old_name like '% %' and length(old_name) > 4 order by length(old_name) desc loop
    t := regexp_replace(t, pg_temp.esc(r.old_name), '~n' || r.i || '~', 'gi'); end loop;
  for r in select * from mp loop
    t := replace(replace(t, '~e' || r.i || '~', r.new_email), '~n' || r.i || '~', r.new_name); end loop;
  return t;
end $f$;

-- Names kept beside an umpire's id ({"p": id, "n": name}) may be older spellings: set by the id.
create function pg_temp.by_id(j jsonb, ids jsonb) returns jsonb language plpgsql as $f$
begin
  if jsonb_typeof(j) = 'object' then
    if j ? 'n' and ids ? (j ->> 'p') then return j || jsonb_build_object('n', ids ->> (j ->> 'p')); end if;
    return (select coalesce(jsonb_object_agg(key, pg_temp.by_id(value, ids)), '{}') from jsonb_each(j));
  elsif jsonb_typeof(j) = 'array' then
    return (select coalesce(jsonb_agg(pg_temp.by_id(value, ids) order by o), '[]') from jsonb_array_elements(j) with ordinality e(value, o));
  end if;
  return j;
end $f$;

do $$
declare c record; pat text; ids jsonb;
begin
  select string_agg(x, '|') into pat from (select pg_temp.esc(old_email) x from mp where new_email <> old_email
    union all select pg_temp.esc(old_name) from mp where old_name like '% %' and length(old_name) > 4) z;
  for c in select table_name t, column_name n, data_type d from information_schema.columns join pg_tables on schemaname = 'public' and tablename = table_name
           where table_schema = 'public' and data_type in ('text', 'jsonb') and table_name not in ('audit_log', 'people', 'feature_flags', 'association_flags') loop
    execute format('update public.%1$I set %2$I = pg_temp.swap(%2$I::text)::%3$s where %2$I::text ~* $1', c.t, c.n, c.d) using pat;
  end loop;

  update people p set email = new_email, first_name = nf, last_name = nl, name = new_name,
    phone = case when phone is not null then '0400 000 ' || lpad(i::text, 3, '0') end,
    dob = case when dob is not null then date '1965-03-01' + (i * 131)::int end,
    address = case when address is not null then (i + 1) || ' Example Street, Parramatta NSW 2150' end,
    accreditation = case when accreditation is not null then 'TEST-' || lpad(i::text, 3, '0') end
  from mp where p.email = old_email;

  update appointments a set name = new_name from memberships m join mp on mp.new_email = m.email where m.association_id = a.association_id and m.pid = a.pid;
  update memberships m set answers = answers || jsonb_build_object('qaccount_name', new_name) from mp where m.email = new_email and answers ? 'qaccount_name';
  update availability v set data = data || jsonb_build_object('name', new_name) from mp where v.email = new_email and data ? 'name';
  update match_reports r set data = data || jsonb_build_object('name', new_name) from mp where r.email = new_email and data ? 'name';
  update withdrawals w set data = data || jsonb_build_object('name', new_name) from mp where w.email = new_email and data ? 'name';
  update feedback f set name = new_name from mp where f.email = new_email;
  update games g set extra = jsonb_set(extra, '{allocBy,name}', to_jsonb(new_name)) from mp where extra #>> '{allocBy,email}' = new_email;
  update mail_queue set message = jsonb_set(message, '{text}', '"Made-up text (staging)"') where association_id = 'pdca' and message ? 'text';
  select jsonb_object_agg(m.pid, new_name) into ids from memberships m join mp on mp.new_email = m.email;
  update rounds set data = pg_temp.by_id(data, ids) where data ? 'publishedAlloc';
end $$;

-- What is left (each should be 0), and that nobody was lost.
select concat_ws(' ', 'changed', (select count(*) from mp), 'people', (select count(*) from people), 'orphans', (select count(*) from memberships m where not exists (select 1 from people p where p.email = m.email)),
  'kept-logins', (select count(*) from mp where new_email = old_email), 'logins-without-person', (select count(*) from auth.users u where not exists (select 1 from people p where p.email = lower(u.email))),
  'old-names-left', (select count(*) from people p join mp on lower(p.name) = lower(mp.old_name) and p.email = mp.new_email), 'dup-names', (select count(*) - count(distinct new_name) from mp)) as result;
