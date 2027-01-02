# Security standards

How Square Ump is built so that security faults are prevented while the code is written, not found afterwards.

**How to use it.** `CLAUDE.md` has the short rules that always apply and says which sections here to read for each kind of change. Read those sections before writing code, not the whole file. To list the sections: `grep -n '^## ' docs/security/SECURITY-STANDARDS.md`.

**What to build with.** The parts that already keep these rules, and how to reuse them: [SECURITY-ARCHITECTURE.md](SECURITY-ARCHITECTURE.md).

**Words.** *Must*: no change ships without it, unless the owner agrees and it is written in [Exceptions and gaps](#exceptions-and-gaps). *Should*: do it unless there is a stated reason. Rules have ids (`DB-3`) so commits and reviews can name them.

**This repository is public.** Never write an unfixed weakness, a real person's data or a secret here, in a commit message or in a workflow's output. Tell the owner directly.

**Reference standards**
- [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0), Level 2. "ASVS V8.2" is a section of that version; 4.x numbers mean something else.
- [OWASP Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)
- Supabase: [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security), [database functions](https://supabase.com/docs/guides/database/functions)

These are the yardstick, not a certificate: Square Ump has not been formally verified against ASVS.

## What went wrong before

The security scan of 25 December 2026 reported 79 findings. Grouped by root cause, they are what these rules are written to prevent:

| Root cause | Findings | The question that would have caught it | Sections |
|---|---|---|---|
| The browser's word was taken for who, which, when or what state | 11 | Which of these values could the sender have made up? | 6 |
| A suspension, lock, status or publish step was enforced on one route only | 12 | What are *all* the ways to change or read this, and the facts it is worked out from? | 4, 5, 6 |
| One badly shaped entry broke a page or a nightly job for others | 11 | What happens when this row is nonsense? | 7, 8 |
| A limited admin could do or read more than their permission | 10 | Which permission, checked by which rule? | 5 |
| Sign-in, sign-out, offline copy or browser window handling | 9 | What is left on the device, and who can start this? | 9, 11 |
| One association could reach or affect another | 8 | Does the old row *and* the new row belong to the caller's association? | 3 |
| One account could write without limit | 7 | How big, how many, and does a bulk insert count? | 12 |
| Private details sat on a row that many people read | 5 | Who can read every column of this row? | 4, 10 |
| Backup, restore or operations | 4 | Is the server verified, and does a restore bring old rules back? | 15, 17 |
| A change was not logged | 1 | Would the history show who did it? | 16 |
| An export could run as a formula | 1 | What does the program opening this file do with it? | 13 |

The pattern behind most of them: the screen enforced the rule and the database did not, or did so on only one of several routes.

## 1. Secure by design

**The people to design for.** Signed-in accounts are easy to get, so treat them as untrusted: anyone can sign in, ask to join an association and call the database directly with their own session. Consider each of: a signed-out visitor; a signed-in stranger; someone waiting, declined, suspended or former; a member; an admin with limited permissions; an admin of *another* association; a Full Admin acting badly; someone holding a shared phone.

**Where trust ends**

| Part | Trusted to enforce rules? |
|---|---|
| Browser code (`js/`), service worker, local storage, URL, form values | Never |
| Postgres: grants, row-level security, triggers, functions (`supabase/migrations`) | **Yes. This is the security boundary** |
| `playhq` Edge Function (holds the service key, which skips row-level security) | Yes, so it checks everything itself |
| `functions/_middleware.js` (Cloudflare) | Reads public details only; decides nothing |
| PlayHQ answers, uploaded files, pasted sheets | Never |

- **SD-1** Before building a feature that stores, shares or changes data, answer in the plan or the migration's opening comment: who may read, add, change and delete it; in which states; what it is worked out from; how much one person can write; what is private in it.
- **SD-2** Put the rule in the lowest layer that can hold it: constraint, then policy, then trigger, then function. The app repeats it only to explain and to hide what will not work.
- **SD-3** Prefer no feature, column or endpoint to one that needs a special case. Removing a feature removes its policies, functions, grants and tests.
- **SD-4** Fix a fault by its root cause: look for the same pattern everywhere else before closing it.

*ASVS V2.1, V8.1, V15.1*

## 2. Deny by default

- **DD-1** Nothing is readable, writable or callable until a rule names who may. An unknown role, state, flag or action is refused.
- **DD-2** Compare with the allowed values, not the forbidden ones: `plan in ('trial','active')`, never `plan <> 'suspended'`. A new status must start with no access.
- **DD-3** Treat null and missing on purpose: `coalesce(x, false)`, `is distinct from`. In a trigger, `if new.a <> old.a` is skipped when either is null.
- **DD-4** When a check cannot be made (an error, a read that failed), refuse. A flag that could not be read is off.
- **DD-5** An empty identity matches nobody. `jwt_email()` returns `''` for a session that does not count, so no rule may treat `''` or null as "anyone".

*ASVS V8.2, V8.3*

## 3. Multi-tenant isolation

An association is the tenant. All of them share one database and one deployment; `association_id` separates them. An umpire has one login across associations, so belonging to one says nothing about another.

- **MT-1** Every table holding an association's data has `association_id text not null` with a foreign key, and it is part of the primary key and of every foreign key to another association's-data table. Ids like `g1` are only unique within an association.
- **MT-2** An `association_id` or `aid` sent by the app is a *question*, never proof. The rule checks the caller's current standing there: `is_officer(aid)`, `officer_can(aid, …)`, `is_approved_member(aid)`.
- **MT-3** `association_id` never changes on an existing row. An update rule checks the old row and the new one: `using` covers the old, `with check` the new, and triggers check both.
- **MT-4** Every join between association tables matches on `association_id` as well as the id.
- **MT-5** A read across associations is a named function that returns the few columns needed (`association_cards`, `membership_lines`, `association_site`). Never widen a table's policy for it.
- **MT-6** A helper that answers yes or no also leaks. If signed-in people may call it, it answers only someone entitled to know (as `appointed_to` and `round_published` now do), or its execute right is taken away.
- **MT-7** One association's bad setting, file or row never stops another's page or a nightly job (see 8).
- **MT-8** Keys for anything kept in memory, in the service worker or in storage include the person and, where it applies, the association: `keyOf` in `js/store-supabase.js`, `dataKey` in `sw.js`, `<association id>/<file>` in the logo bucket.
- **MT-9** Platform-owner actions (`platform_*` functions, plan, flags) are never callable from the app.

*ASVS V8.4; Multi-Tenant Cheat Sheet: tenant context, IDOR prevention, cache and storage isolation*

## 4. Supabase database security and RLS

**Every new table**
- **DB-1** In the migration that creates it: `enable` and `force row level security`; `revoke all … from anon, authenticated`; then grant only the verbs and, where it helps, only the columns the app uses.
- **DB-2** One policy per verb, each `to authenticated` (or `to anon` on purpose). No `for all` when read and write differ. Insert has `with check`; update has both `using` and `with check`.
- **DB-3** A policy decides *rows*. What a person may change *within* a row needs a guard trigger or a column grant. What they may *read* within a row needs another table: a policy cannot hide a column. Keep admin-only or private values beside the row, as `game_notes`, `member_answers`, `meeting_links` and `invite_details` do.
- **DB-4** Add the table to `write_audit()` (16), size limits (12) and the tests (19).

**Functions**
- **DB-5** `security invoker` unless it must read past the caller's rights. A `security definer` function checks the caller on its first lines, names what it returns, and pins its path. New ones use `set search_path = ''` and full names (`public.games`); older ones that pin `public` are fine until next changed.
- **DB-6** After every new function: `revoke execute on function f(args) from public, anon, authenticated;` then grant to who needs it. Do this each time: Postgres gives `public` the right to run a new function, and the `alter default privileges in schema public revoke …` in 0017 does not stop that, because a per-schema default can only add rights.
- **DB-7** A policy's own helpers need execute for `authenticated`, which makes them callable from outside: MT-6 applies.
- **DB-8** Dynamic SQL uses `format()` with `%I` and `%L`. No text from a person is ever joined into SQL.
- **DB-9** Views use `security_invoker = true`.

**Triggers**
- **DB-10** `create or replace` of a guard starts from its *latest* definition (`grep -n "function guard_membership" supabase/migrations/*`, take the last). Copying an older one silently removes later rules.
- **DB-11** A guard on a rule covers insert, update *and* delete, and rows arriving from or leaving for another parent (round, game, person).
- **DB-12** A row trigger sees rows added earlier by the same statement; a policy's count does not. Limits on how many therefore live in triggers.

**Migrations**
- **DB-13** One new numbered file; never edit one that has run ([DATABASE-MIGRATIONS.md](../DATABASE-MIGRATIONS.md) has the steps, and the one exception). Safe to run twice. Its opening comment says what it does and when to run it against the app's release.
- **DB-14** The app that is live must keep working. Tightening that the old app would break comes in two files: first add the new way, then, after the merge, remove the old (0041 and 0042; 0043 and 0044).
- **DB-15** A migration that adds a nightly job or a storage rule also adds it to `supabase/after-restore.sql`.
- **DB-16** A new table that holds a person's address or private words, or something an association keeps, is also handled in `erase_person` and `erase_association` (0092), and gets a made-up row in `lifecycle-data.sql`. Never `delete from associations` or `people`.
- **DB-18** Supabase's own tables (`auth`, `storage`, `net`, `cron`, `vault`) are written to only in a way Supabase documents: an account deleted from `auth.users`, a bucket and its policies, `cron.schedule`, `vault.create_secret`. A file is deleted, moved or given to somebody else through Storage, never in SQL: the file would stay behind, or its account could not be deleted. One exception, built to do no harm if it stops working: an email that is still in the database's outbox is taken back (`take_back_request`).
- **DB-16** The owner runs every production migration. Claude gives the file and the order, and never runs it there.

**Speed is part of security here**
- **DB-17** A rule that does not depend on the row is wrapped, so it is worked out once: `(select is_platform_admin())`, `(select jwt_email())`. Columns a policy filters on are indexed. A slow policy lets any account keep the database busy (0019).

*ASVS V1.2, V8.2, V13.2*

## 5. Role-based access control

| Who | Decided by | May |
|---|---|---|
| Platform owner | `is_platform_admin()` | plan, flags, new associations |
| Full Admin | `is_full_officer(aid)` (`perms` is null) | everything in their association |
| Limited admin | `officer_can(aid, '<permission>')` | only what is ticked |
| Member | `is_approved_member(aid)` | fixtures, published rounds, own availability, own reports |
| Waiting, suspended, declined, former | own rows only | what was theirs: own membership, own past games |
| Signed in elsewhere | nothing here | an association's public card |
| Signed out | `association_site()` only | the public page |

Permissions: `allocate`, `publish` (counts only with `allocate`), `availability`, `members`, `reports`, `meetings` (`js/perms.js`, `officer_can`).

The business rules, row by row, are in [PERMISSION-MATRIX.md](PERMISSION-MATRIX.md). This table is only the short form; where they differ, the matrix is right.

- **AC-1** Name the exact permission. `is_officer()` means "any admin, however limited" and is almost never the right test for private or changing data.
- **AC-2** `in_assoc()` and `is_member()` include people who are only waiting. Use `is_approved_member()` when you mean a member.
- **AC-3** Reading counts too: a permission to call meetings is not a permission to read availability, join answers or pull-outs.
- **AC-4** Every write also requires `assoc_open(aid)`, deletes, storage and Edge Functions included. A suspended association is read-only everywhere.
- **AC-5** Nobody decides about themselves: approve, change permissions, lift a suspension, renew, or delete a decision about their own membership. One admin always remains.
- **AC-6** Settings live in one `config` value, so a guard lists what each permission may change (`guard_assoc_perms`) and refuses every other key. A new setting is Full Admin only until it is added there.
- **AC-7** A new permission, role or status is added in the same change to the matrix, the database function, `js/perms.js`, every policy it touches and the tests. List those policies first: `grep -n "officer_can\|is_approved_member" supabase/migrations/*`.

*ASVS V8.1.2, V8.2, V8.3*

## 6. Data ownership and integrity

- **DI-1** Who, when and whose come from the database: `jwt_email()`, `now()`, the row's own columns. If the app sends them, a trigger overwrites them (as `stamp_report` and `limit_mail` do).
- **DI-2** A fact is stored once. If JSON repeats a column (an email inside `data`), the column wins when read (`js/supabase-map.js`), and the copy should not be stored.
- **DI-3** An admin's browser runs with an admin's rights. When it applies something a member sent (a pull-out, a chosen game, an imported answer), each part is checked first: does the id belong to them, is the group open to them, is the target theirs to change? Better, do it in a database function.
- **DI-4** Something a member adds never reuses an existing id and never overwrites a row it did not make.
- **DI-5** A lock covers every route: the row, its parent, moving it in or out, deleting it, and changing the *dates or settings the lock is worked out from*. Once passed, a lock's day is written down (0040).
- **DI-6** Publishing is a copy. Members read the published copy, never the working board.
- **DI-7** Match people by verified email. A typed name is a suggestion that an admin confirms for that row, never a match on its own.
- **DI-8** Changes that belong together happen in one database function, so half is never saved (`save_games`). Checks followed by a write that two people could race take a lock or rely on a unique constraint.
- **DI-9** Appointments, match reports, memberships and statistics are kept for good. No feature or clean-up removes them; only the audit log is trimmed.
- **DI-10** When a name, status or membership changes, find every copy of it (`spread_name`) and every rule that depends on it.
- **DI-11** A value several admins change parts of (the association's settings) is saved through one function that takes the saves in order and starts from what is stored at that moment (`saveOrg`, `js/store-supabase.js`). Never from the copy the page opened with.

*ASVS V2.3, V8.2, V15.4*

## 7. Input validation

The database refuses bad data; the app explains it. Forms mark every missing or wrong field in red at once.

- **IV-1** Every stored value has a type, a shape, a length and, where it has one, a set of allowed values. Use constraints for columns and a check trigger for JSON (`check_association`, `check_report`, `pull_out_ok`, `joining_ok`).
- **IV-2** For JSON, check the type of each part you will read before using it. Never cast unchecked text to boolean, number or date inside a policy, or a list everyone reads: one bad value fails the whole read. Compare as text or use a safe helper (`joining_open`, `safe_zone`).
- **IV-3** Check only what this save changes, so an old odd value never blocks an unrelated edit.
- **IV-4** Ids made in the browser follow a strict pattern and cannot be a word JavaScript objects already use (`constructor`, `__proto__`). Look up by outside keys in a `Map`, `Object.create(null)` or with `Object.hasOwn`.
- **IV-5** Never write along a path from data without refusing `__proto__`, `prototype` and `constructor` (`js/merge.js`).
- **IV-6** Text reaches the page through `h()` (textContent). `innerHTML` is only for fixed markup in the source or a generated picture such as the check-in QR code.
- **IV-7** A link from data must be `https:` (`mailto:` or `tel:` where meant). A path to go to after sign-in must be one of the app's own paths, read with `new URL(path, location.origin)` and compared by origin: `//evil.example` starts with `/` too.
- **IV-8** Text put in HTML by the server or an email is escaped there (`html_text`, HTMLRewriter's `setInnerContent`, `\u003c` in JSON-LD).
- **IV-9** A message to a person is short and plain (`js/errors.js`). It never shows SQL, a stack trace or another person's data.

*ASVS V1.2, V1.3, V2.2, V3.2*

## 8. Application resilience

- **RE-1** One bad row never breaks a list. Convert each row on its own, skip or empty the odd part, show the rest and log a warning.
- **RE-2** A queue is worked item by item. One that fails or is refused (a locked round) does not stop the next, and does not come back forever.
- **RE-3** A nightly job handles each association on its own, so one failure is recorded and the others still run.
- **RE-4** Reads that a page can live without are caught separately, so the main content still shows.
- **RE-5** Every request to another service has a time limit and a plain failure message. A retry has a maximum, and repeats only what is safe to do twice.
- **RE-6** Failing safe beats failing open: when unsure whether something saved, say so. Never show success before the database has answered.
- **RE-7** Try it with nonsense: an empty object, a wrong type, a missing parent, a locked round, no signal.

*ASVS V2.3, V16.5*

## 9. Authentication and session management

People sign in with a code sent by email (behind Cloudflare Turnstile) or with Google. There are no passwords.

- **AU-1** Identity is the verified email in the token, read only through `jwt_email()`. It ignores a session made with a password, except the automated test accounts ending `@thirdumpire.test`.
- **AU-2** Never use `user_metadata` for a decision: people can change their own.
- **AU-3** Password sign-in stays off in the production build. Turnstile stays on in production.
- **AU-4** The shared cookie keeps `__Secure-`, `Secure`, `SameSite=Lax`, and a name of its own for each environment. JavaScript must be able to read it, so a script injected on any squareump.com.au address could take the sign-in: never run anything but Square Ump there, and remove unused DNS records.
- **AU-5** Sign-out means all of it: the server session, the shared cookie, this address's copy, the main address's copy and the offline data, including when the server cannot be reached (`js/shared-login.js`, `js/pre.js`).
- **AU-6** Every way a session can end (expired, revoked, signed out elsewhere, someone else signs in) clears the previous person's data.
- **AU-7** An action never happens because a link was opened. Links show a page; a press does the action. Anything remembered across sign-in is only a path, and is used once.
- **AU-8** Rights are read from the database on each request, never kept in the token, so removing an admin works at once.
- **AU-9** Return addresses for sign-in are listed exactly in Supabase. The `*.squareump.com.au` entry relies on AU-4.

*ASVS V3.3, V6.3, V6.6, V6.8, V7.2, V7.4, V10.5*

## 10. Privacy and personal information protection

| Kind | Examples | Seen by |
|---|---|---|
| Public | association name, logo, contact and office bearers it chose to publish | anyone |
| Association | fixtures, names on a published round | its members |
| Contact | email, mobile, accreditation | the person; admins whose permission needs it (`member_card`) |
| Private | date of birth, address, join answers | the person; Full Admins and Members admins, once the person shares |
| Secret | PlayHQ keys, check-in keys, service keys | the server only |

- **PR-1** Collect only what a feature uses, and say why on the form.
- **PR-2** Sharing starts with the person. Someone added by an admin sees an invitation; until they accept, the association sees only what it entered itself.
- **PR-3** Only associations the person belongs to see their details. When it ends, access ends.
- **PR-4** Send the fewest columns. Never read a private field "in case", and never leave it to the page to hide it.
- **PR-5** An email address is personal: never in a published copy, a member-readable row, a URL, a file name or a log.
- **PR-6** Some umpires are under 18. Date of birth is Private, is never shown in lists, and ages are not shown to other umpires.
- **PR-7** Raw imported answers are not kept (a fingerprint is).
- **PR-8** Tests, mockups, screenshots, demo and staging use made-up people. Real data never leaves production, except in the encrypted backup.
- **PR-9** A new kind of data, reader, outside service or keeping time is checked against the Privacy Policy (`js/legal.js`). If they disagree, stop and tell the owner.

*ASVS V8.1.2, V14.1, V14.2*

## 11. Offline storage and PWA security

- **PW-1** Database answers are saved only by `sw.js`, under the person who asked, in the `tu-data-` store. Only reads are saved, never sign-in or writes.
- **PW-2** An answer that arrives after sign-out is not saved (`clears`). Keep that when changing `fresh()`.
- **PW-3** Each address (www, an association's own) has separate storage. Clearing one does not clear another; handle each.
- **PW-4** Everything kept in the browser has a row in [BROWSER-STORAGE.md](BROWSER-STORAGE.md); a test compares it with the code. Nothing private goes in `localStorage`, `sessionStorage`, a URL or the history state. Any new key that names a person is removed in `clearOfflineData()`.
- **PW-5** Think of a shared phone: after sign-out, Back, offline mode and the next person show nothing of the last.
- **PW-6** Offline rights can be out of date, so nothing is *saved* on the strength of them. The database decides when the phone is back.
- **PW-7** Code is taken only when it matches this build's fingerprint (`SUMS`). Do not weaken that check to fix an update problem.
- **PW-8** The headers in `_headers` stay strict: no `unsafe-inline` or `unsafe-eval` for scripts, no new outside host without a reason written beside it, `frame-ancestors 'none'`.
- **PW-9** A new window for an outside site gets `noopener` (or `win.opener = null` when it must be opened first).

*ASVS V3.4, V3.5, V14.3*

## 12. Resource consumption and cost protection

One account must not be able to fill the shared database, use up a quota or run up a bill.

- **RC-1** Every text, list and JSON column people can write has a size limit in the database: `limit_size(column, bytes)`, or `limit_row` for a whole row that admins write. A limit never touches what is stored, and a row that is already larger can be saved if it does not grow.
- **RC-2** Anything a person can add many of has a limit per person per day, counted in a trigger with a lock where requests can run side by side, so bulk inserts count. The time and the person are the database's own. Admins have high limits of their own (`limit_adds`).
- **RC-3** Limits sit far above real use, measured on staging or by a count the owner runs. Never cap an association's *total*: it must not get stuck.
- **RC-4** The key people choose is limited too. A free-text key, version or date allows endless rows: check it against a list (`real_season`, `terms_versions`).
- **RC-5** Remember the copies: an audited row is stored up to twice more for each change.
- **RC-6** Lists have a limit, a date range or ids. No request reads a whole table (see the speed rules in `CLAUDE.md`).
- **RC-7** Email, Edge Function calls, PlayHQ calls and storage each have a limit, and answers that can be shared are kept for a while.
- **RC-8** The message says what happened and what to do ("Too many changes today. Try again tomorrow.").

*ASVS V2.4, V4.1, V15.2*

## 13. File uploads, imports and exports

- **FI-1** Uploads: the bucket sets the size and types; the policy checks the folder (association), the permission, `assoc_open` and the name's pattern. The app redraws a picture before sending it, which drops hidden data. SVG is never accepted.
- **FI-2** A stored file is never changed: a new version has a new name.
- **FI-3** Every import, now and later, is read with `readSheet`, checked with `tooLong` and saved inside `oneImport` (`js/import-sheet.js`); `tests/import-guard.test.mjs` fails otherwise. They hold the agreed limits on size, unzipped size, rows, columns, cells and text ([SECURITY-ARCHITECTURE.md](SECURITY-ARCHITECTURE.md), 2.15), run nothing in the file, and send nothing raw. Treat every cell as untrusted text.
- **FI-4** An import always shows what will change before anything is written. Anything doubtful starts unticked, with the reason.
- **FI-5** An import never overwrites what a person entered themselves, unless the admin ticks that row.
- **FI-6** Exports: every cell goes through `csvOf` (`js/reports.js`), which stops formulas and quotes line breaks. Never build a CSV by hand.
- **FI-7** An export holds only what that admin may see on screen, with a plain file name.

*ASVS V1.2, V5.1, V5.2, V5.3, V5.4*

## 14. External integrations and APIs

- **EX-1** An Edge Function that uses the service key skips row-level security. Before it does, it asks the database one question with the caller's own sign-in (`ask_playhq` is the model): signed in, admin of *this* association, the exact permission, `assoc_open`, the feature, how often. An error or no answer is a no. The function itself decides none of these.
- **EX-2** The action is one of a fixed list. No address, path or header for the outside call comes from the request.
- **EX-3** An outside answer is not trusted: shape, types, IDs, dates, lengths and how many are checked before it is used, and it is shown as text. One that is not whole changes nothing. One bad entry is left as it is here, and said. Never saved cut short: it would look like things taken away.
- **EX-4** Each association uses its own PlayHQ key. There is no shared fallback. PlayHQ stays behind its feature flag, off by default.
- **EX-5** Removing a connection always works, even when the feature is off or the association is suspended.
- **EX-6** Errors tell the person what to do. The log has the technical part, without keys, tokens or personal details.
- **EX-7** Connections verify the other side's certificate. Never `sslmode=require` alone, `-k` or `rejectUnauthorized: false`.
- **EX-8** A new outside service needs the owner's yes: what it receives, where it is, what it costs, and whether the Privacy Policy covers it.
- **EX-9** Every outside call has an end: a time for each try, a time for the whole request that is shorter than the app waits, a few tries, and only for reading. A failure stops the rest. Redirects are not followed, so the key goes nowhere else.
- **EX-10** Every kind of request has a limit for a person and for an association, kept in a table. The heavy work runs once at a time (`oneAtATime`), gives its turn back or lets it lapse, and can be done again from the start with the same result.

*ASVS V4.1, V12.2, V12.3, V13.2, V15.3*

## 15. Secrets and configuration management

| Where | What |
|---|---|
| Public by design (in the code) | Supabase address, publishable key, Turnstile site key |
| Supabase Vault | associations' PlayHQ keys, email service key |
| Edge Function secrets | service key |
| GitHub Actions secrets | staging test passwords, staging's backup password |
| GitHub environment `production-backup` (`main` only) | production's backup password and storage keys; its public key, account, bucket and monitor address |
| The owner only | the key that opens backups, production dashboards |

- **SE-1** No secret in the repository, a page, a log, a chat or a screenshot. Claude never asks for, types or reads one; the owner enters it.
- **SE-2** The build refuses any Supabase key that is not public (`scripts/config-check.mjs`). Gitleaks reads the whole history on every push. An allow-list entry needs the reason beside it.
- **SE-3** A leaked secret is replaced first, then removed. Deleting the commit is not enough.
- **SE-4** Production, staging and dev have separate keys, cookies and names. Staging and dev share one database, so nothing on dev is private from staging.
- **SE-5** Temporary passwords are random for each run, never fixed in a script.
- **SE-6** Each account gets the least it needs: `backup_reader` only reads, workflows set `permissions:`, checkouts that do not push use `persist-credentials: false`.
- **SE-7** A setting made in a dashboard (Supabase, Cloudflare, GitHub) that security depends on is written in the README, because code review never sees it.

*ASVS V11.1, V13.1, V13.3, V13.4*

## 16. Audit logging

What is recorded and how to add to it: [AUDIT-LOGGING.md](AUDIT-LOGGING.md).

- **AL-1** Every new sensitive action is recorded, or AUDIT-LOGGING.md says why not. A table that admins or the platform owner change gets `write_audit()`, for insert, update and delete; a download, emailing or copying a list of people, an import, or reading someone's data by Oxley Tech goes through `note_action()`. A new table fails the database tests until this is decided.
- **AL-2** Only triggers and definer functions write to it. Who, when and which association come from the database, never from the app. Nobody edits it, and signed-in people cannot read it (0019). A page that shows history needs a function returning one association's rows to a Full Admin, without private fields.
- **AL-3** A change keeps only what differs; an added or removed row is kept whole. A record of an action holds a reference, a number and an outcome: never a name, an address or what was in a file. Keep secrets and private free text out of audited tables, and when private data moves elsewhere, clean its old copies (0044).
- **AL-4** If the app or the Privacy Policy says something is recorded, a test proves it. Never write that something was finished when only its start is known.
- **AL-5** It is kept 400 days on production and 7 on staging. `trim_audit_log` is the only thing that removes from it.
- **AL-6** Console and function logs never hold tokens, keys, email addresses or answers. Workflow logs are public.
- **AL-7** The record is part of the change: if it can't be written, the change isn't made. An exception is named in AUDIT-LOGGING.md, section 6.

*ASVS V16.1 to V16.4*

## 17. Backup and disaster recovery

The nightly copy, how to get rows back and how to rebuild are in the README under "Backups". The rules:

- **BK-1** A backup counts only once it has been restored and compared. Keep that step.
- **BK-2** It is encrypted before it leaves the runner. Only the owner's private key opens it. Without that key there is no recovery, so the owner keeps a second copy in a safe place.
- **BK-3** Both directions verify the database's certificate.
- **BK-4** After a full restore, run `supabase/after-restore.sql`, never old migrations: they bring old rules back.
- **BK-5** A migration that adds a table, job, bucket or role is checked by the Backup test before merging. A new bucket is added to the backup.
- **BK-6** Restoring rows for one association must not touch another's.
- **BK-7** An opened backup is production data: use it on the owner's computer only, and close it with `open.sh --close`. It opens only into a private folder outside Git; keep it that way (`SR-29`).
- **BK-10** Production's backup is locked and stored only as `approved-config.sha256` says (`SR-30`). Never add another way to choose the key or the storage, nor a default for a missing one.
- **BK-11** A restored database is not opened to anybody before `platform_repeat_list` has run with the owner's whole list and says FINISHED ([LEAVING.md](../LEAVING.md), section 6): what was deleted would be back.
- **BK-8** Before a migration that changes or deletes stored data, make a fresh backup and write the way back in the migration's comment.
- **BK-9** Once a year, and after a big change to the database, the owner opens a real backup with their own key.

*ASVS V13.1, V14.2; Multi-Tenant Cheat Sheet: tenant backup and restore*

## 18. Secure coding and dependency management

- **SC-1** Plain JavaScript and as few libraries as possible. A new one needs a reason, a maintained project and the owner's yes.
- **SC-2** Browser libraries are our own copies at an exact version, matching `vendor/package.json`. Nothing is loaded from a CDN, except Cloudflare's Turnstile and analytics scripts that the policy header names.
- **SC-3** `npm audit` runs on every push and weekly. A moderate or worse hole in something we ship is dealt with before the next release.
- **SC-4** Edge Function imports name an exact version. A new GitHub Action should be pinned to a commit.
- **SC-5** No `eval`, `new Function` or script built from text. Random keys come from `crypto`, or from the database, never `Math.random()`.
- **SC-6** Comments say *why* a rule exists, so the next change does not remove it. A removed check is explained in the commit.
- **SC-7** Every changed line of SQL or access logic is read once more as the attacker in section 1 before pushing.
- **SC-8** Changes go to dev and staging first. Only the owner merges to main.

*ASVS V11.5, V15.1, V15.2, V15.3*

## 19. Mandatory security regression testing

Which requirement is kept by which test, by category, and the commands: [SECURITY-REGRESSION.md](SECURITY-REGRESSION.md).

| Tests | Where | Runs |
|---|---|---|
| Database rules and rights | `supabase/tests/run-rls.sh` | **Database security**: every push to dev, staging and main. By hand before pushing a migration |
| Signed in as a member, straight to the database | `e2e/tests/security/` | after a push to staging |
| Signed out: every table and function in the migrations | `e2e/tests/security/`, `e2e/tests/outside/` | after a push to staging |
| App logic, offline copy, sign-out, bad entries | `tests/*.test.mjs` (`npm test`) | **Database security**, every push; run by hand first |
| Secrets and libraries | `security-scan.yml` | every push, weekly |
| Backup and restore | `backup-test.yml` | when the backup or a migration changes |

A push where every commit is marked `[text only]`, or that changes only `.md` files, skips staging tests, never Database security. Never use it for a change to code or SQL. A part of a check that already passed on exactly the same files is not repeated: [RELEASE-GOVERNANCE.md](../RELEASE-GOVERNANCE.md), section 3.

**Database security** (`.github/workflows/database-security.yml`) builds a blank Postgres inside the GitHub machine, with no secrets and no way to a real database:

1. every migration, in order;
2. `access.sql`: row-level security on every table, fixed paths, nothing open to signed-out visitors but the public page;
3. `state.txt`: what the migrations leave and which one set it, which real databases are compared with; and `tracking.sh`: the record of which migrations ran, tried on copies;
4. `access.txt`: the agreed list of who can reach each table, view and function. Any difference fails;
5. `rls.sql`: what each person can and cannot do, run as `authenticated` and `anon`. Fewer checks than `AT_LEAST` in `run-rls.sh` fails;
6. `isolation.sql`: every table against a visitor, someone in no association and another association's admin. New tables are included by themselves; one with no made-up row fails.
7. `permissions.sql`: the permission matrix, each rule tried as every kind of person in it, and changes of status or permission;
8. `npm test`, for the rules the app and the PlayHQ function keep;
9. `coverage.mjs`: compares the tests with every cell of the matrix. A rule without a test of who may **and** who may not fails, as does a matrix that does not say what is tested.

**A new or changed rule:** its row in the matrix, one `may(…)` line in `permissions.sql` (or a test named `[RULE may]` and `[RULE may not]` when only the app keeps it), then `node supabase/tests/coverage.mjs --write`. When a rule marked *to build* is built, its `not_yet(…)` line fails: move it into the rule's `may(…)`.

Steps 5 to 7 run twice: with the rights the app really has, and with every table opened, so row-level security has to hold alone.

**On your own computer:** `supabase/tests/run-rls.sh` (needs Docker), or point `PGHOST`, `PGPORT` and `PGUSER` at a local Postgres. It takes seconds and refuses any address that is not this computer. After a change of rights that was meant: `supabase/tests/run-rls.sh --access > supabase/tests/access.txt`, and say why in the commit.

**The gate.** Push to dev, wait for Database security to pass (about a minute), then push the same commit to staging. With the owner's branch rules on, GitHub refuses a commit on staging, or a merge into main, that has not passed. Cloudflare publishes whatever reaches a branch, so the branch rule is the only thing that stops a release. SQL pasted into the Supabase dashboard passes no gate: run only files that passed.

**For every new or changed table, function or permission**, test each verb as:

| Person | Must see or do |
|---|---|
| Signed out | nothing |
| Signed in, in no association | nothing |
| Waiting, suspended, former | only what section 5 gives them |
| Member | their own; not another member's |
| Limited admin *without* the permission | refused |
| Limited admin *with* it | allowed |
| Full Admin | allowed |
| Admin of another association | nothing |
| Any admin while the association is suspended | read only |

And where they apply: move the row to another association or parent; change the date a lock depends on; insert many rows in one statement; an oversized value; nonsense JSON; a made-up email, time or id.

- **RT-1** Every fixed security fault gets a test that fails without the fix.
- **RT-2** `denied()` accepts only a refusal by a right, a rule or a constraint; a typing mistake fails. It can still be refused for a different reason than you meant, so pair it with the same statement succeeding for someone allowed.
- **RT-3** An update or delete that row-level security filters out raises no error: it changes nothing. Check the row afterwards with `expect()`, not `denied()`.
- **RT-4** `stub.sql` stands in for Supabase: sign-in, storage, the scheduler and the default rights. When Supabase changes one of those, change it there. Edge Function rules are tested in `tests/` and on staging. The rules on logo files are tested here, the storage service itself on staging.
- **RT-5** Tests use made-up accounts and clean up after themselves. Tests against production only read, signed out.
- **RT-6** Never delete, skip or loosen a security test to make a push pass. If a rule was meant to change, say so in the commit.

*ASVS V8.1; Multi-Tenant Cheat Sheet: verifying isolation; Supabase: assert allow and deny for each role*

## 20. Security definition of done

A change is finished when every line that applies is true. Say in the summary to the owner which were checked and anything left open.

**Always**
- [ ] The relevant sections were read before writing, and the rule is in the database, not only on the screen.
- [ ] Nothing secret, personal or about an unfixed weakness is in the code, the commit or the logs.
- [ ] `npm test` passes. Staging's checks passed after the push.

**Data or access changed**
- [ ] Who may read, add, change and delete is in the permission matrix, named by exact permission. No agreed rule changed without the owner's yes.
- [ ] New tables: RLS on and forced, grants taken away then given, `association_id` in the keys.
- [ ] New functions: caller checked, path pinned, execute taken away then given.
- [ ] Old row and new row, every verb, every status, the suspended association and every lock were considered.
- [ ] No column is readable by someone who should not see it.
- [ ] Size and daily limits are set, and the shape is checked.
- [ ] Changes by admins are logged.
- [ ] New tests for allowed *and* refused are in `rls.sql`, and `AT_LEAST` went up with them. Database security passed on dev before staging.

**The page changed**
- [ ] It still opens with one bad row, and with no signal.
- [ ] Nothing private is left on the device after sign-out.

**Released**
- [ ] The owner has the SQL files in order, and whether each runs before or after the merge.
- [ ] `after-restore.sql`, the README and the Privacy Policy still match.
- [ ] Before a big release, a security scan of the changes was run and its findings dealt with.

## Exceptions and gaps

Missing safeguards, with their impact and priority, are in [SECURITY-BACKLOG.md](SECURITY-BACKLOG.md). A new one goes there; one that could be used today goes to the owner directly.

Decisions to differ from a rule above:

| Difference | Why |
|---|---|
| The sign-in cookie is readable by JavaScript | Needed for one login on every address without a server of our own. Covered by AU-4 and PW-8 |
| Admins have no second sign-in step (ASVS V6.3) | The owner's decision in November 2026, confirmed on 26 December 2026. Sign-in stays with emailed codes and Google (backlog 3) |
