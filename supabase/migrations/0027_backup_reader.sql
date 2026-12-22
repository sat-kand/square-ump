-- The account the nightly backup reads with (scripts/backup, README "Backups"). It can read everything and change nothing.
-- It has no password here, so it cannot sign in until the owner sets one (never kept in the repo). Safe to run more than once.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'backup_reader') then create role backup_reader; end if;
end $$;
alter role backup_reader with login bypassrls connection limit 5;
grant pg_read_all_data to backup_reader;
alter role backup_reader set default_transaction_read_only = on;
alter role backup_reader set statement_timeout = '10min';
