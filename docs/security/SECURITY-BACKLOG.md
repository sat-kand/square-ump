# Security backlog

What is known to be missing, why it matters and what would close it. Rules are in [SECURITY-STANDARDS.md](SECURITY-STANDARDS.md); where each missing part belongs is in [SECURITY-ARCHITECTURE.md](SECURITY-ARCHITECTURE.md), section 5; decisions not to follow one are in its last section.

**This file is public.** It holds missing safeguards, not ways in. Anything a person could use today goes to the owner directly and is fixed first.

**Priority.** *High*: before more associations join. *Medium*: next security step. *Low*: with the next change nearby. Each one says what the priority rests on, and what has not been checked.

| # | Item | Priority | Status |
|---|---|---|---|
| 1 | Database security tests are not automatic | High | Done |
| 2 | Imports have no size limit | Medium | Done (0059), run on production 26 December 2026 |
| 3 | Admins have no second sign-in step | High | Decided: not built (owner, 26 December 2026). Accepted risk |
| 4 | 12 tables do not force row-level security | Low | Done (0048), run on production 26 December 2026 |
| 5 | Unused table rights given by Supabase's defaults | Medium | Done (0048), run on production 26 December 2026 |
| 6 | Real databases are not compared with the agreed rights | Medium | Staging: `npm run db:verify` compares everything (27 December 2026). Production: read with the same command on 31 December 2026, at 0076 and at 0078, no difference. Each reading needs the owner's yes |
| 7 | Older functions fix their path to `public` | Low | Open |
| 8 | Workflows use movable version tags | Medium | Open. New workflow is pinned |
| 9 | Inline styles are allowed by the page's policy | Low | Open |
| 10 | Deleting a person's account and details | Owner's choice | Built and rehearsed on made-up people (0087, 0088, 0092). Open: the owner's rehearsal (`npm run rehearse`), and the lawyer's answers |
| 11 | Closing an association | Before commercial launch | Built and rehearsed with 10 |
| 12 | Recording when Oxley Tech looks at an association's data | Before commercial launch | Built (0061), run on production 26 December 2026. Open: the first real use in the dashboard |
| 13 | A subscription that is not paid | Before the first invoice | Built (0086), invoices by hand. Open: whether pull-outs go on meanwhile |
| 14 | No record of which migrations ran on production | Medium | Staging: done 27 December 2026 ([DATABASE-MIGRATIONS.md](../DATABASE-MIGRATIONS.md)). Production: done 31 December 2026, 0001 to 0076 as its first record, then 0077 and 0078 |
| 15 | An Activity history page for an association | Future feature | Not started, on purpose |

## 1. Database security tests are not automatic

- **Description.** `supabase/tests/rls.sql` ran only when someone remembered to run it. Two of its tests had also gone out of date without anyone noticing: they compared with an empty value, which counted as a pass.
- **Affected.** Every table, policy and function; `supabase/tests/`.
- **Business impact.** A migration could let one association see or change another's data, or a limited admin do more than they may, and reach production unseen. Most of the 79 earlier findings were rules missing in the database.
- **Remediation.** `.github/workflows/database-security.yml` runs everything on each push to dev, staging and main. An empty result now fails. "Database security" is a required check on `staging` and `main` (standards, section 19).
- **Priority.** High.
- **Implementation.** Done 26 December 2026: workflow, tests and the `Database security` ruleset, with nobody allowed past it. Rulesets need a public repository or a paid GitHub plan, so making the repository private on the free plan would switch the blocking off.
- **Verification.** Twelve faults were planted in a copy (a table without row security, an open policy, a dropped guard, a lost permission check, tests cut short and others). Every one failed the run. An untested commit pushed to `staging` was refused, and accepted once it had passed on `dev`. `main` has the same rule; a refusal there was not tried.

## 2. Imports have no size limit

- **Description.** Members and Availability imports read a file of any size, and an `.xlsx` was unzipped in full before anything looked at it. What admins write had no size or daily limit in the database.
- **Affected.** `js/xlsx-read.js`; the import screens; tables admins write.
- **Business impact.** A small file made to do harm could freeze the admin's tab, and a careless or taken-over admin account could fill the database all associations share.
- **Remediation.** One shared reader with the limits agreed on 26 December 2026, one import at a time, and limits in the database for admins ([SECURITY-ARCHITECTURE.md](SECURITY-ARCHITECTURE.md), 2.13 and 2.15).
- **Priority.** Medium.
- **Implementation.** Done 26 December 2026: `js/import-sheet.js` and `0059_import_and_admin_limits.sql`. Found on production by reading the catalogue, the same day.
- **Verification.** A 1 MB file that unzips to 1 GB is refused in 50 milliseconds. Each limit is tested at its edge and one past it. Taking away nine of the database rules one by one made the tests fail each time. The largest real season on staging has 2,548 games and the largest member list 114 people.

## 3. Admins have no second sign-in step

