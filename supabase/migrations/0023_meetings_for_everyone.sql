-- Meetings is now part of Square Ump for every association, so its feature flag goes. Run this after the app version
-- without the flag is live: the version before it hides Meetings when the flag is missing.
-- (Any association's own 'meetings' setting goes with it: association_flags.key cascades.) Meetings themselves are not touched.
delete from feature_flags where key = 'meetings';
