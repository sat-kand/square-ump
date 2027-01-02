# Security regression

Which security requirement is kept by which test, what stops a release, and what a person still has to check.
`tests/regression-doc.test.mjs` fails when this file and the tests no longer agree.

**This file is public.** It names requirements and tests, never a finding. Findings, one by one, are in the owner's private record (section 6).

## 1. How it works

A requirement has a number, and its tests carry that number, so a test can be reworded or moved without breaking the link:

- **Business rules** (`MEM-14`): [PERMISSION-MATRIX.md](PERMISSION-MATRIX.md). `coverage.mjs` checks each has a test of who may and who may not.
- **Requirements of the app, the device and operations** (`SR-7`): section 3. The number is in the test's name.

Three numbers that are not the same, and are never given for one another: a **check** is one assertion, a **test case** is one named situation,
a **requirement** is a rule. Thousands of checks can prove one rule. Only requirements say what is covered.

## 2. By category

*Gate*: "Database security", which GitHub requires on staging and main. *After*: runs on a push and reports, but does not stop a release.
The last column is about tests and routines. A place where the app is found not to keep a rule goes to the owner, never here.

| Category | Requirements | Tests | Enforced | A person checks | Not tested, or no routine |
|---|---|---|---|---|---|
| Authentication | `AUT-*` `SR-7` `SR-22` `SR-26` | `permissions.sql` `rls.sql` `store-supabase.test.mjs` `sign-in.spec.ts` `signed-out.spec.ts` | Gate; browser part After | A real Google and email-code sign-in; attack protection on in production | No second step for admins: the owner's decision (backlog 3) |
| Session management | `SR-4` `SR-5` `SR-6` | `signout.test.mjs` `sites.test.mjs` `store-supabase.test.mjs` | Gate | Signing out on a phone's installed app | – |
| Multi-tenant isolation | `TEN-*` `ASC-2` `ASC-3` | `isolation.sql` `permissions.sql` `rls.sql` `database-rules.spec.ts` | Gate; staging part After | | – |
| Role-based permissions | `ADM-*` `ASC-*` `SR-21` | `permissions.sql` `coverage.mjs` `permissions.test.mjs` | Gate | | – |
| Database access controls | `PLT-*` `SUB-*` `SR-26` | `access.sql` `access.txt` `isolation.sql` `signed-out.spec.ts` | Gate; outside part After | Real databases match the agreed rights, after each release | No routine for that comparison (backlog 6) |
| Membership lifecycle | `MEM-*` `TEN-6` `TEN-7` `TEN-8` | `permissions.sql` `rls.sql` `invitations.test.mjs` | Gate | | – |
| Record ownership | `WDR-*` `REP-*` `AVL-*` `STA-*` | `permissions.sql` `rls.sql` `withdrawals.test.mjs` | Gate | | – |
| Data integrity | `FIX-*` `PLU-*` `SR-16` `SR-17` `SR-19` `SR-41` `SR-42` | `rls.sql` `lifecycle.sql` `security-fixes.test.mjs` `bad-entries.test.mjs` `player-umpire.test.mjs` | Gate | | – |
| Locked and published records | `ALC-*` `FIX-5` `FIX-6` `REP-4` | `rls.sql` `permissions.sql` | Gate | | – |
| Privacy and personal data | `PRO-*` `FBK-*` `NOT-*` `SR-20` `SR-39` `SR-40` `SR-43` `SR-44` `SR-45` `SR-46` | `rls.sql` `permissions.sql` `lifecycle.sql` `imports.spec.ts` | Gate; browser part After | Policy wording against what the app does. The list of deletions is kept outside the database | The name in text that others wrote is looked at by hand |
| Offline storage | `SR-1` `SR-2` `SR-3` `SR-25` | `sw-data.test.mjs` `offline-copy.test.mjs` `browser-storage.test.mjs` | Gate | A shared phone: sign out, go offline, sign in as someone else | – |
| Input validation | `SR-16` `SR-17` `SR-23` `ASC-4` `ASC-9` | `rls.sql` `import-sheet.test.mjs` `bad-entries.test.mjs` | Gate | | – |
| Resource consumption | `USE-*` `FBK-1` `NOT-2` `EXP-1` | `rls.sql` `mail-together.sh` `import-sheet.test.mjs` | Gate | Supabase and Cloudflare usage | No load test with many people at once |
| File imports and exports | `EXP-*` `SR-18` `SR-23` `SR-28` | `import-guard.test.mjs` `audit.test.mjs` `imports.spec.ts` `downloads.spec.ts` | Gate; browser part After | | – |
| External integration controls | `PHQ-*` `SR-8` `SR-11` `SR-24` | `playhq-limits.test.mjs` `integration-guard.test.mjs` `meeting-safety.spec.ts` | Gate; browser part After | The function deployed is the one in the repository | Real PlayHQ is never called by a test |
| Audit logging | `AUD-*` `PLT-2` `SR-28` | `rls.sql` `audit.test.mjs` | Gate | Oxley Tech's own access is written down when the dashboard is used | The dashboard can't enforce it (backlog 12) |
| Backup and recovery | `SR-12` `SR-13` `SR-14` `SR-15` `SR-29` `SR-30` `SR-31` | `config-check.test.mjs` `open-backup.test.mjs` `backup-config.test.mjs` `scripts/backup/test.sh` | Settings: Gate. Whole run: After, when the backup or a migration changes | A real backup opened with the owner's key now and then | No record of a restore into a real, new project having been tried |
| Secrets management | `SR-10` `SR-24` `SR-35` | `config-check.test.mjs` `access.test.mjs` `security-scan.yml` | Key check: Gate. Secret scan: After | Keys changed when someone leaves or a key may have leaked | Most workflows use movable version tags (backlog 8) |
| Deployment configuration | `MTG-*` `SR-9` `SR-10` `SR-11` `SR-27` | `config-check.test.mjs` `site.spec.ts` `meeting-safety.spec.ts` | Settings: Gate. Live site: After, and production every morning | Supabase and Cloudflare dashboard settings | – |
| Release and approval | `SR-32` `SR-33` `SR-34` `SR-36` `SR-37` `SR-38` | `release.test.mjs` `release-rehearsal.test.mjs` `alive.spec.ts` `production-checks.yml` | Tools: Gate. Release guard and Release evidence: on each release. Live site: After | The owner reads the change; Trusted tests are started by hand, and missed by Release evidence when they were not. The backup before a sensitive one is the owner's to start | Whether a change is what was meant |

