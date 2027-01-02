# Building Square Ump

## Production is the owner's (mandatory)

Without the owner's explicit approval of that exact change, never: push or merge to `main`; deploy the app or an Edge Function to production; run SQL there, or change, delete, restore, roll back or read its data; change its variables, sign-in, permissions, Cloudflare settings or secrets; change branch or release rules, or get round a required check.
Being signed in is not approval. Nor is approval for staging, or for an earlier release. A changed release needs approval again. Not clear: leave production alone. **Blocked by a permission, a login or a safeguard? Do not get round it** by another route, account or trick: say so, and go on with what does not need it. Full rules: `docs/RELEASE-GOVERNANCE.md`.

**Releases** (`docs/RELEASE-RUNBOOK.md`): write `docs/releases/next.md` as you build, `npm run release:candidate` when staging is ready, and give the owner its summary. **Release evidence** stays red until everything is there; then the owner presses *Re-run jobs* on it. Never a new commit for that. Never call something approved that `release:approved` does not. On the pull request look that **Release guard** and **Release evidence** ran and are green: missing or never started is NO-GO. Ask the owner in words for **Trusted tests** when tests, workflows, permissions or migrations changed. Never use `--approved` with words the owner did not write for that one thing.

**Migrations** (`docs/DATABASE-MIGRATIONS.md`): never assume one ran, look with `npm run db:status`. Never change a file that has run: write a new one. Never run an old one again, reset a hosted database, or write its record by hand. A new one goes with `state.txt` and `npm run db:add`, and onto staging with `npm run db:apply`. In doubt, stop. Every report names what is pending on staging and on production.

## Every change (mandatory)

1. **Level** by risk: 1 wording, docs, cosmetic · 2 display, navigation · 3 new or changed function, import, export, validation · 4 sign-in, permissions, RLS, migration, personal details, another service, money, backup. Levels 3 and 4: read `docs/security/SECURITY-CHECKLIST.md` first.
2. **Ask first** (summary and acceptance criteria) for a new, unclear or changed rule on permissions, sign-in, membership, association access, billing, personal details, deletion, published records, money, legal wording or an established workflow. Earlier decisions stand and are not asked again; decide the routine. Never bend a requirement to fit the code or a test.
3. **Test** in proportion: an acceptance test for a feature, a regression test for a fix, allowed and refused for a permission. Never weaken a test. Never call the untested verified.
4. **Spend little:** read only the sections needed; while working run only the tests concerned, independent ones together; `npm test` once before pushing. Run generators (`coverage.mjs --write`) before the commit, not in a second one. GitHub reuses passed results by itself: do not run them again. Look at GitHub once when a run should be done, not in a loop. No repeated investigations, extra agents or security scans. Short reports.
5. **Report** what applies: changed, level, tests, where deployed, SQL, what is left, what the owner must do.

## Speed, fresh data, low cost

The goal for every page, old or new: it opens as fast as it can, shows the latest data, and costs no more to run.

1. **Read only what the page shows.** Never read a whole association's games, appointments or reports to show one person, one round or a list of names.
   - One person's games: `gamesOfMember` (js/logic.js)
   - Some days' games (reports, a week at a time): `store.gamesInDays(from, to)`
   - Some rounds' games: `store.gamesByRound(roundIds)`, always with ids
   - Fixtures still to come: `store.listFixtureLists(today)`
   - Names of groups and grades: already on `store.org`, nothing to read
2. **Ask for things together.** Reads that do not need each other's answer go in one `Promise.all`. Wait for one before another only when the second needs something from the first. Several associations are read at the same time, never in a loop with `await`.
3. **Fresh data.** Never save a copy a page read earlier: `changeGames`, `changeSeason` (js/safe-save.js) or a function given to `saveOrg`. A list other people add to takes `keepFresh` (js/fresh.js): checked when the page is opened or come back to and it was read 20 seconds ago or more. Reads named in `CACHED` (js/store-supabase.js) are kept in memory until anything is saved, a pull to refresh, or the app opening again. A new read that several pages share goes in that list. One that other people change while the page is open (who has checked in to a meeting) does not.
4. **Warm up shared reads only.** `WARM` in js/app.js starts a page's reads when its link is pointed at or touched. It may read what every page of that kind shares, not each row of a list.
5. **No extra cost.** No polling and no reading again "just in case". Speed comes from reading less, not from reading more often.
6. **Measure.** Before saying a page is fast, time it on staging with real data and count its database requests, before and after, and check that it shows the same content.

`tests/read-less.test.mjs` fails when a page breaks rule 1.

## Security (mandatory)

Security is designed in before coding, not checked afterwards. Assume a signed-in person skips the app and calls the database directly: they must be able to do no more than the app lets them.

