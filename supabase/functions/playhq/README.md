# playhq Edge Function

The only code that calls PlayHQ. The app asks it for seasons, competitions (with grades) and games; it answers in
the shape the app already reads. It checks the caller is an admin of the association, and uses that association's
own PlayHQ organisation ID and API key, so the browser cannot ask for another association's fixtures.

Each association connects its own PlayHQ account in **Settings › Fixtures** (Full Admins only). The key is sent once
over HTTPS, tried with PlayHQ, and only saved if PlayHQ accepts it. It is kept in Supabase Vault (migration 0021),
encrypted at rest; only this function (service role) can read it. The app only ever shows its last 4 characters.

Actions: `linkStatus`, `linkSave` (`orgId`, `key`), `linkRemove`, and the fixture reads `seasons`, `competitions`,
`matches`, `matchesMany`.

Secrets (Dashboard -> Edge Functions -> Secrets; locally `supabase/functions/.env`, git-ignored), all optional:
- `PLAYHQ_API_KEY`: a shared key, used only for an association that has not connected its own and whose
  organisation ID the platform owner set (`associations.playhq_org_id`). Remove it once every association has its own.
- `PLAYHQ_TENANT`: `ca` (the default).

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase.

Deploy: `supabase functions deploy playhq --project-ref <ref>` (or paste `index.ts` and `phq.js` into the dashboard's
function editor). Logic is tested by `tests/playhq.test.mjs`.