## 3. Requirements outside the matrix

| No. | Requirement | Where the test is |
|---|---|---|
| SR-1 | Offline, a person gets back only what was saved for them | `tests/sw-data.test.mjs` |
| SR-2 | The offline copy goes when the session ends, or someone else signs in | `tests/offline-copy.test.mjs` |
| SR-3 | A read answered after sign-out is not saved | `tests/sw-data.test.mjs` |
| SR-4 | Signing out ends the session on the device, whatever the server says | `tests/signout.test.mjs` `tests/store-supabase.test.mjs` |
| SR-5 | Signing out on one address signs out on all | `tests/sites.test.mjs` `e2e/visual/sign-in.spec.ts` |
| SR-6 | A sign-in is read only from a secure cookie of the same environment | `tests/sites.test.mjs` |
| SR-7 | Signing in never leads to another site | `e2e/visual/sign-in.spec.ts` |
| SR-8 | Another site opened by the app has no hold on it | `e2e/visual/meeting-safety.spec.ts` |
| SR-9 | Opening a check-in link records nothing by itself | `e2e/visual/meeting-safety.spec.ts` |
| SR-10 | Only a public key is ever published, and a page talks only to its own project | `tests/config-check.test.mjs` |
| SR-11 | Server libraries have an exact version | `tests/config-check.test.mjs` |
| SR-12 | Backup and restore talk only to a server that proves who it is | `tests/config-check.test.mjs` `scripts/backup/test.sh` |
| SR-13 | An opened backup has a password of its own | `tests/config-check.test.mjs` |
| SR-14 | A restore brings back the same rules, and no old ones | `scripts/backup/test.sh` |
| SR-15 | One odd file does not stop the backup | `scripts/backup/test.sh` |
| SR-16 | A badly shaped record does not break a page, and does not say whose it is | `tests/security-fixes.test.mjs` `tests/bad-entries.test.mjs` |
| SR-17 | Saved data never writes into the program's own objects | `tests/security-fixes.test.mjs` |
| SR-18 | An export never runs as a formula | `tests/security-fixes.test.mjs` `tests/reports.test.mjs` |
| SR-19 | What a player umpire adds never changes another game, a grade or an admin's decision | `tests/player-umpire.test.mjs` |
| SR-20 | What an import remembers holds none of the answers' words | `e2e/visual/imports.spec.ts` |
| SR-21 | Permissions that can't be read open nothing | `tests/permissions.test.mjs` |
| SR-22 | Passwords are for the test accounts only | `tests/store-supabase.test.mjs` |
| SR-23 | Every spreadsheet goes through the one limited reader | `tests/import-sheet.test.mjs` `tests/import-guard.test.mjs` |
| SR-24 | Another service's key goes to that service only | `tests/playhq-limits.test.mjs` `tests/integration-guard.test.mjs` |
| SR-25 | Everything kept in the browser is listed, and private things go at sign-out | `tests/browser-storage.test.mjs` |
| SR-26 | Signed out, every table and function refuses | `e2e/tests/outside/signed-out.spec.ts` |
| SR-27 | The live site sends its security headers and runs only its own code | `e2e/tests/outside/site.spec.ts` |
| SR-28 | Every list taken out of the app is written down | `tests/audit.test.mjs` |
| SR-29 | An opened backup stays in a private folder, and cleaning up removes only what the opening made | `tests/open-backup.test.mjs` `scripts/backup/test.sh` |
| SR-30 | Production is backed up with the approved key, to the approved storage, or not at all | `tests/backup-config.test.mjs` |
| SR-31 | The monitor hears only of good backups, and its address is never shown | `tests/backup-config.test.mjs` |
| SR-32 | What a release takes away or loosens is named, and a silenced gate stops it; nothing of it is run to find out | `tests/release.test.mjs` |
| SR-33 | An approval holds for one commit on one main, in the owner's own words | `tests/release.test.mjs` `tests/release-rehearsal.test.mjs` |
| SR-34 | Production runs exactly main, and its backup is there | `tests/release.test.mjs` `tests/release-rehearsal.test.mjs` |
| SR-35 | Production's keys stay in its own jobs, and off the computer Claude works on | `tests/release.test.mjs` `tests/access.test.mjs` |
| SR-36 | main's tests are run on a release from outside it | `tests/release-rehearsal.test.mjs` |
| SR-37 | A Release guard that did not run, or Trusted tests that were needed and not run, stop a release | `tests/release.test.mjs` |
| SR-38 | A release waits for the owner's own words for its commit; a sensitive one also for a backup of production of that day, between the approval and the first change | `tests/release.test.mjs` |
| SR-39 | The pass of a deleted account is nobody's from that moment, though it is not run out yet | `supabase/tests/lifecycle.sql` |
| SR-40 | A new account with an old address, or a new association with an old name, inherits nothing | `supabase/tests/lifecycle.sql` |
| SR-41 | An association is never deleted with its games, in a restored database either | `supabase/tests/lifecycle.sql` `scripts/backup/test.sh` |
| SR-42 | Putting a release on a database removes nothing, and a new clean-up is off until the owner switches it on | `supabase/tests/lifecycle.sql` |
| SR-43 | After a restore nobody who was deleted is back, whatever the day, the hour or the time zone of the backup, and a missing or broken line is noticed | `supabase/tests/recovery.sh` |
| SR-44 | A deletion writes to no table of Supabase's but the account, and waits while a file belongs to it | `supabase/tests/lifecycle.sql` |
| SR-45 | That a parent agreed leads to no name, game or other record | `supabase/tests/lifecycle.sql` |
| SR-46 | Nobody is deleted without saying how the account was shown to be theirs; closing sooner takes the request, a reason and the owner's approval | `supabase/tests/lifecycle.sql` |

