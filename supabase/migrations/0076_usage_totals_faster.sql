-- The same totals, worked out faster: with 100 associations the weeks, months and seasons took 20 seconds of the night, and five times as many
-- could have run into the database's limit of two minutes, which undoes the whole night. Run it after 0075. Safe to run more than once.
-- Nothing recorded changes, and every figure stays the same (supabase/tests/usage-figures.mjs).
create or replace function usage_people_between(f date, t date, aid text, e text) returns jsonb language sql stable security definer set search_path = ''
as $$
  with p as (select x.who, sum(bit_count((x.active & b.b)::bit(32))) as days, bool_or(x.admin & b.b <> 0) as a, bool_or(x.umpire & b.b <> 0) as u, bool_or(x.phone & b.b <> 0) as ph, bool_or(x.tablet & b.b <> 0) as tb, bool_or(x.desktop & b.b <> 0) as dt,
      sum(bit_count((x.phone & b.b)::bit(32))) as phd, sum(bit_count((x.tablet & b.b)::bit(32))) as tbd, sum(bit_count((x.desktop & b.b)::bit(32))) as dtd,
      bool_or(x.installed & b.b <> 0) as ins, bool_or(x.in_browser & b.b <> 0) as br, bit_or(x.screens) as screens, bit_or(x.kit) as kit
    from public.usage_people x cross join lateral (select public.usage_bits(x.month, f, t) as b) b
   where x.association_id = aid and x.env = e and x.month between date_trunc('month', f)::date and t and x.active & b.b <> 0 group by x.who),
  v as (select 'people' as m, '' as d, count(*) as n from p
    union all select 'people_by_role', case when a and u then 'both' when a then 'admin' when u then 'umpire' else 'no role' end, count(*) from p group by 2
    -- Reach: everyone who used that kind of device at all, so together they can be more than everyone. Main: the one used on most days (phone, then
    -- desktop, when equal), so together they are everyone.
    union all select 'people_by_main_form', case when phd + tbd + dtd = 0 then 'not known' when phd >= dtd and phd >= tbd then 'phone' when dtd >= tbd then 'desktop' else 'tablet' end, count(*) from p group by 2
    union all select 'people_by_form', w.d, count(*) from p cross join lateral (values ('phone', ph), ('tablet', tb), ('desktop', dt)) w(d, is_so) where w.is_so group by 2
    union all select 'people_by_mode', w.d, count(*) from p cross join lateral (values ('installed', ins), ('browser', br)) w(d, is_so) where w.is_so group by 2
    union all select 'people_by_kinds_of_device', least(ph::int + tb::int + dt::int, 2)::text, count(*) from p where ph or tb or dt group by 2
    union all select 'people_by_days', case when days = 1 then '1' when days <= 3 then '2-3' when days <= 7 then '4-7' else '8+' end, count(*) from p group by 2
    union all select 'people_by_account', case when (c.created_at at time zone 'Australia/Sydney')::date >= f then 'new' else 'returning' end, count(*) from p join auth.users c on c.id = p.who group by 2
    -- Both sides grouped by person instead of joined: the database can't know how many people there are here, and a join then compares everyone with everyone.
    union all select 'people_by_associations', least(q.n, 3)::text, count(*) from (select z.who, sum(z.n) as n from (
        select p.who, 0 as n, true as here from p where aid = '' union all
        select x.who, count(distinct x.association_id), false from public.usage_people x where aid = '' and x.association_id <> '' and x.env = e
          and x.month between date_trunc('month', f)::date and t and x.active & public.usage_bits(x.month, f, t) <> 0 group by x.who) z group by z.who having bool_or(z.here) and sum(z.n) > 0) q group by 2
    -- Which screens and what kit are known for whole months only.
    union all select 'people_by_screen', w.d, count(*) from p cross join lateral (select z.d, z.i from unnest(public.usage_words('screens')) with ordinality z(d, i)) w where f = date_trunc('month', f)::date and t >= (date_trunc('month', t) + interval '1 month')::date - 1 and p.screens & (1::bigint << (w.i::int - 1)) <> 0 group by 2
    union all select case when w.i <= 8 then 'people_by_os' else 'people_by_browser' end, case when w.i = 14 then 'Other' else w.d end, count(*) from p cross join lateral (select z.d, z.i from unnest(public.usage_words('kit')) with ordinality z(d, i)) w
        where f = date_trunc('month', f)::date and t >= (date_trunc('month', t) + interval '1 month')::date - 1 and p.kit & (1 << (w.i::int - 1)) <> 0 group by 1, 2)
  select coalesce(jsonb_object_agg(m, dims), '{}') from (select m, jsonb_object_agg(d, n) as dims from v where m <> 'people' or n > 0 group by m) q $$;
