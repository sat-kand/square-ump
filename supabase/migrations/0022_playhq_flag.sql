-- PlayHQ is behind a 'playhq' feature flag, off for every association until PlayHQ lets associations have an API key.
-- Off: nothing in the app connects to or syncs from PlayHQ for that association and Settings › Fixtures is hidden; it adds
-- its fixtures by upload or by hand. The platform owner turns it on for one association with
--   select platform_set_flag('pdca', 'playhq', true);      (false to switch it off again)
-- or for every association at once with
--   update feature_flags set enabled_by_default = true where key = 'playhq';
-- Nothing else changes: keys already stored, and games already here, stay as they are.

insert into feature_flags (key, description, enabled_by_default)
values ('playhq', 'PlayHQ: connect an association''s own API key and sync fixtures', false)
on conflict (key) do nothing;
