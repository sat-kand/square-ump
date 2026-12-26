-- The second half of ASC-3 and REP-5. Run AFTER the app that goes with 0054 is live: the app before it reads the association
-- itself and removes a report directly. Safe to run more than once.

-- ASC-3: the row is for members and admins; everyone else has own_associations() and association_cards().
drop policy if exists assoc_read on associations;
create policy assoc_read on associations for select to authenticated using (id = any ((select reader_assocs())::text[]) or is_platform_admin());

-- REP-5: a report is removed through remove_report(), which asks why.
drop policy if exists mr_del on match_reports;
revoke delete on match_reports from authenticated;
