# Who releases Square Ump, and how a change is checked

Set by the owner on 27 December 2026. `CLAUDE.md` has the short form.

## 1. Production is the owner's

The owner alone decides production releases, production infrastructure and material business questions. AI may develop, test and
use dev and staging as agreed. **Without the owner's explicit approval of that exact change, AI never:**

- pushes or merges into `main`, deploys the app or an Edge Function to production, or approves a deployment
- runs SQL on production, or changes, deletes or restores its data, or rolls it back
- deletes a person, closes an association, hands out a copy of its records, or writes a price or an invoice ([LEAVING.md](LEAVING.md), [SUBSCRIPTIONS.md](SUBSCRIPTIONS.md)): each one is an approval of its own, and having built it is none
- gives new Terms or a new Privacy Policy their day (`platform_terms`)
- opens production's customer information
- changes production's environment variables, sign-in settings, permissions, Cloudflare settings or GitHub secrets
- changes branch protection or release rules, or switches off or gets round a required check

**What counts as approval**

- Words from the owner that name this change. Being signed in to a browser, dashboard, API or GitHub account is not approval.
- Approval for dev or staging is not approval for production. Approval of one release is not approval of the next.
- A material change to an approved release needs approval again.
- On a release: the approval on GitHub, and the exact words of [RELEASE-RUNBOOK.md](RELEASE-RUNBOOK.md), section 1. Thanks, satisfaction or silence are none.
- Not clear? Production stays as it is.
- Access to production needs its own yes for that one operation, reading included.

**When something is blocked** (a permission, a login, a browser's or a platform's safeguard, a required approval), AI:

- does not get round it: no other route to the same thing, no smaller steps, no disguised output, no other account or key
- does not give itself more rights, or ask a tool to
- says plainly what was blocked and why it wanted it, and leaves it to the owner
- goes on only with work that does not depend on it

Finishing a task is never a reason to pass a restriction.

## 2. Business decisions

Routine technical choices within agreed rules are AI's to make. Agreed and written rules are not asked about again.
**Ask first**, with a short summary and acceptance criteria, for a new, unclear or materially changed rule about:
permissions and admin rights, sign-in, who can be a member, access to an association, subscriptions and billing, what personal
details are collected, shared or kept, permanent deletion, published or past records, money, or an established way of working.

**Before building** such a change: who and what it touches (people, permissions, associations, ways of working), what is assumed or unclear, and how we will know it works. The rule's number in the
permission matrix ties the requirement, its tests and the release summary together, and the summary names every agreed rule that reads differently.

Never reinterpret a requirement to make it easier to build or to make a test pass. Earlier decisions stand, among them sign-in
without passwords and without a second step for admins.

## 3. Checks: what runs, and what is reused

| Check | dev | staging | A result is reused when |
|---|---|---|---|
| Database security, required | always reports | always reports | its files are the same: `supabase/` for the database part, every file for the unit tests and rule coverage |
| Visual checks and accessibility | every push but documents | the same | the site's files, `e2e/` and the workflow are the same |
| Local journeys: on a throwaway copy, in three engines; what each page asks for; old and new side by side | every push but documents | the same | the same files but documents. Old and new side by side: never, as `main` moves |
| Backup test | when the backup or a migration changes | the same | those files are the same |
| Staging end-to-end | – | every push but wording | never: it tests the real site and database |
| Security scan | every push | every push | never: new holes are found in old versions |
| Release guard, then Release evidence, on a pull request into `main` | – | – | never: they are about one commit on one `main` |
| Trusted tests, started by the owner in their own repository | – | – | never: the same |

**Reuse** (`scripts/ci/passed-before.sh`) counts only a push to this repository where that very step ran and passed, less than
7 days ago, with the same files, workflow and script. Failed, stopped, left out, older, from a copy of the repository, or not
known: the check runs. A run by hand is always in full. `tests/ci.test.mjs` tries each of these.