- **Description.** An admin signs in with an emailed code or Google. Whoever controls that mailbox is that admin. OWASP ASVS 5.0 asks for a second factor at Level 2 (V6.3).
- **Affected.** Every admin account, Full Admins most; the platform owner's account.
- **Business impact.** One stolen mailbox exposes the names, mobiles, addresses and dates of birth of a whole association's members, some of them under 18, and lets someone change or publish allocations. The more associations, the more mailboxes.
- **Remediation.** Supabase supports authenticator apps, on its free plan. Ask Full Admins and Members admins for it, and enforce it in the database (`aal2` in the token, checked by `officer_can` and `is_full_officer`), not only on the screen. Decide first how someone who loses their phone gets back in. Until then: Google sign-in with two-step verification for every admin.
- **Priority.** High. It is the easiest way to a large amount of personal data, and no other rule here limits it.
- **Implementation.** Not started. The owner decided against it in November 2026 and again on 26 December 2026: sign-in stays with emailed codes and Google. Don't build it or propose it as part of other work.
- **Verification.** Confirmed in the code: nothing reads `aal`. How many admins already protect their mailbox is not known.

## 4. 12 tables do not force row-level security

- **Description.** Before 0048, row-level security was **on** for all 38 tables and 26 also had `force row level security`. The difference:
  - *On* applies the rules to everyone **except the table's owner**. The app's users (`anon`, `authenticated`) are never the owner, so the rules always apply to them.
  - *Forced* applies them to the owner too. The owner here is `postgres`, which runs migrations and the `security definer` functions.
- **Affected.** `events`, `feedback`, `match_reports`, `meeting_links`, `member_answers`, `playhq_links`, `report_locked`, `report_reopens`, `round_locked`, `round_reopens`, `terms_acceptances`, `terms_versions`.
- **Mandatory or extra?** Row-level security being *on* is mandatory. *Forcing* it is defence in depth. Supabase gives `postgres` the right to bypass row-level security altogether (`rolbypassrls`, checked on staging 26 December 2026), and that wins over `force`. So today `force` changes nothing, on these 12 or on the other 26.
- **Business impact.** None today. It would matter if a table were ever owned by a role without that right, or Supabase took the right away: then a faulty owner function would meet the rules on 26 tables and not on these.
- **Remediation.** `supabase/migrations/0048_unused_rights.sql` forces it on the 12.
- **Priority.** Low, on the evidence above rather than by assumption.
- **Implementation.** Built. The owner runs 0048 on production.
- **Verification.** The tests now fail for any table without it. They also run with full table rights and no other protection, so the 12 hold on row-level security alone, for strangers and for another association's admin.

## 5. Unused table rights given by Supabase's defaults

- **Description.** Supabase gives its app roles `truncate`, `references`, `trigger` and (from Postgres 17) `maintain` on every new table. Before 0048, 30 tables still had them for signed-in people and 9 for signed-out visitors. Row-level security does **not** cover `truncate` (emptying a table).
- **Affected.** 30 tables and the 3 usage views.
- **Business impact.** If a way to run such a command were ever found, a whole table could be emptied for every association. No way is known: Supabase's data API has no such request, those roles cannot sign in to the database directly, and no function of the app runs it.
- **Remediation.** `supabase/migrations/0048_unused_rights.sql` takes them away, and new tables start with no rights at all.
- **Priority.** Medium: not reachable today, but the harm would be large and the fix is small. Do it with item 4.
- **Implementation.** Built. Found while building item 1. The owner runs 0048 on production.
- **Verification.** The tests now fail if either app role holds one, or if a new table starts open. "Not reachable" rests on reading the code and Supabase's documented API, not on an attack test.

## 6. Real databases are not compared with the agreed rights

- **Description.** The tests build a database from the migrations. A change made by hand in the Supabase dashboard, or a migration missed on production, is not seen.
- **Affected.** Staging and production.
- **Business impact.** Production could differ from what was tested, in either direction.
- **Remediation.** Paste `supabase/tests/access-list.sql` into the SQL editor (it only reads) and compare with `access.txt` after each release. Later: let the nightly backup, which already reads the structure, make the comparison.
- **Priority.** Medium.
- **Implementation.** Staging: `npm run db:verify`, after each migration. Production: after each release with SQL, with the owner's yes.
- **Verification.** Staging: all 38 tables, 3 views, 67 functions and 96 policies matched on 26 December 2026. **Production: compared the same day at 0057, reading the catalogue only: tables, columns, table and column rights, functions and their text, policies, triggers, views, constraints, indexes, nightly jobs, storage and roles. Everything matched the migrations; the one difference from staging is the change history's 400 days instead of 7, which is meant (AL-5).**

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

## 14. No record of which migrations ran on production

