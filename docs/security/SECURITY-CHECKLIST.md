# Change checklist

For every feature, fix and refactor. `CLAUDE.md` has the short form: open this file for a level 3 or 4 change, a section at a time.
It points to the detail and does not repeat it: [standards](SECURITY-STANDARDS.md), [reuse](SECURITY-ARCHITECTURE.md),
[who may do what](PERMISSION-MATRIX.md), [browser storage](BROWSER-STORAGE.md), [which test keeps what](SECURITY-REGRESSION.md), [audit](AUDIT-LOGGING.md), [gaps](SECURITY-BACKLOG.md).

## 1. Risk level

Take the highest that applies, by what the change can break, not by its size.

| Level | For example | Before saying it is done | Release needs |
|---|---|---|---|
| 1 Minimal | wording, documentation, static content, cosmetic style | look at what changed; phone and desktop for anything seen | `[text only]` on every commit of wording (never for code or SQL) |
| 2 Low | display, navigation, small usability | level 1, `npm test`, try it on phone, desktop and installed app, visual checks pass | GitHub checks |
| 3 Moderate | new business function, changed workflow, state, import, export, validation | level 2, an automated acceptance test, the refused and failure cases, the workflow beside it, request count if reads change | GitHub checks, then try it on staging |
| 4 High | sign-in, permissions, RLS, migration, association separation, personal details, another service, payments, backup | level 3, every row of standards section 20 that applies, database tests both ways, the security criteria written down first | order of SQL and merge, and how to undo it |

GitHub decides from the files what runs, whatever level was written down, and reuses only a result for exactly the same files ([RELEASE-GOVERNANCE.md](../RELEASE-GOVERNANCE.md), section 3).

## 2. Ready to build

Settle those that apply. Look for the answer in the documents and earlier decisions before asking; decide routine things and say what was chosen.
Ask the owner for what [RELEASE-GOVERNANCE.md](../RELEASE-GOVERNANCE.md), section 2, lists, anything UNDEFINED in the matrix, legal wording, or what cannot be undone.

- What is wanted, and how we will know it works
- Pages and existing behaviour affected; what can be reused
- Who may, who may not, in which association and status; whose data it is
- Personal details, input limits, audit record
- Extra reads, writes or cost; phone and desktop
- Migration, old app versions still open, data already saved
- Which tests

## 3. Done

- [ ] Does what was wanted; what worked before still works
- [ ] The database or Edge Function enforces the rule, not only the page
- [ ] Bad input is refused with plain words; one bad row does not break a page
- [ ] Loading, empty, success, failure and no-signal states
- [ ] Phone, desktop and installed app; keyboard, labels and contrast; nothing jumps
- [ ] Obsolete code, styles and tests of this change removed; no unrelated refactoring
- [ ] Documents that the change made wrong are updated
- [ ] Levels 3 and 4: security criteria of standards section 20
- [ ] Nothing untested is called tested

## 4. Tests

| Change | Needs | Checked by |
|---|---|---|
| New feature or workflow | an acceptance test (`e2e/`, or `tests/` when it is only logic) | judgement |
| Bug or security fix | a test that fails without the fix (RT-1); for security, numbered as SECURITY-REGRESSION.md says | judgement; `tests/regression-doc.test.mjs` for the numbers |
| Permission | allowed **and** refused, in `permissions.sql` | Database security (`coverage.mjs`) |
| Table, function, migration | `rls.sql`, raise `AT_LEAST`; `state.txt` and `npm run db:add`; `access.txt` if rights change | Database security |
| Another service | answers, refusals, time-outs and bad shapes, all faked | `tests/integration-guard.test.mjs` for the shared shape |
| Import | the shared reader | `tests/import-guard.test.mjs` |
| Browser storage | a row in BROWSER-STORAGE.md | `tests/browser-storage.test.mjs` |
| New version of the Terms or policy | its row in `terms_versions` | `tests/legal-version.test.mjs` |
| Sensitive export or action | `note_action`, or why not | judgement |
| New business rule | matrix or architecture document | `tests/architecture-doc.test.mjs` checks names only |

- Never weaken or delete an assertion to get a pass.
- A test must fail on nothing: assert that the rows or fixtures are there before asserting about them.
- No second test of what one already proves. While working, run the files concerned (`node --test tests/x.test.mjs`); all of `npm test` once before pushing.

## 5. Code

One place for each business rule, shared parts first (architecture section 3). The naming and style of the file being edited.
Logic apart from the page where practical (`js/logic.js`). No new library without a reason said to the owner. No abstraction for one use.
Old data and an app not yet refreshed keep working.

## 6. Performance

The rules are in `CLAUDE.md`, Speed. Also think about: a tap twice, two people at once, hundreds of rows on an old phone, a slow network,
and what it costs in Supabase, Cloudflare and other services. When a change can affect speed, count requests (and time) before and after.
No target without a measurement.

## 7. Release

- [ ] Database security and Visual checks passed on dev, then the same commit to staging, then Staging end-to-end
- [ ] Reuse a passed result for the same commit; do not run it again
- [ ] The owner has any SQL in order, whether it runs before or after the merge, and how to undo it
- [ ] Once the app is released, a Terms change that reduces people's rights is told to them 14 days before it takes effect (Terms, section 15)
- [ ] The owner merges to `main`. Nobody else changes production without approval of that exact change

## 8. Report to the owner

Only the lines that apply; level 1 and 2 in a few sentences.

Migrations pending on staging and production · What changed · Risk level · Tests run and results · Where it is deployed · SQL to run · What is left or not checked · What you need to do
