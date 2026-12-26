-- The Privacy policy of 26 December 2026 (names stay on past games and match reports). The database records a sign-in tick
-- only for a published version (0046), so run this before the app that comes with it. Safe to run more than once.
insert into terms_versions (version) values ('2026-12-26') on conflict do nothing;
