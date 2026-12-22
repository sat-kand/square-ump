-- STAGING ONLY. Never run on production. Made-up past members lists for PDCA (2025/26 and 2024/25), five made-up people who
-- have since left, and 24 of today's members set as not renewed yet, so the Members page has something to show.
-- Run after 0028_membership_years.sql. Safe to run again: it only touches made-up members and the past years.
do $$ begin
  if not exists (select 1 from people where email like '%@members.example.com') then raise exception 'This is not staging'; end if;
end $$;
insert into people (email, first_name, last_name, name)
select lower(f || '.' || l) || '.left@members.example.com', f, l, f || ' ' || l
from (values ('Oliver', 'Tran'), ('Rosa', 'Keane'), ('Felix', 'Moreau'), ('Priya', 'Dalton'), ('Hugo', 'Lindqvist')) v (f, l) on conflict (email) do nothing;

delete from membership_years where association_id = 'pdca' and year in (2024, 2025);
insert into membership_years (association_id, year, email, pid, first_name, last_name, membership, type_name)
select 'pdca', y, m.email, m.pid, coalesce(p.first_name, p.name), p.last_name, coalesce(t.membership, ''), coalesce(t.type_name, 'Member')
from memberships m join people p on p.email = m.email left join membership_years t on t.association_id = 'pdca' and t.year = 2026 and t.email = m.email
cross join (values (2025, 92), (2024, 80)) v (y, share)
where m.association_id = 'pdca' and m.renewed_year is not null and ('x' || substr(md5(m.email), 1, 4))::bit(16)::int % 100 < share;
insert into membership_years (association_id, year, email, pid, first_name, last_name, membership, type_name)
select 'pdca', y, p.email, 'left-' || p.first_name, p.first_name, p.last_name, '', 'Member'
from people p cross join (values (2025), (2024)) v (y)
where p.email like '%.left@members.example.com' and not (y = 2025 and p.first_name in ('Oliver', 'Rosa'));

with w as (select email from memberships where association_id = 'pdca' and email like '%@members.example.com' and approved and not coalesce(suspended, false)
             and email in (select email from membership_years where association_id = 'pdca' and year = 2025) order by md5(email) limit 24)
update memberships m set renewed_year = 2025 from w where m.association_id = 'pdca' and m.email = w.email;
delete from membership_years y using memberships m where y.association_id = 'pdca' and y.year = 2026 and m.association_id = 'pdca' and m.email = y.email and m.renewed_year = 2025;

-- Whoever is on neither past list joined this year.
update memberships m set joined_year = 2026 where m.association_id = 'pdca' and m.email like '%@members.example.com' and m.renewed_year = 2026
  and not exists (select 1 from membership_years y where y.association_id = 'pdca' and y.year < 2026 and y.email = m.email);

select year, count(*) as members from membership_years where association_id = 'pdca' group by year
union all select 0, count(*) from memberships where association_id = 'pdca' and renewed_year = 2025                 -- 0: Renewal Pending
union all select 1, count(*) from memberships where association_id = 'pdca' and joined_year = 2026 order by 1;       -- 1: New
