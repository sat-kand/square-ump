# Releasing Square Ump, step by step

Who decides what is in [RELEASE-GOVERNANCE.md](RELEASE-GOVERNANCE.md); how production is kept in the owner's hands in [PRODUCTION-ACCESS.md](PRODUCTION-ACCESS.md).
Nothing described here deploys by itself. Releases stay manual: the owner runs the SQL, deploys the function and merges.

## 1. The way of a release

| | Who | What |
|---|---|---|
| 1 | Claude | Writes `docs/releases/next.md`, in the owner's language. Everything on `dev`, then `staging`; all checks green |
| 2 | Claude | `npm run release:candidate`: makes `release/<date>` from exactly what staging runs, with its summary. NO-GO makes no branch. Pushes it and opens the pull request, with the machine account |
| 3 | Owner | Reads the summary and the **Release guard**'s list on the pull request. If it lists tests, workflows, permissions or migrations: starts **Trusted tests** with the full commit, and reads each line under LOOK. Claude asks for it in words when the release needs it |
| 4 | Owner | Tries it on staging. Then one comment: `Accepted on staging: <full commit>` *(not for a small release)* |
| 5 | Owner | For each step that cannot be undone, a comment of its own: `Yes, this cannot be undone: 0077 in <full commit>` |
| 6 | Owner | Approves on GitHub. **Release evidence** then looks again and has to be green (or press *Re-run jobs* on it). `npm run release:approved -- <number> <commit>` says whether all of it holds for exactly that commit |
| 7 | Owner | In this order: fresh backup (sensitive ones), SQL, Edge Function, settings, **then** merge |
| 8 | Both | Section 5. Then `npm run release:record -- <number>` writes `docs/releases/<date>-<commit>.md`, on `dev` |

**What voids an approval:** a new commit; `main` moving on; a changed migration, setting, function or agreed behaviour (all of them are in the commit, and
settings made by hand are written in `next.md`, so a change of one is a new commit). Thanks, "looks good", silence, or approval of staging are not approval of production. An edited comment does not count.

## 2. The three kinds

The tool takes the highest that applies, and any migration is at least *significant*.

| | Small (`standard`) | `significant` | `sensitive` |
|---|---|---|---|
| Owner's yes | one: approve | accept on staging, then approve | both, and one for each step that cannot be undone |
| `next.md` | what changes for people | every part | every part, and the plan when something breaks or cannot go back |
| Recovery | Rollback in Cloudflare | and how each migration is put right | a backup made that day, and a rehearsal on staging |

## 3. What the summary answers

GO: nothing is left. CONDITIONAL GO: only if the listed things are done. NO-GO: a check failed, is missing or still runs; a test or gate was silenced; an old migration changed; `main` is not contained; or something is not written down.
**On the pull request**, *Release evidence* adds what can only be known there: NO-GO when the Release guard is missing, never started or failed for this commit, or when Trusted tests are needed and
the owner has not run them for it since `main` last moved. It cannot see whether Trusted tests said YES or LOOK, only that they did not say NO: reading them is the owner's. From Claude's session
`release:approved` cannot read the Trusted tests repository and says NO-GO; the owner's own `gh`, or the check on the pull request, can.
An earlier failure on the same commit is always named, though it passed later. It also says what changed in agreed rules (the permission matrix), the size of the app, new nightly jobs and services, and minutes of GitHub's checks. There are no fixed limits for those: a jump needs a reason in `next.md`. Load testing is Step 7.

**Arriving in parts.** The database comes first, the function second, the app last. The summary compares names and shapes both ways: the app people still have open (and the installed one, until it is opened again) with the new database and function; and the new app with the old ones.
Prefer changes that fit both: add first, remove in a later release. If something cannot fit, `next.md` needs *Plan for what cannot go back or side by side*: when nobody works, who is told, what is run, how to get back.
People signed in stay signed in; the app takes a new version the next time it is opened, and never mixes old and new files.

## 4. When it does not go as planned

**Going back with the app never takes the database back.** That is why an old app has to keep working with the new database.

