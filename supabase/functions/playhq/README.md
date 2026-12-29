# playhq Edge Function

The only code that calls PlayHQ. The app asks it for seasons, competitions (with grades) and games; it answers in
the shape the app already reads. It uses the association's own PlayHQ organisation ID and API key, so the browser cannot
ask for another association's fixtures.

- `index.ts` only connects things: Supabase, the keys, the request. `phq.js` holds every rule, where tests can reach it
  (`tests/playhq.test.mjs`, `tests/playhq-limits.test.mjs`).
- **Who may** is the database's answer: `ask_playhq` (migration 0060), asked with the caller's own sign-in before the service key
  is used. Permission, read-only, the `playhq` feature, one update at a time, and how often.
- **How long and how much**: `TIME` and `SHAPE` at the top of `phq.js`. **How often**: the table `playhq_limits`. Both are explained
  in `docs/security/SECURITY-ARCHITECTURE.md`, 2.16.

Each association connects its own PlayHQ account in **Settings › Fixtures** (Full Admins only). The key is sent once
over HTTPS, tried with PlayHQ, and only saved if PlayHQ accepts it. It is kept in Supabase Vault (migration 0021),
encrypted at rest; only this function (service role) can read it. The app only ever shows its last 4 characters. There is no
shared key.

Actions: `linkStatus`, `linkSave` (`orgId`, `key`), `linkRemove`, and the fixture reads `seasons`, `competitions`,
`matches`, `matchesMany`.

Secret (Dashboard -> Edge Functions -> Secrets), optional: `PLAYHQ_TENANT`, `ca` (the default). `SUPABASE_URL`,
`SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase.

Deploy, after migration 0060: `supabase functions deploy playhq --project-ref <ref>` (or paste `index.ts` and `phq.js` into the
dashboard's function editor). To go back, deploy the two files of the release before; 0060 can stay.
