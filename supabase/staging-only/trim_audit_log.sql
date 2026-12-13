-- Staging only, after migration 0020: keep 7 days of the activity log instead of 400 (the tests change thousands
-- of rows on every run, about 11,000 log entries a day). Never run on production.
select cron.schedule('trim-audit-log', '17 16 * * *', $$select public.trim_audit_log(7)$$);
