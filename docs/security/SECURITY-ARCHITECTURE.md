# Security architecture

Which parts Square Ump already has for security, where they are, and how a new feature uses them.

**How to use it.** Find your subject in the [reuse table](#3-reuse-table), then read only its section: `grep -n '^### ' docs/security/SECURITY-ARCHITECTURE.md`. The other documents are not repeated here:

| Question | Document |
|---|---|
| Who may do what? | [PERMISSION-MATRIX.md](PERMISSION-MATRIX.md). Where anything here differs, the matrix is right |
| Which rules must code follow? | [SECURITY-STANDARDS.md](SECURITY-STANDARDS.md) (ids such as `DB-5`) |
| What is missing? | [SECURITY-BACKLOG.md](SECURITY-BACKLOG.md) ("backlog 3") |
| What is written down, and how do I add to it? | [AUDIT-LOGGING.md](AUDIT-LOGGING.md) |
| **Which existing part do I use?** | This one |

A database function is changed by a new migration, so its newest version counts: `grep -ln "function officer_can" supabase/migrations/* | tail -1`. Written 26 December 2026; its names are checked by `tests/architecture-doc.test.mjs`. This file is public: no unfixed weakness that someone could use is written here.

## 1. The whole picture

```
Browser (js/, sw.js)          explains and hides. Trusted for nothing
   │  session token
   ├──► Supabase API ──► Postgres: grants → row-level security → triggers → functions    THE BOUNDARY
   ├──► playhq Edge Function: checks the caller itself, then uses the service key  ──► PlayHQ
   └──► Cloudflare Pages: files, _headers, functions/_middleware.js (public details only)
```

**Two kinds of check.** They look alike and are not interchangeable.

| | Convenience (browser) | Authoritative (server) |
|---|---|---|
| Purpose | Hide what will not work, explain why | Decide |
| Permission | `can`, `isFullAdmin`, `canOpen` (`js/perms.js`) | `officer_can`, `is_full_officer`, `officers_with` |
| Membership | `membershipOf`, `canUmpire`, `barred` (`js/logic.js`) | `is_approved_member`, `can_give_availability`, `membership_stopped` |
| Lock | `roundLocked` (`js/logic.js`), `isClosed` (`js/reports.js`) | `round_editable`, `report_editable`, `round_shut` |
| Association open | `isReadOnly` (`js/logic.js`), only to explain | `assoc_open`; the Edge Function asks it through `ask_playhq` |
| Input | `markFields`, `checkFields` (`js/ui.js`) | constraints, check triggers |

A feature with only the left column is not finished. The left column may be missing; the right may not.

## 2. How each area works

Each section has the same parts. **Enforced by** names the layer that decides. **Tests** are the ones to extend, all in `supabase/tests/` unless a path is given.

### 2.1 Authentication

- **Responsible for.** Knowing who is asking.
- **Today.** An emailed code (behind Turnstile) or Google, through Supabase Auth. No passwords, except the `@thirdumpire.test` accounts.
- **Reuse.** Database: `jwt_email()`. App: `S.user` (`js/app.js`), `captchaToken` (`js/captcha.js`). Edge Function: `auth.getUser()`.
- **Enforced by.** Supabase Auth, then `jwt_email()`, which answers `''` for a password session.
- **Pattern.** A rule compares a row's email with `(select jwt_email())`. A function that acts for a person treats `''` as nobody.
- **Tests.** `AUT-*` in `permissions.sql`; `tests/captcha.test.mjs`; `e2e/tests/outside/signed-out.spec.ts`.
- **Avoid.** Reading `auth.jwt()` in a new rule, `user_metadata`, or an email sent by the app. Treating a null or empty email as a match.
- **Known limits.** Admins have no second sign-in step (backlog 3; section 5).

### 2.2 Session management

- **Responsible for.** Keeping, sharing and ending a sign-in.
- **Today.** One cookie for the main address and the associations' own. Rights are never in the token.
- **Reuse.** `sharedLogin` (`js/shared-login.js`), `signOut` (`js/app.js`), `clearOfflineData` and `keepOfflineFor` (`js/install.js`).
- **Enforced by.** Supabase for the session. The app for what stays on the device.
- **Pattern.** Every way out goes through `signOut` in `js/app.js`. Whatever else must go at sign-out is added to `clearOfflineData`.
- **Tests.** `tests/signout.test.mjs`, `tests/sites.test.mjs`.
- **Avoid.** Calling the library's `signOut` from a page. Remembering across sign-in anything but a path of the app.
- **Known limits.** The cookie is readable by JavaScript, an agreed exception in the standards.

### 2.3 Association context and tenant isolation

- **Responsible for.** Associations never mixing.
- **Today.** Every row carries `association_id`. The app holds one open association; another one is read through its own view.
- **Reuse.** Database: `officer_assocs()`, `officers_with(…)`, `reader_assocs()` for lists; `own_associations`, `association_cards`, `association_site` for an association's own details. App: `store.useOrg`, `A()` inside `js/store-supabase.js` (it throws when none is open), `store.memberView(id)`.
- **Enforced by.** Row-level security, on the old row and the new one.
- **Pattern.** `association_id` is in the key and in every join. An id from the app is only a question: the rule answers it. In the app, reads go through the store, which adds the association.
- **Tests.** `isolation.sql` (finds new tables by itself), `TEN-*` in `permissions.sql`, `tests/read-cache.test.mjs`.
- **Avoid.** A `security definer` function that takes `aid` and does not check the caller on it. Calling Supabase from a page instead of the store.
- **Known limits.** None open.

### 2.4 Role-based access control

- **Responsible for.** What an admin may do.
- **Today.** `officers.perms`: null is a Full Admin, otherwise a list. **Every right passes through `my_officers()`**, which leaves out an admin whose membership is suspended.
- **Reuse.** One association: `officer_can(aid, 'members')`, `is_full_officer(aid)`. A list policy: `officers_with('{members,allocate}')`. Platform owner: `is_platform_admin()`. App: `can`, `isFullAdmin`, `canOpen`, `pathPerm` and `PERMS` (`js/perms.js`).
- **Enforced by.** Policies; guard triggers where a permission covers only part of a row (`guard_assoc_perms`, `guard_member_perms`, `guard_publish`, `guard_full_admin_status`).
- **Pattern.** Name the exact permission. A write also needs `assoc_open(aid)`. A page's permission goes in `pathPerm`, so the menu, tabs and address agree.
- **Tests.** One `may(…)` line for each rule in `permissions.sql`; `tests/permissions.test.mjs`.
- **Avoid.** Reading `officers` directly in a rule: it skips the suspension check. `is_officer()` for private or changing data. `officer_can(aid, 'publish')` alone: Publish counts only with Allocate, so ask for both.
- **Known limits.** None open.

### 2.5 Database access and row-level security

- **Responsible for.** Which rows and columns can be reached.
- **Today.** Enabled and forced on every table. The full list of rights is `access.txt`.
- **Reuse.** The helpers in 2.1 to 2.4, and `own_pid`, `own_games()`, `own_rounds()`. Side tables for private columns: `game_notes`, `member_answers`, `meeting_links`, `invite_details`.
- **Enforced by.** Grants, then policies. A policy chooses rows, never columns.
- **Pattern.** Standards 4. Policies for lists use the set helpers inside `(select …)`, worked out once for each read: `association_id = any ((select officers_with('{reports}'))::text[])`.
- **Tests.** `access.sql`, `access.txt`, `rls.sql`, `isolation.sql`.
- **Avoid.** Calling `officer_can(association_id, …)` for every row of a long list (it took a read from under 1 ms to about 45 ms). Hiding a column in the page.
- **Known limits.** Real databases are not compared with `access.txt` by routine (backlog 6).

### 2.6 Database functions and privileged operations

- **Responsible for.** What a person may do only in one piece, or with more than their own rights.
- **Today.** Three kinds: rule helpers (2.1 to 2.5), actions (`leave_association`, `answer_invitation`, `remove_report`, `take_postponed`, `meeting_check_in`), and server-only ones (`platform_*`, `playhq_link_*`, the nightly jobs).
- **Reuse.** `remove_report` is the model for an action: caller, open association, input, one change, record.
- **Enforced by.** `execute` rights, then the function's first lines.
- **Pattern.** `security definer set search_path = ''`, check, act; `revoke … from public, anon, authenticated`, then grant. The app calls it through one store method.
- **Tests.** `access.txt` (regenerate with `run-rls.sh --access`), then `permissions.sql`.
- **Avoid.** A definer function where a policy would do. Trusting a value because the app calculated it.
- **Known limits.** Older functions pin `public` (backlog 7): change one when it is next edited.

### 2.7 Record ownership

- **Responsible for.** Whose record it is, and who is said to have made it.
- **Today.** People are matched by verified email, and by `pid` inside an association.
- **Reuse.** `own_pid(aid, pid)`, `appointed_to(…)`; stamps set by the database: `stamp_report`, `limit_mail`, `hide_meeting_caller`; `guard_own_status` (nobody decides about themselves).
- **Enforced by.** Policies for whose; triggers for who and when.
- **Pattern.** Who, when and whose are overwritten by a trigger, whatever the app sent.
- **Tests.** `rls.sql`, `e2e/tests/security/database-rules.spec.ts`.
- **Avoid.** Accepting `created_by`, `submitted_at` or an email from the app. Matching by name.
- **Known limits.** Pull-outs are put on the board by an admin's browser (`applyWithdrawals`, `js/withdrawals.js`), so that code checks each part itself (DI-3).

### 2.8 Sensitive field access

- **Responsible for.** Contact and private details reaching only those who need them.
- **Today.** Details come only through `member_card(memberships)`, which empties what the caller may not see. Sharing starts when the person accepts.
- **Reuse.** `member_card`, `join_answers`, `assoc_card` and `association_site`. App: `MEMBER` in `js/store-supabase.js`.
- **Enforced by.** Those functions, and side tables with their own policies.
- **Pattern.** A new private field: a column on `people` emptied in `member_card`, or a side table. Decide the readers in the matrix first (PRO rows).
- **Tests.** `PRO-*`, `MEM-11` and `ASC-1` in `permissions.sql`.
- **Avoid.** An email in a published copy, a public row, a file name or a log. Reading `people` directly from a page.
- **Known limits.** Deleting a person is not built (backlog 10).

### 2.9 Input validation and data sanitisation

- **Responsible for.** Bad data being refused, and odd stored data doing no harm.
- **Today.** The database refuses; the app explains and marks the fields; readers survive a bad row.
- **Reuse.** Database: `check` constraints, `check_association`, `check_report`, `joining_ok`, `pull_out_ok`, `real_season`, `safe_zone`, `html_text`. App: `markFields`, `checkFields`, `watchFields`, `h` (`js/ui.js`), `cleanReport` and `cleanQuestion` (`js/reports.js`), `customQuestions` (`js/logic.js`), `emailKey` (`js/logic.js`). Edge Function: `cleanLink`, `isUuid`.
- **Enforced by.** Constraints for columns, check triggers for JSON.
- **Pattern.** Constraint first. For JSON, a check trigger that looks only at what this save changed. On the way in to a page, one cleaning function for each stored shape.
- **Tests.** `rls.sql` (nonsense and oversized values), `tests/bad-entries.test.mjs`, `tests/security-fixes.test.mjs`.
- **Avoid.** `innerHTML` with data. Casting unchecked text in a policy. A second copy of a cleaning function.
- **Known limits.** None open beyond imports (2.15).

### 2.10 Business state transitions

- **Responsible for.** Locks, publishing, membership status and suspension holding on every route.
- **Today.**
  - *Rounds:* editable for 7 days after the last day, or while opened for 24 hours. The day is written down (`round_locked`) when it passes, so changed dates cannot reopen it.
  - *Reports:* until the due date, the same way (`report_locked`).
  - *Publishing:* a copy, `publishedAlloc`. Members never read the board.
  - *Membership:* flags on `memberships`, changed only through guards.
- **Reuse.** `round_editable`, `round_shut`, `report_editable`, `keep_locks`; `guard_round_lock`, `guard_locked_rounds`, `guard_locked_games`, `keep_day_locks`; `guard_publish`; `guard_membership`, `guard_own_status`, `guard_full_admin_status`; `assoc_today(aid)` for "today", `assoc_zone(aid)` for the zone (server's functions only). App: `nowIn(orgZone(org))`, `roundLocked`, `roundPastWindow`, `publishedAllocFor`, `membershipOf`, `isClosed`.
- **Enforced by.** Triggers, for insert, update and delete.
- **Pattern.** A table that hangs off a round or a game adds the existing guard. "Today" is the association's day. A lock's refusal carries `hint = 'round_locked'`, so a caller can tell it from a fault.
- **Tests.** `FIX-*`, `ALC-*`, `REP-*`, `MEM-*` in `permissions.sql`; `tests/round-lock.test.mjs`.
- **Avoid.** Working out a lock from dates in a new place. The device's date for a rule. Copying an old version of a guard (DB-10).
- **Known limits.** Three lock functions still work out the zone themselves, with the same answer (R-7).

**Which membership check.** They differ on purpose:

| Question | Database | App |
|---|---|---|
| A current member? | `is_approved_member(aid)` | `membershipOf(u) === 'member'` |
| May answer availability? | `can_give_availability(aid)` | the page shows it by `membershipOf(u)` |
| May read the association's fixtures? | `reader_assocs()` | – |
| Suspended or turned down? | `membership_stopped(aid, email)` | `barred(u)` |
| Counts as on the members list? | `on_members_list(m)` | `standingOf(org, u)` |
| Any row at all, even waiting? | `is_member(aid)`: rarely what you want | – |

### 2.11 Error handling and secure failure

- **Responsible for.** Refusing when unsure, and saying so plainly.
- **Today.** The store throws every database error in plain words, with its kind, code and hint (`dataError`). Start-up treats what it could not read as "no": not an admin, no permissions.
- **Reuse.** `plainError`, `kindOf` and `dataError` (`js/errors.js`); `busy` and `toast(e, 'err')` (`js/ui.js`), `isNetworkError` (`js/ui.js`), `makeTimedFetch` (`js/store-supabase.js`), `getMyPerms` (answers `[]`, never null, when unknown). Edge Function: `PhqError`, and one plain message for everything else.
- **Enforced by.** The database, by default: no policy, no row.
- **Pattern.** `raise exception '<plain sentence>' using errcode = …`: `42501` for a refusal, `check_violation` for bad input or a limit. A button uses `busy`. **Null permissions mean Full Admin, so an unknown permission is `[]`, never null.**
- **Tests.** `tests/errors.test.mjs`, `tests/permissions.test.mjs` ("permissions that could not be read open nothing"), `tests/signout.test.mjs`.
- **Avoid.** Showing `e.message` yourself, or deciding by its words (use `e.code`, `e.hint` or `e.kind`). `.catch(() => null)` on a permission, a lock or the copy a save is compared with. Showing success before the database answers. Taking "no error" for "saved": row-level security answers an update or delete it hides with no error and no row.
- **How a save ended** (`e.kind`), and what the person is told:

| Ending | How it is known | Said |
|---|---|---|
| Saved | the database counted the row, or the function answered. Unchanged values count too | saved |
| Nothing changed (`nothing`) | the count is 0: gone, or not allowed any more. Which of the two is not asked: it would be one more read | not saved, reload |
| Some of several (`nothing`, `e.saved`) | `save_games` answers how many | how many were not |
| Refused (`permission`, `validation`, `app`) | an error | the reason |
| Not sent (`network`) | no signal, or a read without an answer | could not reach the server |
| Unknown (`unknown`) | a change was sent, no answer came | may or may not have been saved: look first |
| Already so | taking back a request twice; the same pull-out twice (same id) | done |

- **Known limits.** Saves of a round and of `association_settings` read the record and write it whole, so of two admins saving in the same second the later one wins (settings of the association itself are safe: `saveOrg`, given what the page loaded, writes only what was changed; two changes to the same list, such as office bearers, keep the later one).

### 2.12 Audit logging

- **Responsible for.** Who changed what, who took a list out of the app, and when Oxley Tech looked. The whole of it, event by event: [AUDIT-LOGGING.md](AUDIT-LOGGING.md).
- **Today.** `write_audit()` on 21 tables, keeping only what changed. `note_action()` for what changes no row: downloads, access, imports, PlayHQ. Nobody signed in can read `audit_log`; it is trimmed after 400 days.
- **Reuse.** A table: `write_audit` as an `after insert or update or delete` trigger. An action: a definer function that checks the person, then calls `note_action(aid, what, about, ref, details)`. A download: `store.recordExport`. Emailing or copying a list: `noteList` (`js/ui.js`). A long job: `note_turn`, through `oneAtATime`. Oxley Tech's own reading: `owner_access`, then `owner_reads(aid)` in the policy.
- **Enforced by.** Triggers and definer functions; no grants on the table; who and when are set by the database.
- **Pattern.** The record is part of the change: when it can't be written, the change isn't made.
- **Tests.** `AUD-*`, `EXP-2`, `PLT-2`; `rls.sql` from "0061"; `access.sql` (every table is in the history or on the list of those that are not); `tests/audit.test.mjs` (every download, email and copy of a list is written down).
- **Avoid.** Logging from the app. Secrets or private free text in an audited table. Names, addresses or whole lists in a record.
- **Known limits.** The Supabase dashboard can't be made to record (backlog 12).

### 2.13 Resource consumption and rate limits

- **Responsible for.** One account not filling the database or a quota.
- **Today.** Sizes: `limit_size(column, bytes)` on one column, `limit_row` on a whole row (every table admins write), `check_association` and `check_lists` for settings. A row that was already larger can still be saved, as long as it does not grow. Numbers a day: `limit_own_changes` (200), `limit_adds` for admins (15,000 members, 20,000 games and so on, for each person and association), `limit_mail` (50), `feedback_limit` (10), `events_today` (2,000), `record_download` (200). One request: `save_games` takes 500 games. Spreadsheets: 2.15.
- **Reuse.** `limit_size`, `limit_own_changes` and `limit_adds` as triggers. In the app: `store.gamesByRound(ids)`, `gamesOfMember`, `store.gamesInDays(from, to)`.
- **Enforced by.** Triggers: a policy cannot see rows added earlier in the same statement (DB-12).
- **Pattern.** A new table that members write takes `limit_size` and `limit_own_changes`; one that admins write takes `limit_row` and `limit_adds`. A new kind of limit counts the database's own time and person, under `pg_advisory_xact_lock` where requests can race.
- **Tests.** `rls.sql` (bulk inserts, oversized values), `tests/read-less.test.mjs`.
- **Avoid.** A cap on an association's total. Polling.
- **Known limits.** None open. PlayHQ has its own limits: 2.16.

### 2.14 Offline storage and PWA security

- **Responsible for.** What stays on the device.
- **Today.** Three layers, each cleared differently:

| Where | Holds | Goes |
|---|---|---|
| `tu-data-` cache (`sw.js`) | database reads, under the person who asked, with the time. From the start-up answer, of a person only their name | at sign-out, when someone else signs in, after 14 days, and when what they may see has changed |
| memory (`withReadCache`) | this visit's reads (`CACHED`) | on any save, pull to refresh, reopening, another association |
| `localStorage`, `sessionStorage` | choices, unsent drafts, last email address | filters at sign-out; the rest stays, as the Privacy Policy says |

- **Reuse.** `clearOfflineData`, `keepOfflineFor`, `CACHED`, `withReadCache`, `savedFetch` (one person's saved copy, no server).
- **Enforced by.** The service worker and the app. The database still decides every save.
- **No signal.** The sign-in still good: the service worker answers from that copy. Run out, so it can't be renewed: the app opens the person's own pages through `savedFetch`, which reads that copy and nothing else. No server is asked, the sign-in is not made to last longer, no change is possible and no admin page opens. `getKeptPerson` only names whose copy it is, and only when `tu-person` agrees. With a signal again everything is read anew.
- **The server in trouble** (`data` in `sw.js`). 5xx, 429 or no answer for 5 seconds: the saved copy, as without a signal, with its time. 400, 401, 403 and 404 are answers: passed on, never covered with a copy, and a 403 takes the copy away. Asking in vain never makes a copy newer. What is read to save on top of (`fromServer`, `js/store-supabase.js`) is never a saved copy. A sign-in that can't be renewed *just now* is not a refusal: the person stays signed in (`renewing`). While it is not known who someone is here, no page says what they are not (`S.unknown`, `js/app.js`).
- **Code the service worker shares.** `js/saved-answer.js` is copied into `sw.js` by the build: how old a copy may be (`stillGood`) and which copy answers which question (`coveringAnswer`) are written once, for the page and the service worker.
- **Pattern.** A new read needs nothing: the service worker saves it under its reader. A database function that only reads and is needed without a signal is asked with `asRead` (a GET). A read that pages share is added to `CACHED`. A new storage key starts with `su-`, holds no private detail, is wrapped in `try`, and is either cleared in `clearOfflineData` or covered by the Privacy Policy. It gets a row in [BROWSER-STORAGE.md](BROWSER-STORAGE.md).
- **Tests.** `tests/browser-storage.test.mjs`, `tests/sw-data.test.mjs`, `tests/offline-copy.test.mjs`, `tests/read-cache.test.mjs`, `e2e/tests/browsers/offline.spec.ts` (the real build, in three engines).
- **Avoid.** A second cache of database answers. Weakening `SUMS` or `_headers`.
- **Known limits.** Inline styles are allowed (backlog 9).

### 2.15 File uploads, imports and exports

- **Responsible for.** Files from outside, and files we hand out.
- **Today.** One upload (the logo). Three imports, read in the browser: members, availability, fixtures. CSV exports.
- **Reuse.** Logo: `js/org-logo.js`, policies on the `association-logos` bucket. Every import: `readSheet` to read the file, `tooLong` for text that does not fit its field, `oneImport` to save, `partWay` for one that ended early (`js/import-sheet.js`); limits in `js/import-limits.js`. The import's own rules stay in its own file, as plan and apply: `planMembers`/`applyMembers`, `planAvailability`/`applyImport`, `gamesFromReport` then `planUpload`/`saveUpload`. Exports: `csvOf` (`js/reports.js`), `downloadCsv` (`js/ui.js`), `store.recordExport`.
- **Enforced by.** Storage policies for uploads. An import has no rights of its own: each row is saved under the admin's rules, sizes and daily limits (2.13), and `import_turn` (0059) asks for the permission, an open association and one import at a time before the first row. The reader's limits protect the admin's browser only.
- **Pattern.** *Plan, show, then apply.* One wrong cell length refuses the file before anything is saved. A save that is stopped or loses the signal keeps what it saved and says how many; the same file brought in again carries on. A new export: `csvOf`, then `downloadCsv`; `await store.recordExport(…)` comes first, so no record means no file.
- **Tests.** `tests/import-sheet.test.mjs` (every limit at its edge and one past it, damaged and hostile files), `tests/import-modules.test.mjs` (each import from file to saved rows), `tests/import-guard.test.mjs` (nothing goes round the shared reader), `e2e/visual/imports.spec.ts` (all three in a real browser: refused files, Stop, pressing twice), `tests/import.test.mjs`, `tests/import-members.test.mjs`, `tests/own-fixtures.test.mjs`, `tests/org-logo.test.mjs`, `EXP-*`. Files are made up by `tests/make-xlsx.mjs`; never add a real one.
- **Avoid.** Building a CSV by hand. Writing before the plan is shown. A new file reader. A limit written anywhere but `js/import-limits.js`.
- **Known limits.** Saving goes row by row for members and availability, so a very large list takes a while (not measured on a real connection); it shows its progress and can be stopped.

**How each limit is counted** (agreed with the owner, 26 December 2026):

| Limit | Counted as |
|---|---|
| File, 5 MB | The file as chosen, before any of it is read |
| Unzipped, 50 MB | Bytes that come out of the Excel file, added up over every part that is opened and counted while they come out. What the file says about its own size is not believed |
| Rows, 5,000 | Rows with something in them, below the heading row. The heading row is one more. Empty rows are skipped and not counted, wherever they are |
| Columns, 100 | Up to the last column with something in it. Empty columns after it do not count; an empty one between two others does |
| Filled cells, 250,000 | Cells with something in them, headings included. Spaces alone are empty |
| Text in a cell | 32,767 characters anywhere (Excel's own limit); shorter for each field that is kept (`LENGTHS`) |
| Imports at once, 1 | For each person, in every tab and on every device. A turn not renewed for three minutes has lapsed |

- **Sheets.** The first sheet a person can see is read. Hidden sheets are passed over. The others are not opened and count towards nothing; the page names the sheet it read.
- **Cells.** The value Excel last saved is read as text. A formula is never run, and one without a saved value is empty, as is an error such as `#REF!`. Macros, links to other files and pictures are never opened. A workbook with macros (`.xlsm`) or from before 2007 (`.xls`) is refused.
- **Changing a limit.** Change the number in `js/import-limits.js` and this table, then run `tests/import-sheet.test.mjs`. A longer field must fit the database: `limit_row` and `limit_size` (2.13), and 45,000 bytes for one member's answers together. A bigger number of rows must fit `limit_adds`. The owner agrees to it first.
- **A new import.** Write its plan and apply in its own file, give it a kind in `import_turn` with the permission it needs, and use the four shared functions. `tests/import-guard.test.mjs` fails otherwise.

### 2.16 External integrations and Edge Functions

- **Responsible for.** Everything that leaves for another service.
- **Today.** `playhq` is the only Edge Function and the only code that calls PlayHQ.
- **Reuse.** The database's answer: `ask_playhq` (0060). The function: `respond` (the order of one request), `makePhq` (time, tries, size), `checked` and `legacyMatches` (what was sent), `failure` and `logLine` (what is said), all in `supabase/functions/playhq/phq.js`. The app: `oneAtATime` and `staysIn` (`js/turns.js`), `mayFetch` (`js/fixtures.js`), `syncFixtures` (`js/rounds.js`).
- **Enforced by.** `ask_playhq`, asked with the **caller's** sign-in before the service key is used: admin of this association, the exact permission, `assoc_open`, `assoc_feature`, the turn, how often. No answer, or an error, is a no.
- **Pattern.** `index.ts` only connects things. Every rule sits in the plain `.js` file beside it, where tests can reach it.
- **Tests.** `tests/playhq-limits.test.mjs` (slow, down, busy, odd answers, the key), `tests/playhq-sync.test.mjs` (from PlayHQ to the saved rounds), `tests/playhq.test.mjs`, `tests/permissions.test.mjs` (the function as deployed), `tests/integration-guard.test.mjs`, `e2e/visual/playhq.spec.ts`, `PHQ-*`. PlayHQ is made up in all of them; no test calls the real one.
- **Avoid.** Using the service client before `ask_playhq`. Taking an address, path or header for the outside call from the request. Deciding a right in the function.
- **Known limits.** The turn covers updates from PlayHQ. Uploads and games added by hand have their own (one import for each person).

**Times** (`TIME` in `phq.js`): 10 seconds for one try, everything it sends included; 3 tries for a call, and 10 extra tries for a whole request; 45 seconds for the whole request, whatever happens. The app stops waiting at 60, so the reason always arrives first. PlayHQ asking for more than 5 seconds of patience ends it. The first grade that fails stops the others. Closing the page ends the calls. Only reading is ever tried again.

**How often** (table `playhq_limits`), counted for each person and for each association, never across associations:

| | One person a day | The association a day | The association in 10 minutes |
|---|---|---|---|
| `look`: the seasons, or a season's grades | 300 | 600 | 60 |
| `games`: every game of a season | 100 | 200 | 12 |
| `connect`: trying a key | 20 | 30 | 10 |

An association updates by itself twice a day, and an admin can pull to refresh every 2 minutes, so this is far above real use. The owner changes a number in the SQL editor, with no release: `update playhq_limits set assoc_day = 300 where kind = 'games';`. No row for a kind means refused.

**How much** (`SHAPE` in `phq.js`): 5 MB for an answer, 50 pages, 500 seasons, 300 grades in one, 1,000 games in a grade, 5,000 in a request (as an import), 200 characters for a name.

**What an odd answer does:**

| PlayHQ sends | Then |
|---|---|
| No answer, half an answer, too much, seasons or grades that aren't right, a grade missing from the answer, no games at all where there are some | Nothing is saved. The admin is told why |
| One game that can't be read, or the same game twice | The copy already here stays, and the admin is told how many. The rest comes in |
| One grade that can't be read | The same, for all its games |
| A game that is no longer there | Marked as gone, umpires kept, as before. It comes back with them if PlayHQ sends it again |

**One update at a time** for an association (`playhq_turns`), on any device. A turn not renewed for 3 minutes has lapsed. The season is marked unfinished until every round is saved, so an update cut off half way is done again at the next visit; games keep PlayHQ's ID, so none comes in twice. Rounds nothing changed in are not written. A game already in its round is saved without its umpires (`keep`, `save_games`), so nobody's allocation is undone. Switching association stops it.

**A new integration** (after EX-8, the owner's yes): its own function folder with `index.ts` and a plain `.js` file; its rows in the matrix; its own `ask_…` in the database, modelled on `ask_playhq`; its times and sizes as constants, how often in a table; every answer checked before use; tests with a made-up service. `tests/integration-guard.test.mjs` fails otherwise.

### 2.17 Secrets and environment configuration

- **Responsible for.** Keys staying where they belong.
- **Today.** Where each lives is in standards 15. The build writes `js/config.js` and refuses a key that is not public.
- **Reuse.** `isPublishableKey` and `pinProject` (`scripts/config-check.mjs`); `playhq_link_save` and `playhq_link_get` (Vault, server only).
- **Enforced by.** The build, Gitleaks, and `execute` rights on the Vault functions.
- **Pattern.** A secret an association gives us goes to Vault through a server-only function; the page is told only its last characters.
- **Tests.** `tests/config-check.test.mjs`; `security-scan.yml`; `PHQ-1`.
- **Avoid.** A secret in `association_settings`, `config`, a log or a workflow's output.
- **Known limits.** Some workflows use movable tags (backlog 8).

### 2.18 Feature entitlements and subscription enforcement

- **Responsible for.** What an association has switched on, and whether it may change anything.
- **Today.** `associations.plan` (`trial`, `active`, `suspended` or, for good, `closed`), invoices past their due day (`unpaid`, worked out from `invoices`, never stored) and feature flags (`feature_flags`, `association_flags`). Only the platform owner changes any of them; prices and invoices only in the SQL editor ([SUBSCRIPTIONS.md](../SUBSCRIPTIONS.md)).
- **Reuse.** `assoc_open(aid)` for every write. Flags: `mergeFlags` (`js/flags.js`), `hasFlag` (`js/player-umpire.js`), `playhqOn` (`js/fixtures.js`), `assoc_feature` (database, 0060), `platform_set_flag`.
- **Enforced by.** `assoc_open` in policies and functions; `guard_assoc` for the plan; `ask_playhq` for `playhq`. `player_umpire` only shows or hides a screen, and gives no right.
- **Pattern.** A flag that only shows a screen is read in the app. One that gives a right or costs money is also checked where the right is used.
- **Tests.** `SUB-1`, `SUB-2`, `PLT-1`, `PLU-1`; `tests/flags.test.mjs`, `lifecycle.sql`.
- **Avoid.** Reading `plan` in a new place.
- **Known limits.** There is no payment service: a payment counts once it is written down.

### 2.19 Data retention and deletion

- **Responsible for.** What is kept, for how long, and what never goes.
- **Today.** Appointments, reports, memberships and statistics are kept for good, and foreign keys refuse to lose an appointed member. The change history goes after 400 days; old usage counts only once the owner has switched that on (0091). A person is deleted and an association closed by functions that keep the cricket and the names on it ([LEAVING.md](../LEAVING.md)); each leaves one line with a number, the exact moment and random numbers (`lifecycle`). The owner's whole list, done again, makes a restored backup forget, whatever its day or hour. Supabase's own tables are not written to, but the account itself: files, sign-in logs and sessions are changed through Supabase's own pages.
- **Reuse.** `platform_delete_person`, `platform_close`, `platform_repeat_list`, `platform_files` (0092), `association_export` (0088); `assoc_day` for the day at a moment; `address_places` finds every place that holds an address, in tables made later too; `lifecycle_running` lets only such a run past a guard; `trim_audit_log`, `tidy_old_records`, `drop_lapsed_members`; Supabase's scheduler (`cron.schedule`), listed in `supabase/after-restore.sql`.
- **Enforced by.** `keep_association` (an association is never deleted), `guard_closed`, `keep_erased`, foreign keys, policies that allow no delete, nightly jobs.
- **Pattern.** A nightly job is a server-only function that takes each association on its own, and is also added to `after-restore.sql`.
- **Tests.** `supabase/tests/lifecycle.sh`; `AUD-2`, `REP-5` and `MEM-*` in `permissions.sql`; the Backup test; `tests/lifecycle-export.test.mjs`.
- **Avoid.** Deleting a row of `associations` or `people` to "close" or "remove" someone: it takes everything under it.
- **A new table** that holds an address, or something only for a while, is added to `erase_person` and `erase_association`. The tests fail when a made-up address is left anywhere.
- **Known limits.** Backlog 10 and 11.

### 2.20 Backup and disaster recovery

- **Responsible for.** Getting data back without bringing old rules back.
- **Today.** Nightly, encrypted, restored and compared by a workflow. Steps are in the README under "Backups".
- **Reuse.** `scripts/backup/` (`lib.sh`, `restore.sh`, `open.sh`), `supabase/after-restore.sql`, the `backup_reader` role.
- **Enforced by.** `backup.yml`, `backup-test.yml`, the owner's private key, and the environment `production-backup` (`main` only), which alone holds production's backup keys.
- **Pattern.** A migration that adds a job, a bucket or a role is checked by the Backup test before the merge.
- **Tests.** `scripts/backup/test.sh`.
- **Avoid.** Running old migrations after a restore.
- **Known limits.** A deleted person comes back with an old backup, until the owner's whole list is run again (`platform_repeat_list`, [LEAVING.md](../LEAVING.md), section 6).

## 3. Reuse table

**Layer:** *DB* database, *EF* Edge Function, *App* browser. Where it says "DB (App explains)", both are needed. Status: **Reusable** · **Partly** (existing, partly standardised) · **Several** (multiple implementations to bring together) · **Missing** · **Separate** (kept apart on purpose) · **N/A**.

| Responsibility | Use this | Where | When | Layer | Tests | Status |
|---|---|---|---|---|---|---|
| Who is signed in | `jwt_email()`; `S.user` | database; `js/app.js` | any rule about a person | DB | `AUT-*` | Reusable |
| Bot check | `captchaToken` | `js/captcha.js` | a form sent before sign-in | Supabase Auth | `captcha.test` | Reusable |
| Current association | `store.useOrg`, `A()`, `memberView` | `js/store-supabase.js` | every read and save | DB (App adds it) | `TEN-*`, `read-cache.test` | Reusable |
| Isolation | policy on `association_id` | each table's migration | every table | DB | `isolation.sql` | Reusable |
| Permission, one association | `officer_can`, `is_full_officer` | database | every admin write | DB | `permissions.sql` | Reusable |
| Permission, long lists | `officers_with`, `officer_assocs` | database (0054) | every admin read policy | DB | `permissions.sql` | Reusable |
| Permission on screen | `can`, `isFullAdmin`, `canOpen`, `pathPerm` | `js/perms.js` | every admin page and button | App only | `permissions.test` | Reusable |
| Permission not known | `getMyPerms` answers `[]` | `js/store-supabase.js` | start-up | App (DB refuses) | `permissions.test` | Reusable |
| Settings by permission | `guard_assoc_perms` | database (0054) | a new key in `config` | DB | `ASC-*` | Reusable |
| Membership status | the table in 2.10 | database; `js/logic.js` | any rule about members | DB (App explains) | `MEM-*` | Separate: each asks a different question |
| Association open | `assoc_open` | database | every write, and every request to another service | DB | `SUB-1`, `SUB-2`, `PHQ-3` | Reusable |
| Association unpaid | `unpaid` | database (0086) | only `assoc_open` and what a person is told | DB | `SUB-2` | Reusable |
| A person or an association leaves | `platform_delete_person`, `platform_close`, `platform_repeat_list` | database (0088, 0092) | by hand, in the SQL editor | DB | `lifecycle.sql`, `recovery.sh` | Reusable |
| An umpire pulls out while nothing else can be saved | `pull_out`, `free_place`; `pullOutOnly` | database (0090); `js/withdrawals.js` | while an invoice is unpaid | DB | `unpaid.sql`, `SUB-2` | Reusable |
| Which Terms apply | `legal_version`, `platform_terms`; `legalText` | database (0094); `js/legal.js` | any page that shows or asks about the Terms | DB (App shows) | `AUT-3`, `legal-version.test` | Reusable |
| Which meetings are for someone | `meeting_for_me` | database (0069) | anything that shows a meeting to a member or past member | DB | `MTG-2`, `MTG-8` | Reusable |
| Feature on | `assoc_feature` | database (0060) | a feature that gives a right or costs money | DB | `PHQ-3` | Reusable |
| Own record | `own_pid`, `(select jwt_email())` | database | a member's own rows | DB | `rls.sql` | Reusable |
| Who and when | `stamp_report`, `limit_mail` as models | database | a row that names its maker | DB | `rls.sql` | Reusable |
| Private details | `member_card`, `join_answers` | database | any screen with a person's details | DB | `PRO-*` | Reusable |
| Shape of input | constraints, `check_*` triggers | database | every column and JSON value | DB (App explains) | `rls.sql` | Reusable |
| Missing fields | `markFields`, `checkFields` | `js/ui.js` | every form | App only | screens | Reusable |
| Text on the page | `h()` | `js/ui.js` | all output | App | review | Reusable |
| Cleaning stored JSON | `cleanReport`, `customQuestions` | `js/reports.js`, `js/logic.js` | reading that shape | App | `bad-entries.test` | Reusable |
| Size | `limit_size(column, bytes)` | database | text or JSON that people write | DB | `rls.sql` | Reusable |
| Number a day | `limit_own_changes`, `limit_adds` | database (0037, 0059) | rows members, and admins, can add | DB | `rls.sql` | Reusable |
| Size of a whole row | `limit_row` (runs `limit_size`) | database (0059) | every table admins write | DB | `rls.sql` | Reusable |
| Round lock | `round_editable`, `guard_round_lock` | database (0040) | anything under a round | DB (App explains) | `FIX-5`, `ALC-6`, `round-lock.test` | Reusable |
| Report lock | `report_editable` | database (0040) | anything under a report | DB (App explains) | `REP-*` | Reusable |
| The association's day and clock | `assoc_today`, `assoc_zone`, `meeting_window`; `nowIn(orgZone(org))` | database (0058); `js/reports.js` | any rule with "today" or a time of day | DB (App explains) | `MTG-4`, `MEM-10`, `meetings.test` | Partly: the lock functions (R-7) |
| Recording changes | `write_audit` | database (0003) | a table admins change | DB | `AUD-*` | Reusable |
| Recording an action | `note_action`; for a download `store.recordExport`, for an email or copy `noteList` | database (0061, 0062) | something that changes no row | DB | `EXP-2`, `PLT-2` | Reusable |
| Plain refusals | `raise … using errcode`; `dataError`, `plainError`, `toast` | database; `js/errors.js`, `js/ui.js` | every refusal | DB, then App | `errors.test` | Reusable |
| Was a row really changed | `reach`, with `COUNT` | `js/store-supabase.js` | every update and delete; an upsert that may find it there already | App (the database counts) | `saves.test`, `failed-saves.spec` | Reusable |
| What happened, and what went wrong | `telemetry.begin`, `telemetry.step`; faults by themselves | `js/telemetry.js`, `log_usage` (0071) | a new flow: its names in `event_names`. [TELEMETRY.md](../TELEMETRY.md) | App, then DB | `telemetry.test`, `USE-*` | Reusable |
| One report's details | `support_report` | database (0071) | looking into a problem someone reported | DB | `FBK-3` | Reusable |
| Time limits on requests | `makeTimedFetch` | `js/store-supabase.js` | automatic for the store | App | `signout.test` | Reusable. PlayHQ's: `TIME`, `makePhq` |
| One at a time, in one association | `oneAtATime`, `staysIn` | `js/turns.js` | work that takes a while: an import, an update | App, then DB | `playhq-sync.test` | Reusable |
| Asking another service | `ask_playhq` as the model, `respond`, `makePhq` | 0060, `supabase/functions/playhq/phq.js` | an integration | DB, then the function | `playhq*.test`, `PHQ-*` | Reusable as a model |
| Clash with another's change | `merge3`, `GUARDED` | `js/merge.js`, `js/store-supabase.js` | records two people edit | App | `merge.test`, `read-cache.test` | Reusable |
| Saving onto what is stored now | `changeGames`, `changeSeason`, `rememberGrades`, `changeRecord`; a function as `saveOrg`'s or `saveSettings`' patch; `save_games_seen`, `save_season`, `save_association`, `change_round`, `save_settings`. A member or someone's answers: an update that names the values it started from | `js/safe-save.js`; database (0081, 0082) | games, dates, settings and rounds: never write back a copy a page read earlier. The app says what it started from, the database saves only if that is still stored | App, then DB (the saving person's own rights) | `safe-save.test`, `save-records.test`, `FIX-2`, `AVL-5`, `ALC-2`, `two-admins.spec`, `two-savers.spec` | Reusable |
| One form, one record | an id made by the form (`newId`), and a look when no answer came | `js/views-meetings.js`, `saveMeeting` | a form whose answer may get lost | App, then the record's own key | `save-records.test`, `meeting-once.spec` | Partly: meetings only |
| A last look before publishing | `publish_round`, `publishChecks` | database (0081); `js/logic.js` | publishing a round | DB | `ALC-4`, `publish-check.spec` | Partly: publishing only |
| Lists other people add to | `keepFresh`, `freshOnEntry`, `entered`; `store.refetch`, `store.fetchedAt` | `js/fresh.js`, `js/store-supabase.js` | a list that must show others' additions while the app is open | App | `fresh-lists.test`, `fresh-lists.spec` | Reusable |
| Several associations on one page | `together`, `memberView`; `patience`, `missedNote` | `js/store-supabase.js`, `js/views-reports.js` | a page that reads every association a person is in: one question for all, taken apart by association; one that does not answer holds up none and is named | DB (row rules), then the app | `several-associations.test`, `offline.spec` | Reusable |
| Shared reads | `CACHED` | `js/store-supabase.js` | a read several pages share | App | `read-cache.test` | Reusable |
| Offline copy | `sw.js`, `clearOfflineData` | `sw.js`, `js/install.js` | automatic for reads | App | `sw-data.test` | Reusable |
| Browser storage | a key in the file that uses it, and its row in the inventory | [BROWSER-STORAGE.md](BROWSER-STORAGE.md) | choices and drafts | App | `browser-storage.test` | Reusable |
| Spreadsheet in | `readSheet`, `tooLong`, `oneImport`, `import_turn` | `js/import-sheet.js`, `js/import-limits.js`, 0059 | every import | App, then DB | `import*.test`, `EXP-1` | Reusable |
| Spreadsheet out | `csvOf`, `downloadCsv` | `js/reports.js`, `js/ui.js` | an export | App | `EXP-2` | Reusable |
| Picture upload | `js/org-logo.js` and the bucket's policies | also `0024` | an upload | Storage policy | `org-logo.test` | Reusable |
| Outside service | the check order in `playhq` | `supabase/functions/playhq/` | a new Edge Function | EF | `playhq.test` | Reusable |
| Features | `mergeFlags`, `hasFlag` | `js/flags.js` | a switchable feature | App; EF or DB if it gives a right | `flags.test`, `PLU-1` | Reusable |
| Unpaid subscription | – | – | with payments | DB | – | Missing (section 5) |
| Second sign-in step | – | – | not built, the owner's decision | DB | – | Missing (section 5) |
| Delete a person, close an association | – | – | section 5 | DB, server only | – | Missing (section 5) |
| Payment card data | – | – | none is held | – | – | N/A |

**Agreed exceptions: separate on purpose**

| What | Why it stays |
|---|---|
| Rules exist in the app *and* the database | The app explains, the database decides. `coverage.mjs` checks the database, and marks what only the app keeps |
| Several membership checks | Each answers a different question (2.10). One with options would be easier to misuse |
| `mem_insert` and `mem_delete` spell out every flag | They say what a new or removable row looks like, not what status someone has |
| `feedback_limit`, `limit_mail` and `limit_own_changes` count separately | Different tables, clocks and messages. Three short functions are clearer than one with settings |
| `remove_report` adds its reason to `audit_log` itself | The trigger has the row and the function the reason; both are needed (AL-2) |
| Who the actor is: `audit_actor` for the history, `jwt_email` for rights | One names the server and the SQL editor, which have no rights of a person |
| The demo store (`js/store-demo.js`) enforces nothing | It holds made-up data in one browser |
| `addDays` and `weekOf` exist in `js/reports.js` and `js/rounds.js` | Same answers, no rule depends on the difference, and rounds and reports count weeks in their own way |

## 4. Improvement roadmap

Order agreed by the owner on 26 December 2026: batches 1 to 5 (R-1 to R-6, R-8, R-9) are done. A second sign-in step for admins is not built (owner, 26 December 2026). The rest waits for a change nearby. **Size:** S one or two files, M several files or a migration that replaces guards, L a feature. **P0** before commercial launch · **P1** important · **P2** easier upkeep · **P3** optional.

### R-1 One time zone for each association · Done (0058)

`assoc_zone(aid)` answers "which zone"; `assoc_today` and `meeting_window` use it, and `orgZone` in the app gives the same answer (none chosen, or unknown: Sydney, never the device's). Before, a meeting's window was always on Sydney time. Tested for five zones, both clock changes and both edges in `rls.sql`, and on devices in four zones in `tests/meetings.test.mjs`.

### R-2 Plain words for every refusal · Done

`js/errors.js` sorts an error into sign-in, permission, validation, connection, our own sentence, or unexpected, and words it. The store uses it for every answer (`dataError`), `toast` and `busy` for whatever reaches a person. The original stays on the error (`detail`) for the console. A test reads every sentence raised in the migrations, so none can be mistaken for Postgres's own.

### R-3 One guarded way to read a spreadsheet · Done (0059)

`js/import-sheet.js` reads every import within the limits in `js/import-limits.js` (2.15). With it, 0059 gives what admins write a size and a daily number (2.13), and lets each person run one import at a time.

### R-4 One answer to "may this association change anything?" · Done (0060)

The PlayHQ function asks the database one question (`ask_playhq`), which uses `is_officer`, `officer_can`, `is_full_officer`, `assoc_open` and `assoc_feature`. The function no longer reads `plan` or the feature itself, so the unpaid rule (SUB-2) is added in one place.

### R-5 A list of what is kept in the browser · Done

[BROWSER-STORAGE.md](BROWSER-STORAGE.md), kept true by `tests/browser-storage.test.mjs`.

### R-6 A time limit on calls to PlayHQ · Done

`TIME` and `makePhq` in `supabase/functions/playhq/phq.js` (2.16).

### R-7 The association's day everywhere · P2 · M

- **Now.** *Database:* `round_editable`, `report_editable` and `keep_locks` each repeat the zone, and the last two the due-days rule. *App:* locks use the association's day (`nowIn(orgZone(org))`); about 20 other places use the device's (`todayLocal()`).
- **Instead.** *Database:* use `assoc_zone` and one `report_due_days(aid)` the next time these functions are changed for another reason. *App:* go through the 20 and change only those that repeat a database rule, such as availability and pull-outs.
- **Benefit.** Someone travelling sees the same day the database uses.
- **Affects.** One migration that replaces lock functions; `js/views-umpire.js`, `js/withdrawals.js`, `js/added-dates.js`.
- **Risk.** Medium: these functions hold the locks. Not worth a release of its own.
- **Protected by.** `FIX-*`, `ALC-*`, `REP-*`, `AVL-*`, `tests/round-lock.test.mjs`.

### R-8 One way to record an action · P1 · M · done (batch 5, 0061)

- **Was.** Two functions wrote to `audit_log` by hand. Attendance and allocation downloads, feature switches, imports and Oxley Tech's reading were not recorded.
- **Now.** `note_action` for all of them, `write_audit` with only what changed. [AUDIT-LOGGING.md](AUDIT-LOGGING.md).
- **Protected by.** `AUD-*`, `EXP-2`, `PLT-2`, `tests/audit.test.mjs`.

### R-9 Keep this document true · Done

`tests/architecture-doc.test.mjs` looks up every file, function, rule and backlog number named in sections 1 to 3 and 6, and in the reuse rules of `CLAUDE.md`. It asks nothing about code that is not named.

### R-10 Small repeats · P3 · with the next change nearby

`invitedMembers` (`js/meetings.js`) checks membership flags itself: give the check a name beside `membershipOf`. About 15 places lower-case an email by hand: use `emailKey`. `guard` in `js/views-admin.js` repeats part of `busy`. None changes what anyone may do.

### Looked at and not recommended

| Idea | Why not |
|---|---|
| Merge the membership checks into one | They differ on purpose; a mistake would open or shut access for many people at once |
| Generate the policies from the matrix | The tests already compare the two. A generator would be one more thing to trust |
| A shared "rate limit" service | Triggers do it with no cost and no new part |
| Move all storage keys into one module | The inventory's test gives the safety without touching 13 files |
| Rewrite older functions to an empty path now | Backlog 7: no way to use it is known, and each rewrite risks a guard |

## 5. Where the unbuilt parts belong

None of these is built here. This says where each one goes, so it joins what exists.

| | Belongs in | Uses | Must not |
|---|---|---|---|
| **Oxley Tech looking at data** (PLT-2, backlog 12) | `owner_access` (0061), asked before looking | later, if a support screen is built: definer functions that ask `owner_reads` before they answer | be added to this public repository |
| **Email to an association** (NOT-2) | `mail_pull_out` (a trigger on a pull-out), `mail_queue`, `send_pull_out_emails` every minute, 5 at a time, Resend; `stop_pull_out_mail`, `stamp_publication`, `stamp_pull_out` | the umpire's name and the games, to the one address a Full Admin set; the key in the Vault. No number a day: what limits it is one email for each game and day of a publication | be written by the app, sent without the owner's three switches, dropped because of how many there are, or sent once its game is over. Sign-in codes share the account and its quota ([PULL-OUT-EMAIL.md](../PULL-OUT-EMAIL.md), section 5) |
| **Email to members** (NOT-3) | The admin's own mail program | addresses the admin may already see (`MEM-11`, `PRO-4`) | become a mail service without the owner's yes (EX-8) and a limit like `limit_mail` |
| **Second sign-in step for admins** (backlog 3) | Inside `my_officers()` and `is_platform_admin()` | Supabase's authenticator apps; `aal2` in the token. Every admin right already passes through these two, so no policy changes | be only a screen. Lock out an association whose only Full Admin lost their phone: decide the way back in first. Leave the app unable to tell "needs a second step" from "not an admin" |

## 6. Building a new feature

1. **Matrix.** Add its rows (who, in which states). UNDEFINED means refused: ask the owner.
2. **Reuse table.** Find a part for each responsibility. None fits? Say why before writing a new one, and add it here in the same change.
3. **Database.** Table, rights, policies (`officers_with` to read, `officer_can … and assoc_open` to write), guards, limits.
   **Change history:** `write_audit` on the table, `note_action` for an action that changes no row, or a line in AUDIT-LOGGING.md, section 3, saying why not.
4. **Tests.** Allowed and refused, then `coverage.mjs --write`.
5. **Store.** One method for each read or action in `js/store-supabase.js`, and in `js/store-demo.js`. Shared reads go in `CACHED`.
6. **Page.** `pathPerm` for the address, `can` for buttons, `h`, `busy`, `markFields`.
7. **Check** section 20 of the standards.