## 4. Running them

| What | Command | Needs |
|---|---|---|
| Unit and integration | `npm test` | Node |
| Application security only | `npm run test:security` | Node |
| Database rules | `npm run test:db` | Docker, or a Postgres on this computer |
| Every rule has a test | `npm run test:coverage` | Node |
| Browser, on the demo | `npm run test:browser` | `npm ci` in `e2e/` once |
| All of these | `npm run test:all` | the above |
| Staging, and the live site from outside | GitHub only: Staging end-to-end, Production checks | |

While working, run the file concerned. GitHub's result for the same commit counts: do not run it again.

## 5. What every security change must do

1. A fix gets a test that **fails without it**: undo the fix, see it fail, put it back. If a second protection hides that, undo both. If the test still passes, it is refused for another reason and proves nothing: change it.
2. The test carries its requirement's number. A new requirement gets a matrix row, or the next number in section 3.
3. Test the refusal **and** the allowed case beside it, on rows that are there. Made-up data only.
4. Never lower `AT_LEAST` or `PERMISSIONS`, skip a test, or loosen an assertion to pass.
5. If the app is found not to keep a rule, tell the owner. Do not write it here, in a commit or in a test's name.
6. Add the finding to the private record, and check it (section 6).

## 6. The private record

The owner keeps one line for each finding ever reported, with its first number, severity, state, fix, tests and what is left, beside the original
report and outside this repository. `node scripts/security-trace.mjs <the record>` checks that every test it names still exists, and counts the states.

## 7. Limits

- Passing tests show that known rules still hold. They do not show that there is nothing left to find, and are no certificate.
- The database tests use a stand-in for Supabase's own parts (`stub.sql`). Staging tests cover the real ones, after the push.
- Browser and staging tests report after the push. Someone has to look before merging to main.
- Decided and not to be proposed again: no second sign-in step for admins (owner).
