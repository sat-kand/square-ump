-- Security findings F19, F22 and F25: every association shares one database, so what one person can write to it is
-- limited. The limits are on single entries and on one person's writes in a day, never on an association's total, and
-- sit far above real use (the largest entries seen are under 3 KB). Safe to run more than once.

-- One entry's size: limit_size(column, bytes), or limit_size('', bytes) for the whole row. Only a new or changed value
-- is checked, so a row already stored can still be saved.
create or replace function limit_size() returns trigger language plpgsql set search_path = public as $$
declare v jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
begin
  if tg_argv[0] <> '' then v := v -> tg_argv[0]; o := o -> tg_argv[0]; end if;
  if v is distinct from o and octet_length(v::text) > tg_argv[1]::int then
    raise exception 'That is too much to save.' using errcode = 'check_violation';
  end if;
  return new;
end $$;

do $$ declare r record; begin
  for r in select * from (values ('memberships','answers',50000), ('availability','data',100000), ('withdrawals','data',20000),
                                 ('mail_queue','message',20000), ('match_reports','data',100000), ('people','',20000)) t(tbl, col, bytes) loop
    execute format('drop trigger if exists limit_size on %I', r.tbl);
    execute format('create trigger limit_size before insert or update on %I for each row execute function limit_size(%L, %L)', r.tbl, r.col, r.bytes);
  end loop;
end $$;

-- A change to these is copied into the change history, so a person who is not an admin there can make 100 a day in each.
create or replace function limit_own_changes() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jwt_email() <> '' and not is_officer(new.association_id) and (
    select count(*) from audit_log where association_id = new.association_id and at > now() - interval '24 hours'
       and actor = jwt_email() and table_name = tg_table_name) >= 100 then
    raise exception 'Too many changes today. Try again tomorrow.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['memberships','withdrawals','match_reports'] loop
    execute format('drop trigger if exists limit_own_changes on %I', t);
    execute format('create trigger limit_own_changes before insert or update on %I for each row execute function limit_own_changes()', t);
  end loop;
end $$;

-- Emails waiting to be sent: 50 a day from one person.
alter table mail_queue add column if not exists sender text;
create index if not exists mail_queue_sender on mail_queue (sender, created_at);
create or replace function limit_mail() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jwt_email() = '' then return new; end if;
  new.sender := jwt_email();
  new.created_at := now();
  if (select count(*) from mail_queue where sender = new.sender and created_at > now() - interval '24 hours') >= 50 then
    raise exception 'Too many emails today.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists limit_mail on mail_queue;
create trigger limit_mail before insert on mail_queue for each row execute function limit_mail();

-- Availability is for a season the association has, so a member has one row a season and cannot make up more.
create or replace function real_season() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jwt_email() <> '' and not edits_availability(new.association_id)
     and not exists (select 1 from seasons where association_id = new.association_id and id = new.season_id) then
    raise exception 'That season is not open for availability.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists real_season on availability;
create trigger real_season before insert on availability for each row execute function real_season();
