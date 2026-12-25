-- F55 and F63, second half. RUN ONLY AFTER the app that uses association_cards (0041) is live: the older app lists
-- associations to join by reading the table. Safe to run more than once.

-- An association's full row is for its own people (any membership or admin) and the platform owner.
drop policy if exists assoc_read on associations;
create policy assoc_read on associations for select to authenticated using (in_assoc(id) or is_platform_admin());

-- F63: the words umpires typed in an imported sheet are no longer kept (the app now keeps a fingerprint of each).
-- The settings guard has no signed-in admin to check in the SQL editor, so it stands aside for this one change.
begin;
alter table associations disable trigger trg_guard_assoc_perms;
update associations set config = jsonb_set(config, '{availImport,answers}',
  coalesce((select jsonb_object_agg(k, v) from jsonb_each(config #> '{availImport,answers}') t(k, v) where k ~ '^#[0-9a-z]+$'), '{}'::jsonb))
 where jsonb_typeof(config #> '{availImport,answers}') = 'object';
alter table associations enable trigger trg_guard_assoc_perms;
commit;