1. **The database enforces every rule** (grants, row-level security, triggers, functions). Hiding a button or checking in js/ is only for convenience. An Edge Function checks the caller itself.
2. **Deny by default.** Name the exact permission (`officer_can(aid, 'members')`), not just "an admin". Unknown, null or failed means refused.
3. **Associations never mix.** An id sent by the app proves nothing. Check the old row and the new row, and match `association_id` in every join.
4. **Never trust the browser** for who, when, whose or what state: the database sets those.
5. **Close every route:** insert, update, delete, moving to another parent, and the dates or settings a lock depends on. A suspended association is read-only everywhere.
6. **Limit and check every input:** shape, size and how many. One bad entry never breaks a page or a job for others. A spreadsheet always comes in through `readSheet`, `tooLong` and `oneImport` (js/import-sheet.js), and a table admins write takes `limit_row` and `limit_adds`. Another service is only ever asked as SECURITY-ARCHITECTURE.md 2.16 says.
7. **Least data.** Private values sit in a table of their own, not on a row others read. Nothing private stays on the device after sign-out.
8. **Test who may and who may not**, for every rule: `supabase/tests/permissions.sql` (conditions and limits in `rls.sql`), then `node supabase/tests/coverage.mjs --write`. Run `supabase/tests/run-rls.sh` before pushing a migration. GitHub runs it on every push (Database security): push to dev, wait for it to pass, then push the same commit to staging. Never loosen a test to make it pass.
9. **A security fix** has a test that fails without it, carrying its rule's number or an `[SR-n]` (docs/security/SECURITY-REGRESSION.md, section 5). Findings never go in this repository: they stay in the owner's private record.
10. **Write it down.** A new sensitive action (a change admins make, a download, an import, reading someone's data) is recorded with `write_audit` or `note_action`, or `docs/security/AUDIT-LOGGING.md` says why not. Never names, addresses or file contents in a record.
11. **No secrets, real people's data or unfixed weaknesses** in this public repo, its commits or its logs. Tell the owner directly.

**Reuse before you build.** `docs/security/SECURITY-ARCHITECTURE.md` lists the shared part for each job.
- Find the job in its section 3 table and read that one section (`grep -n '^### '`), before writing security-sensitive code.
- Use the part named there: `officer_can`, `officers_with`, `assoc_open`, `assoc_today`, `member_card`, `limit_size`, `write_audit`, `note_action`; in the app `can`, `h`, `busy`, `csvOf` and the store. `js/perms.js` only hides and explains: it never replaces the database's check.
- One business rule lives in one place. Needed elsewhere: call it, do not copy it.
- A new shared part, or a reason to stay separate, is added to that document in the same change.
- Refactoring keeps every existing security test passing, unchanged. Never weaken a control to make code simpler.
- Identity, permissions or association unknown: refuse. In the app an unknown permission is `[]`; null means Full Admin.

**Who may do what** is agreed in `docs/security/PERMISSION-MATRIX.md`; read its rows for the area you change (`grep -n 'MEM-'`).
- A new role, permission, status or feature adds its rows first, in the same change as its database rule and its tests (allowed *and* refused).
- Changing an agreed rule needs the product owner's yes. The code today is not proof of the rule.
- UNDEFINED, or not listed, means refused until the owner decides. Ask; do not fill it in.

**A person or an association leaves, or pays** (`docs/LEAVING.md`, `docs/SUBSCRIPTIONS.md`): the owner runs each step, for one named case. Never `delete from associations` or `people`. A new table with an address in it is added to `erase_person` and `erase_association`, with a made-up row in `supabase/tests/lifecycle-data.sql`. New Terms go into `js/legal-next.js` and a version without a day; only the owner puts it in force (`platform_terms`), once the app that holds the text is live.

**Before writing code**, read the sections of `docs/security/SECURITY-STANDARDS.md` that match the change (only those: find them with `grep -n '^## '`), and section 20 before saying it is done:

| Change | Sections |
|---|---|
| Table, column, policy, function, migration | 3, 4, 6, 7, 12, 16, 19 |
| Role, permission, status, lock, publishing | the matrix, then 2, 5, 6, 19 |
| Form, setting, stored JSON, list or board | 6, 7, 8 |
| Sign-in, sign-out, links, cookies, `sw.js`, `_headers`, browser storage | 9, 11 |
| Personal details, or who sees them | 5, 10 |
| Import, export, upload | 7, 12, 13 |
| Edge Function, PlayHQ, email, another service | 12, 14, 15 |
| Library, workflow, build, config | 15, 18 |
| Backup or restore | 15, 17 |
| New feature | the matrix, 1, then the rows above that apply |

Wording or styling alone needs none of them. If a rule cannot be met, stop and ask the owner; an agreed exception goes in that document, a known gap in `docs/security/SECURITY-BACKLOG.md`. Scan before a big release and tell the owner what is left open.