- **Description.** Migrations are pasted into the Supabase SQL editor by hand. Nothing in the database says which ones ran, when, or by whom, on staging or production. Found during batches 1 and 2.
- **Affected.** `supabase/migrations`; every release.
- **Business impact.** One can be missed, or run in the wrong order, and nobody sees it until something fails. An app that needs a migration can reach people before it. Finding out today means comparing the whole structure (item 6) or asking the owner. It has happened: 0058 was reported as run, and was not there when the catalogue was read on 26 December 2026. It was run after that: 0058, 0059 and 0060 were read from production the same day and match.
- **Remediation.** With Step 6B: a table of the migrations that ran (number, fingerprint, time), written by each migration, and a check before a release that production has all of them. Which tool, and whether it may write to production, is for the owner to decide then.
- **Priority.** Medium: every migration can be run twice safely, and the structure was compared at 0057, and what 0058 to 0060 define after them, and matched.
- **Implementation.** Built and used on staging since 27 December 2026. Production's first record was made on 31 December 2026 (DATABASE-MIGRATIONS.md, section 9).
- **Verification.** Tried on throwaway databases: first record, runs, and every way one goes wrong. Staging matches the code but for three known differences.

# Agreed rules, and what is left of them

From the permission matrix. Emailing members (NOT-3) is not here: it opens the admin's own mail program, which is outside the app's control; the app's part, which addresses an admin may see, is built and tested (MEM-11, PRO-4).

## 10. Deleting a person's account and details (PRO-9)

- **Rule.** On request, Oxley Tech deletes the account, email address, mobile, date of birth, address, accreditation, answers, availability and meeting replies. The name stays on past games and match reports (owner, 26 December 2026).
- **Built.** `platform_person_preview` and `platform_delete_person` (0092), behind a switch that closes by itself after a day; `platform_repeat_list` for a restored backup, with the whole list each time. How it is made sure that an account is theirs, also without their mailbox. Steps and limits: [LEAVING.md](../LEAVING.md).
- **Rehearsed** on made-up people in `supabase/tests/lifecycle.sh`: nothing personal is left in any table, past games, reports and statistics are the same letter by letter, others of the same name are untouched, a second run changes nothing, one that is interrupted leaves everything as it was.
- **Known limits.** The change history keeps earlier details for up to 400 days, backups for 35. What others wrote in reports and minutes is looked at by hand. An open app shows what it has until it asks for something.
- **Open.** The owner goes through the steps once on a throwaway copy (`npm run rehearse`). For a lawyer: whether that a parent agreed is kept, for how long, and if it has to lead back to a person; names in published minutes. Supabase's own record of sign-ins can keep an address: the owner decides whether it goes on being written ([LEAVING.md](../LEAVING.md), section 3).

## 11. Closing an association (ASC-7)

- **Rule.** Platform owner only. A copy if asked for, then deleted within 90 days. Past games and match reports stay, with the association's and the umpires' names (owner, 26 December 2026).
- **Built.** The `platform_closing…` functions (0088, 0092), the copy (`scripts/lifecycle/export.mjs`), and a guard so that the row of an association is never deleted, in a restored database either (0087). Steps: [LEAVING.md](../LEAVING.md), section 5.
- **Rehearsed** with item 10: the numbers of every former member are the same before and after, members of other associations keep their account, nothing of another association changes, and the copy opens.
- **Open.** As item 10. Its logos and web address are removed by hand.

## 12. Recording when Oxley Tech looks at an association's data (PLT-2)

- **Class.** Required before commercial launch.
- **Rule.** Only for support, security or the law, and each time is recorded (owner, 26 December 2026).
- **Built** (batch 5, 0061). `owner_access(association, category, reason)` writes it in the change history. With the platform owner's own sign-in nothing of an association can be read without it; it lasts an hour.
- **What is left.** The Supabase dashboard is outside the app: whoever has its password can look without asking. There the same function is run by hand first (AUDIT-LOGGING.md, section 5). It is a rule we keep, not one the database can.
- **Accepted when.** One real support request has been written down from start to end.

## 13. A subscription that is not paid (SUB-2)

- **Rule.** Read-only from the day after a payment is missed, with no period of grace, never deleted for it (owner, 26 December 2026).
- **Built.** Prices, notice and invoices written down by hand (0086); the state is worked out from them and never stored, so it starts and ends by itself. Steps, what goes on meanwhile and words to send: [SUBSCRIPTIONS.md](../SUBSCRIPTIONS.md). Full Admins see an invoice from seven days before it is due.
- **Tested.** The due day, the day after, payment, both changes of the clock, several time zones, a suspension and a closing at the same time, and everybody of the matrix.
- **Pulling out** of a published game goes on while it is unpaid (owner, 2 January 2027), through one function that can do nothing else (0090).
- **Open.** A refund policy, before the first invoice. Paying in the app is a feature of its own.

## 15. An Activity history page for an association

- **Class.** Future feature. Today nobody reads the change history in the app, Full Admins included (owner, 26 December 2026).
- **What.** A page where an association sees who changed what, and who took lists out.
- **Rules to agree first.** Who may open it (proposed: Full Admins only), how far back, and which kinds. New rows in the matrix before any code; AUD-1 stays as it is until then.
- **How.** A definer function that returns one association's rows, a page at a time, in plain words. Without private fields of members, and without Oxley Tech's reasons. Never a policy on `audit_log` itself. Opening it is recorded.
- **Accepted when.** The matrix has the rule, and tests show that no other association, no other admin and no member can read a row.
