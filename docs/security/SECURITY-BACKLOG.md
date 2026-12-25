# Security backlog

What is known to be missing, why it matters and what would close it. Rules are in [SECURITY-STANDARDS.md](SECURITY-STANDARDS.md); decisions not to follow one are in its last section.

**This file is public.** It holds missing safeguards, not ways in. Anything a person could use today goes to the owner directly and is fixed first.

**Priority.** *High*: before more associations join. *Medium*: next security step. *Low*: with the next change nearby. Each one says what the priority rests on, and what has not been checked.

| # | Item | Priority | Status |
|---|---|---|---|
| 1 | Database security tests are not automatic | High | Done |
| 2 | Imports have no size limit | Medium | Open |
| 3 | Admins have no second sign-in step | High | Open, owner to decide |
| 4 | 12 tables do not force row-level security | Low | Open |
| 5 | Unused table rights given by Supabase's defaults | Medium | Open |
| 6 | Real databases are not compared with the agreed rights | Medium | Open. Staging matched by hand |
| 7 | Older functions fix their path to `public` | Low | Open |
| 8 | Workflows use movable version tags | Medium | Open. New workflow is pinned |
| 9 | Inline styles are allowed by the page's policy | Low | Open |

## 1. Database security tests are not automatic

- **Description.** `supabase/tests/rls.sql` ran only when someone remembered to run it. Two of its tests had also gone out of date without anyone noticing: they compared with an empty value, which counted as a pass.
- **Affected.** Every table, policy and function; `supabase/tests/`.
- **Business impact.** A migration could let one association see or change another's data, or a limited admin do more than they may, and reach production unseen. Most of the 79 earlier findings were rules missing in the database.
- **Remediation.** `.github/workflows/database-security.yml` runs everything on each push to dev, staging and main. An empty result now fails. "Database security" is a required check on `staging` and `main` (standards, section 19).
- **Priority.** High.
- **Implementation.** Done 26 December 2026: workflow, tests and the `Database security` ruleset, with nobody allowed past it. Rulesets need a public repository or a paid GitHub plan, so making the repository private on the free plan would switch the blocking off.
- **Verification.** Twelve faults were planted in a copy (a table without row security, an open policy, a dropped guard, a lost permission check, tests cut short and others). Every one failed the run. An untested commit pushed to `staging` was refused, and accepted once it had passed on `dev`. `main` has the same rule; a refusal there was not tried.

## 2. Imports have no size limit

- **Description.** Members and Availability imports read an `.xlsx`, `.csv` or `.tsv` file of any size, and any number of rows. An `.xlsx` is unzipped in full before anything looks at it. The fixtures upload already stops at 5 MB.
- **Affected.** `js/xlsx-read.js`; both import screens in `js/views-admin.js`.
- **Business impact.** A file can come from someone other than the admin, such as an exported form. A 1.3 MB file that unzips to 520 MB was easy to make, and would likely freeze or crash the admin's tab. The file is read only in the browser, so the server and other people are not reached that way. Separately, an admin's import can add any number of people: the daily limits leave admins out on purpose, so a careless or hostile admin could grow the shared database.
- **Remediation.** Refuse files over 5 MB and stop unzipping past a set size (say 50 MB); limit rows (say 5,000) and columns, with a plain message. Then decide on a high limit in the database for how many people one admin can add in a day.
- **Priority.** Medium: it needs an admin to choose the file, and the harm is a lost tab. The growth part is less certain, and the shared database makes it worth settling before many associations join.
- **Implementation.** Not started.
- **Verification.** Read from the code, and the 520 MB file was made. Opening it in the app has not been tried.

## 3. Admins have no second sign-in step

- **Description.** An admin signs in with an emailed code or Google. Whoever controls that mailbox is that admin. OWASP ASVS 5.0 asks for a second factor at Level 2 (V6.3).
- **Affected.** Every admin account, Full Admins most; the platform owner's account.
- **Business impact.** One stolen mailbox exposes the names, mobiles, addresses and dates of birth of a whole association's members, some of them under 18, and lets someone change or publish allocations. The more associations, the more mailboxes.
- **Remediation.** Supabase supports authenticator apps, on its free plan. Ask Full Admins and Members admins for it, and enforce it in the database (`aal2` in the token, checked by `officer_can` and `is_full_officer`), not only on the screen. Decide first how someone who loses their phone gets back in. Until then: Google sign-in with two-step verification for every admin.
- **Priority.** High. It is the easiest way to a large amount of personal data, and no other rule here limits it.
- **Implementation.** Not started. The owner decided against it in November 2026, before the app held real members of several associations; worth deciding again.
- **Verification.** Confirmed in the code: nothing reads `aal`. How many admins already protect their mailbox is not known.

## 4. 12 tables do not force row-level security

- **Description.** Row-level security is **on** for all 38 tables. 26 also have `force row level security`. The difference:
  - *On* applies the rules to everyone **except the table's owner**. The app's users (`anon`, `authenticated`) are never the owner, so the rules always apply to them.
  - *Forced* applies them to the owner too. The owner here is `postgres`, which runs migrations and the `security definer` functions.