**Missing is not passed.** A release is NO-GO when the Release guard did not run, did not start or did not pass for exactly its commit, or when Trusted tests are
needed (a test, workflow, permission or migration changed) and the owner has not run them for it. The same goes for the owner's own words, and for the backup before a sensitive one (RELEASE-RUNBOOK.md, section 3). Something this account may not read is not called missing, and not passed either. *Release evidence* says so on the pull request, and `release:approved` says it again.
Why it is written down: on pull requests 22 and 23 the guard ended in `startup_failure` and left no mark, and Trusted tests were not run for 23. Nobody was told.

**By level** (SECURITY-CHECKLIST.md, section 1). GitHub works out what applies from the files, never from the level someone gave it:

| Level | What runs in full |
|---|---|
| 1, documents only | unit tests and rule coverage, security scan |
| 1, wording in the app `[text only]` | the same, and Visual checks on dev |
| 2 and 3 | the same, and the staging tests, all of them |
| 4 | the same, and the database tests; the backup test for a migration |

`[text only]` leaves the staging tests out only when every commit in the push has it (or changes only documents), and none
touches the database, functions, tests, scripts, workflows or how the site is served (`scripts/ci/wording-only.sh`).

**Staging tests side by side.** Three groups, each with a worker and data of its own: Parramatta, and two test associations
(`e2e/playwright.config.ts`). The read-only tests from outside run in a job without passwords. A new test joins a group whose data it
does not disturb; the test applicant's account stays in one group. No more groups without measuring how steady the runs stay.

**Side by side, where nothing is shared.** The pictures are drawn in three parts, each on its own copy of the demo site; *visual* is green only when all three are. The local journeys run in three engines, each
with a database of its own. The three engines on staging still run one after another: they sign in as the same people, and signing out in one ends the others' sign-in. The tests without a signal use a site of their own, never staging, so they run in the local journeys only.

**Other people's code** in a workflow is named by its exact commit, with the version beside it (`tests/ci.test.mjs`). A new version is read first, then changed everywhere at once. Only one job may write to the repository: the one that
saves new pictures, by hand, and it runs none of the tests' code.

**Not cached, on purpose.** Installing the packages takes a second and the browser about three; a cache would save nothing and
be one more thing to trust. Never cache or upload keys, sessions, customer data or private security records.

## 4. Where releases are going

Agreed direction. **Nothing here is permission to build it or to touch production.** Each step waits for the owner.

| Step | What |
|---|---|
| 6B | Record which migrations ran, and compare it with what is there. **Done**: [DATABASE-MIGRATIONS.md](DATABASE-MIGRATIONS.md). Production's first record was made on 31 December 2026 |
| 6C.1 | Design: a person's approval enforced, production apart from AI. **Written** (27 December 2026): [PRODUCTION-ACCESS.md](PRODUCTION-ACCESS.md) |
| 6C.2, 6C.3 | Build that design, then prove it without production. **In use** since 30 December 2026: the state of each part is in PRODUCTION-ACCESS.md, section 12 |
| after | Production's first migration record: **made** (31 December 2026) |
| 6D | What is left of production's keys, protected releases, steps to roll back. **Built**: summary, Release guard, Release evidence, approval check, runbook. The guard first worked after its repair on 31 December 2026; making both checks required is the owner's |
| 6E | A rehearsal with made-up data. **Built**: `tests/release-rehearsal.test.mjs`, on every push |
| 6F | Switching on automation for production. **Not built, on purpose**: releases stay manual until the owner decides otherwise |

The aim: AI prepares, machines check, the owner tries it and approves the exact release, a fixed workflow carries it out, checks
run afterwards, and the owner decides on recovery and rollback.

- Approval belongs to the contents reviewed. A changed commit, migration, setting or built file cancels it.
- **For 6C.2 and 6D:** AI's development access must be technically unable to reach production, not only told not to. Since 30 December 2026 it is: an account
  of its own without `main`, and a Supabase organization without production. What still rests on being followed is in PRODUCTION-ACCESS.md, section 8.