| What happened | What to do |
|---|---|
| A migration stopped with an error | It was undone in full. Do not go on, do not merge. [DATABASE-MIGRATIONS.md](DATABASE-MIGRATIONS.md), section 7 |
| Some migrations ran, the rest did not | Stop. The old app works with what ran (the summary said so). Mend the next one, a new approval |
| SQL ran, the function did not deploy | Do not merge. Deploy it again, or put the release before's files back; the SQL can stay |
| Merged, but production shows the old version | Cloudflare, Deployments: read the failed build. Nothing is broken meanwhile. *Production runs exactly main* fails until it is there |
| The new version is broken | Section 5 says when. Cloudflare, Deployments, the one before, **Rollback**. Then a fix the usual way |
| Data is wrong | Do not go back in haste. Suspending an association makes it read-only. Then a new migration, or rows out of a backup (README, Backups) |
| The function is broken | Deploy the two files of the release before (`git show <commit>:supabase/functions/playhq/index.ts`, and `phq.js`) |

**Emergency.** The owner decides and acts alone, in this order: Rollback in Cloudflare; the usual path if Claude is there; and only if the owner must write the fix, a pull request of their own with ruleset B off for the merge and on again at once. "Database security" stays on.
Every use is written in the owner's private record: when, why, which commit, when B was off and on, what was checked after.

## 5. After a release

*Production checks* runs by itself after each merge and every morning. It reads only, signed out, and sends no email.

| Check | If it fails |
|---|---|
| Production runs exactly `main`, file by file | **Investigate** at once: a build failed, or someone deployed or rolled back by hand |
| Home page and sign-in open, without script errors | **Roll back** if a second look on a phone fails too |
| An association's own address shows it, from the database | **Roll back** if the release touched it; otherwise look at Supabase's status |
| The fixture service answers and refuses a visitor | **Investigate.** 404: not deployed. 5xx: put the files before back |
| Tables and functions refuse a visitor | **Act now**: the owner is told first, then the rule is closed. Rolling back the app does not help |
| Security headers, https, search engine settings, no test sign-in | **Investigate** the same day |
| A backup of the last 36 hours, and its schedule is on | **Investigate** today: README, Backups |

**By hand, by the owner, 5 minutes:** sign in with an emailed code on the phone's installed app; open My availability, Allocate and one member; save one harmless change of your own and see it after a reload; look at Supabase's log for new errors.
**Pass**: all of it. **Roll back** without waiting for a cause when people cannot sign in, open their appointments or save. Everything else: investigate first.

## 6. Has production drifted

Reading production and recording it are **two operations, each with its own yes from the owner**.

| What | How | Needs |
|---|---|---|
| Tables, rights, row rules, triggers, nightly jobs, feature switches, history | `npm run db:verify -- production --approved "…"`, which prints SQL that can only read; then `db:status` | the owner pastes it |
| The site's files | *Production runs exactly main* | nothing |
| The Edge Function | the function's download in Supabase, then `node scripts/release/same-function.mjs playhq <folder> <commit>` | the owner downloads |
| GitHub's settings | `node scripts/access/check-github.mjs` | the owner's own `gh` |
| Supabase sign-in settings, Cloudflare build settings | by eye, against the README: neither gives a safe way to read them without a powerful key | the owner |

`db:status` keeps four things apart: *reported by the owner*, *verified* (read, with the date), *known difference* (agreed, with its reason) and *not as the code says* (unexplained: stop).

## 7. Data and tests stay apart

- Production's passwords are named only in the two production jobs of `backup.yml`, in an environment only `main` can use (`SR-35`).
- An opened backup goes to the owner's private folder, never into a project folder (`SR-29`). No customer's data is copied to dev or staging without a separate yes and made-up names in its place.
- Tests use the `@thirdumpire.test` accounts and two test associations; PlayHQ is faked; the app sends no member emails by itself. A test cleans up in `afterEach` and starts from a known state (e2e README).
- Staging must not hold the key for sending feedback emails, unless they go to the owner only.