- **Affected.** `events`, `feedback`, `match_reports`, `meeting_links`, `member_answers`, `playhq_links`, `report_locked`, `report_reopens`, `round_locked`, `round_reopens`, `terms_acceptances`, `terms_versions`.
- **Mandatory or extra?** Row-level security being *on* is mandatory. *Forcing* it is defence in depth. Supabase gives `postgres` the right to bypass row-level security altogether (`rolbypassrls`, checked on staging 26 December 2026), and that wins over `force`. So today `force` changes nothing, on these 12 or on the other 26.
- **Business impact.** None today. It would matter if a table were ever owned by a role without that right, or Supabase took the right away: then a faulty owner function would meet the rules on 26 tables and not on these.
- **Remediation.** One migration with `alter table … force row level security` for the 12, and take them off the list in `supabase/tests/access.sql`. Check a restored backup still passes.
- **Priority.** Low, on the evidence above rather than by assumption.
- **Implementation.** Not started. A new table without it already fails the tests.
- **Verification.** The tests confirm row-level security is on for all 38. They also run with full table rights and no other protection, so the 12 hold on row-level security alone, for strangers and for another association's admin.

## 5. Unused table rights given by Supabase's defaults

- **Description.** Supabase gives its app roles `truncate`, `references` and `trigger` on every new table. 30 tables still have them for signed-in people and 9 for signed-out visitors. Row-level security does **not** cover `truncate` (emptying a table).
- **Affected.** The lines with `truncate` in `supabase/tests/access.txt`.
- **Business impact.** If a way to run such a command were ever found, a whole table could be emptied for every association. No way is known: Supabase's data API has no such request, those roles cannot sign in to the database directly, and no function of the app runs it.
- **Remediation.** One migration: `revoke truncate, references, trigger on all tables in schema public from anon, authenticated`, and the same for future tables with `alter default privileges`.
- **Priority.** Medium: not reachable today, but the harm would be large and the fix is small. Do it with item 4.
- **Implementation.** Not started. Found while building item 1.
- **Verification.** Listed on staging and matched to `access.txt`. "Not reachable" rests on reading the code and Supabase's documented API, not on an attack test.

## 6. Real databases are not compared with the agreed rights

- **Description.** The tests build a database from the migrations. A change made by hand in the Supabase dashboard, or a migration missed on production, is not seen.
- **Affected.** Staging and production.
- **Business impact.** Production could differ from what was tested, in either direction.
- **Remediation.** Paste `supabase/tests/access-list.sql` into the SQL editor (it only reads) and compare with `access.txt` after each release. Later: let the nightly backup, which already reads the structure, make the comparison.
- **Priority.** Medium.
- **Implementation.** The query and the list exist. No routine yet.
- **Verification.** Staging: all 38 tables, 3 views, 67 functions and 96 policies matched on 26 December 2026. **Production has not been compared.**

## 7. Older functions fix their path to `public`

- **Description.** Functions that run with the owner's rights fix where they look for tables. The older ones use `search_path = public`; Supabase advises an empty path with full names, and helpers in a schema the API does not show.
- **Affected.** More than 50 functions in `supabase/migrations`.
- **Business impact.** The risk is someone putting a table of the same name in the way. Signed-in people cannot create anything in `public` (checked on staging). They hold the database's default right to make temporary tables, but the API gives no way to do it.
- **Remediation.** New functions use the empty path (standards, DB-5). Change an old one when it is next edited.
- **Priority.** Low.
- **Implementation.** New ones only.
- **Verification.** The tests check that every such function fixes its path, one way or the other.

## 8. Workflows use movable version tags

- **Description.** Actions are named by tags such as `actions/checkout@v4`, which their owner can move to other code.
- **Affected.** The other six workflows. `gitleaks/gitleaks-action` is the only one not made by GitHub itself.
- **Business impact.** Changed code would run with that workflow's secrets. The backup workflow holds the read-only database password and the storage keys; the staging tests hold test passwords.
- **Remediation.** Name each by its full commit, with the version beside it, backup first. Dependabot can keep them up to date.
- **Priority.** Medium, because of the backup's password. No sign of a problem with these actions is known.
- **Implementation.** Done for `database-security.yml`; the others not started.
- **Verification.** Read from the workflow files.

## 9. Inline styles are allowed by the page's policy

- **Description.** `_headers` has `style-src 'unsafe-inline'`.
- **Affected.** `_headers`; about 11 places in `js/` that set a style.
- **Business impact.** If markup could be injected, it could change how a page looks. Scripts stay blocked, and text goes to the page as text, never as markup.
- **Remediation.** Move the remaining inline styles into the style sheets, then drop the exception.
- **Priority.** Low.
- **Implementation.** Not started.
- **Verification.** Read from the code. No way to inject markup is known.
