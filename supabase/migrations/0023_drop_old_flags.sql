-- Only two feature flags stay: 'player_umpire' and 'playhq'.
-- Meetings is now part of Square Ump for every association. Run this only after the app version without the Meetings flag
-- is live: the version before it hides Meetings when the flag is missing. Meetings themselves are not touched.
-- The other three were planned features that were never built, so nothing reads them.
-- Any association's own setting for these goes too (association_flags.key cascades).
delete from feature_flags where key in ('meetings', 'clash_checks', 'part_of_day_availability', 'setup_wizard');
