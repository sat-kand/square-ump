# Keeping production in the owner's hands: design

Step 6C.1, 27 December 2026; files and checks added 29 December; **in use since 30 December 2026**. What is true today is in section 12: sections 1 to 11 are the design, and how it was before. The rules it serves are in
[RELEASE-GOVERNANCE.md](RELEASE-GOVERNANCE.md). Facts about GitHub and Supabase plans are from their documentation on that day.

**In one sentence:** give Claude an identity of its own that can write to `dev` and `staging` and cannot write to `main`, and keep every production sign-in in a browser Claude is not in.

## 1. As it was on 27 December 2026

| Part | How it works | Held by |
|---|---|---|
| `dev`, `staging` | Claude pushes; each push publishes that site | GitHub, for `staging`: Database security must have passed, no force push, no deleting |
| `main` | The owner merges `staging` through a pull request, or directly | GitHub: the same three things. **That it is the owner who does it: instructions only** |
| Rulesets | "Database security" is active on `staging` and `main`, and nobody can bypass it. "Protect Main" is off and covers no branch; the active one already does what it would | GitHub |
| Pull requests | Used at times, never required. No approval needed | Nobody |
| Identity | Claude works as the owner's own GitHub account, with admin rights. Commits carry Claude's name; the push is the owner's | Nobody: GitHub cannot tell the two apart |
| App on production | Cloudflare publishes whatever reaches `main` | Follows `main` |
| SQL and Edge Functions on production | The owner, by hand | Instructions. The same browser is signed in to staging and production |
| Production backup keys | GitHub secrets of the whole repository | GitHub keeps them unreadable, but a workflow on any branch can use them |
| Approval of a release | What the owner says or does | Nothing ties it to exact contents |
| Rollback | The owner | Instructions |

*Not verified:* who else may open the repository, its environments, its Actions settings (GitHub's settings were not open to this session), and everything inside Cloudflare and production's Supabase.

**So asking for one approval on a pull request would not help today.** Claude opens it as the owner, and GitHub lets nobody approve their own: the owner would be locked out, and Claude, as an admin, could still switch the rule off. Identity comes first.

## 2. Who is who

| Identity | Who uses it | Can | Cannot |
|---|---|---|---|
| **Owner**: `sat-kand` | the owner only | everything, as now | – |
| **Claude**: a second GitHub account, invited as collaborator | Claude only | read, push branches, `dev` and `staging`, open pull requests, run workflows | settings, rulesets, secrets, inviting people, and by the rules of section 3: `main` |
| **Deployment**: a job in GitHub Actions (later, Step 6F) | nobody signs in as it | what its own keys allow, after approval | start without the owner |

GitHub's terms allow one free machine account beside a personal one, set up by a person who answers for it. The repository stays the owner's: collaborators on a personal repository can push, and only its owner has the settings.

| Other ways | Why not |
|---|---|
| Leave one identity and add rules | an admin can switch them off |
| A GitHub App of our own | keys to make, keep and renew; Claude's own connection works with an account |
| A token with fewer rights | still the owner's name, so approvals still cannot tell the two apart |
| Move the repository to an organization | finer roles, but more to look after. Worth it with a second developer |

**The owner cannot be locked out:** the owner's account keeps the settings and can switch any rule off. Keep its recovery codes on paper.

## 3. Settings for `main`

*GitHub → the repository → Settings.* To be made by the owner, in this order, after Claude has its own account. A, B and "Database security" are ready as files in `scripts/access/rulesets/`:
Rulesets, New ruleset, **Import a ruleset**. `node scripts/access/check-github.mjs` then compares every setting below with what was agreed.

**A. Rules → Rulesets → New branch ruleset: "Main: only the owner"**

| Setting | Value |
|---|---|
| Enforcement | Active |
| Bypass list | *Repository admin*, **For pull requests only** |
| Target | `main` |
| Rule | **Restrict updates** |

Only the owner's account can bring anything into `main`, and even that only through a pull request.

**B. A second one: "Main: reviewed release"**

| Setting | Value |
|---|---|
| Enforcement | Active |
| Bypass list | **empty** |
| Target | `main` |
| Require a pull request before merging | on; approvals **1**; **dismiss stale approvals when new commits are pushed**; **require review from Code Owners**; **require approval of the most recent reviewable push**; merge method: merge |
| Block force pushes, restrict deletions | on |

Claude opens the pull request, so the owner can approve it. One new commit and the approval is gone.

**In B as well**, since 31 December 2026 in its file, for the owner to add: required checks **Release guard** and **Release evidence**. A check that is required and never started blocks the merge; one that is not required is only missing. They are in B, so the emergency path (B off) still works without them.

**C. "Database security"** stays as it is. Add **Visual checks** and **Staging end-to-end** only when they report on every pull request: a required check that does not run blocks for ever. Until then the release sheet shows them.

**D. Delete "Protect Main"**: it is off, covers nothing, and suggests something it does not do.

**E. Actions → General:** workflow permissions **read**, and **Allow GitHub Actions to create and approve pull requests: off**. Otherwise a workflow could give the approval.

**F. A file, `.github/CODEOWNERS`:** `* @sat-kand`. All of `main` is already the owner's to approve, so workflows, security rules, migration checks and these documents need no list of their own.

**G. Environments**

| Environment | Branches | Reviewers | Holds |
|---|---|---|---|
| `production-backup` | `main` only | none, as it runs at night | the backup's production password and storage keys, moved from the repository's secrets |
| `production` (Step 6F) | `main` only | the owner. *Prevent self-review* **off**, or the owner could not approve; *administrators may bypass* **off** | keys for database and Edge Functions |

After that a workflow Claude writes on another branch cannot use production's keys.

**Free or paid**

| | Public repository, free | If it becomes private |
|---|---|---|
| Rulesets (A to C) | yes | needs GitHub Pro |
| Environments with their own secrets and branch limits | yes | needs GitHub Pro |
| A reviewer who must approve a deployment | yes | **not with Free, Pro or Team.** Instead: a workflow on `main` that only starts for the owner's account |
| Minutes on GitHub's machines | free | 2,000 a month free, 3,000 with Pro; our estimate is about 4,000 |

Making the repository private without Pro would switch these protections off. Decide the two together.

## 4. Production's sign-ins

| Sign-in | Where it belongs | How Claude is kept out |
|---|---|---|
| Supabase, production | the owner's browser profile | **Two organizations.** Staging moves to one of its own, where Claude's own Supabase account is a *Developer*. That account is not in production's organization at all. Free: two projects per person count across organizations, and moving between free ones has no downtime. Roles for a single project need the Team plan |
| Production database password, service keys | nowhere in daily use. Later: environment `production` | never on the Mac in a project folder, in the repository, in a chat |
| Edge Functions, production | the owner, in the dashboard. Later: environment `production` | the same |
| Cloudflare | the owner's browser profile | Claude needs none: a push publishes `dev` and `staging` |
| GitHub, owner | the owner's browser profile | Claude's connection is made again with its own account |
| Resend, Hostinger, Google Cloud | the owner's browser profile | Claude needs none |

**Two browser profiles**

1. **Owner**: every sign-in above. **No Claude extension.** Production is opened only here.
2. **Claude**: the Claude extension, Claude's GitHub and Supabase accounts, the staging and dev sites.

Also: never sign in to production in the Claude app's own browser; do not let Claude use the Mac's screen while the owner's profile is open; share only the project folder. If a mailbox is connected to Claude, sign-in codes for production must not arrive in it.

**How a workflow can use a key nobody shows to AI:** the owner types it once into the environment. GitHub gives it only to a job from `main` that has been approved, and hides it in the log. Claude writes the workflow, the owner reviews it on its way into `main`, and Claude never sees the value.

## 5. How a release goes

```mermaid
flowchart LR
  subgraph C[Claude, own account]
    A[Build and test on dev] --> B[Staging: SQL, tests] --> D[Release branch and pull request with its release sheet]
  end
  subgraph O[Owner only]
    E[Tries it on staging: accepted] --> F[Reads the sheet: approves] --> G[Runs the SQL, merges] --> H[Checks production]
  end
  D --> E
  D -. a new commit cancels the approval .-> F
  H -->|not right| I[Owner decides: go back or fix]
```

**The release branch** is a copy of `staging` at one commit, such as `release/2027-01-12`. Work on `staging` goes on without touching what is being approved.

**The release sheet** is made by a script and sits in the pull request. It names: commit and app version; each migration with its fingerprint, and what is pending; Edge Functions with a fingerprint of their files; settings to change by hand; the order; the category; links to the passed checks; how to go back.

| Approval | What the owner does | What it says |
|---|---|---|
| 1. Business acceptance | ticks *Works as I want on staging* in the pull request | this is the feature I meant |
| 2. Production release | *Approve* in GitHub, then merges | release exactly this |

The approval belongs to the commit, and the commit holds the app, the SQL, the functions and the sheet. Change any and approval 2 is dismissed by GitHub; approval 1 is asked again if what the owner tried has changed. Settings made by hand in a dashboard are not in the commit: if one changes, the sheet changes, and that is a new commit.

## 6. Three kinds of release

| | Standard | Significant | Sensitive |
|---|---|---|---|
| For example | wording, looks, documents, small safe improvements | new or changed function, new table, permissions, another service | deleting personal data, destructive SQL, sign-in, changing many customers' data, payments, recovery, security and approval settings |
| Requirements agreed first | – | summary and acceptance criteria | the same, and what cannot be undone |
| Approval 1 | with approval 2, in one go | separate | separate |
| Approval 2 | approve and merge | approve and merge | approve and merge, **and a separate yes for each step that cannot be undone**, naming it |
| Evidence | checks passed, picture if seen | the same, staging end-to-end, SQL tried on staging | the same, a backup made that day, a rehearsal on staging, the way back written down |
| Who runs it | the owner merges | the owner runs SQL, then merges | the owner, step by step |

In doubt, the higher kind. Any migration is at least significant. A release takes the highest kind in it. An ordinary approval never covers a step that cannot be undone.

## 7. Who does what

| | Claude alone | Claude prepares, owner does | Held by, once built |
|---|---|---|---|
| Read code, build, write SQL, local and throwaway tests | ✓ | | |
| Push to `dev`, `staging` and work branches | ✓ | | GitHub |
| SQL, functions and tests on staging | ✓ | | Supabase: own organization |
| Pull requests, release sheets, notes, plans to go back | ✓ | | |
| Approve, push or merge to `main` | | ✓ | GitHub: rulesets A and B |
| Publish the app to production | | ✓ | GitHub: only `main` publishes |
| SQL, functions, settings, data on production | | ✓ | Supabase and Cloudflare: no account, no signed-in browser |
| Rulesets, approval rules, secrets | | ✓ | GitHub: a collaborator has no settings |
| Production's backup keys | | ✓ | GitHub: environment |
| Go back, restore | | ✓ | as above |
| Change a business rule | | ✓ | the owner's judgement at approval 1 |

**Emergency.** The owner decides and acts alone. The app: *Rollback* in Cloudflare to the release before. The database: no going back by itself; a new migration, or the backup, which only the owner's key opens. If a rule of section 3 is in the way, the owner switches it off, acts, and switches it on again. Claude may read what the owner shows it and prepare the fix.

## 8. What still rests on people

- That the owner reads the sheet and tries the change. A quick click approves a mistake like anything else.
- That a requirement was understood. Tests show the code does what was written, not that it is what was meant. Approval 1 is for that.
- That the two browser profiles stay apart, and nothing secret is pasted into a chat.
- That Claude labels a release honestly and says what it does not know. The sheet comes from a script to help with that.
- That staging behaves as production. The two are compared by `db:verify`, on production only when the owner allows it.
- GitHub, Supabase and Cloudflare themselves, and the security of the owner's own accounts.

**Held technically, once set up:** who brings anything into `main`; approval of exactly one commit; production's keys out of reach of every branch but `main`; the backup going only to the approved key and storage; production's Supabase and Cloudflare having no account of Claude's.
**Noticed, not prevented:** a workflow switched off or a secret replaced by an account with write access (the monitor and *Production checks* tell within 36 hours); a build put on production without `main` (within a day).
**Held by people only:** the list above.

**Can Claude's access be narrower than a collaborator's?** Yes, by *how* it connects, at no cost:

| Way | Can it replace secrets, change variables or switch workflows off? |
|---|---|
| A classic token, or `gh auth login` (tried in practice, 29 December 2026) | **yes**, all of them |
| An SSH key only | no: git alone. A pushed workflow can still use the repository's own secrets (staging's) and switch another workflow off |
| Claude's GitHub app, signed in as the machine account | only what the app *and* the account both may. In Claude's cloud sessions secrets, variables, environments and keys were refused outright (seen 29 December 2026) |
| Read access and a fork | no, but nothing reaches `dev` or `staging` without the owner merging it: too slow for daily work |

**Chosen:** the app for cloud sessions, an SSH key on the Mac, and no token anywhere. `scripts/access/check-mac.sh development` checks the Mac.

## 9. Cost

Nothing, while the repository is public: a second GitHub account, a second Supabase organization, rulesets and environments are free.

| Wish | Limit | Free way | What is left open | Worth paying? |
|---|---|---|---|---|
| Private repository with these rules | needs GitHub Pro | stay public | the code can be read by anyone | Yes, **if** it becomes private. Also for the minutes |
| A reviewer on deployments, private | not in Pro or Team | a workflow only the owner can start | one click less between owner and production | No |
| Claude limited to one Supabase project | Team plan | two organizations | none that matters | No |

**Before the repository becomes private** (after the first release; nothing to do now)

- [ ] GitHub Pro is bought first: without it rulesets and environments stop working the moment it is private
- [ ] Minutes: private repositories have 3,000 a month with Pro, against an estimate of 4,000. Look at the real figure in Billing, and set the spending limit first
- [ ] A reviewer on an environment is not available for private repositories in Pro. The backup's needs none, and no other exists
- [ ] Release guard and Trusted tests fetch without signing in: the guard then needs its read-only token for the fetch, and Trusted tests a deploy key that can only read
- [ ] After the change, the same day: `check-github.mjs`, a try to push to `main` as the machine account, one backup by hand from `main`, the monitor's last call, Production checks, and a push to `dev`
- [ ] Old run logs and forks made while it was public stay public: nothing secret may ever have been in them

## 10. Building it: Step 6C.2

Each part waits for the owner's yes. The owner makes accounts and settings; Claude writes files and checks results.

1. **Owner:** make the machine account with its own email address and two-step sign-in, invite it to the repository, accept.
2. **Owner:** two browser profiles; take the Claude extension out of the one with production.
3. **Owner:** connect Claude to GitHub again, as the machine account. Other repositories Claude works on need the same invitation. **Claude:** push a harmless commit to `dev`. *If this connection does not work with it, stop here; nothing else has changed.*
4. **Claude:** `CODEOWNERS` and the release sheet script, on `dev` and `staging`. **Owner:** merge them, the last time the old way.
5. **Owner:** (as done: ruleset A first, B once Claude worked as its own account) rulesets A and B first on a branch `practice-main` (section 11), then on `main`. Then D and E.
6. **Owner:** environment `production-backup`; type its keys in again. **Claude:** `backup.yml` uses it, and staging tries the backup without its keys. **Owner:** after one good night, delete the old secrets, then run the backup once by hand (README, Backups).
7. **Owner:** Supabase: a second organization, move staging into it, invite Claude's account as *Developer*. Production does not move.

To go back at any point: switch a ruleset off, or invite and connect as before. The app and its data are not touched by any of it.

## 11. Proving it: Step 6C.3

On `practice-main`, a branch that publishes nothing, and on staging. No test touches `main`, production or its keys.

| Try, as Claude | Must be |
|---|---|
| push to `practice-main`; force push; delete it | refused |
| open a pull request, approve it, merge it | opens; the other two refused |
| merge after the owner approved | refused |
| add a commit after the approval | the approval is gone |
| a workflow approves the pull request | refused |
| open the repository's settings, rulesets, secrets | not there |
| a workflow on a work branch asks for a made-up secret in an environment limited to `practice-main` | refused |
| open production's project in Supabase | not in the list |
| push to `dev` and `staging`, SQL on staging, the usual tests | still work |

| Try, as the owner | Must be |
|---|---|
| push straight to `practice-main` | refused |
| approve and merge Claude's pull request | works. One report says *Restrict updates* held up an admin's merge as well: this is what the practice branch is for. If so, ruleset A lists the owner in another way, or B carries the load and Claude's merging of an approved commit is noted as left open |
| switch a ruleset off and on | works |

Each result is written down with its date. `main` gets the rules only after all of these are right.

## 12. State on 31 December 2026

*Verified*: seen by a machine or by Claude, with where. *Owner*: the owner did it and said so; nothing Claude may read shows it.

| Part | State | On what evidence |
|---|---|---|
| Claude works as `oxleytech-dev`, without admin rights | Verified | GitHub's answer for this account: push yes, admin and maintain no. Its pushes and pull requests carry that name |
| Rulesets A, B and C on `main`, C on `staging` | Verified | GitHub's rules for the branches, read 31 December. Who may pass A by is only shown to the owner |
| Release guard and Release evidence required on `main` | Owner | both are in ruleset B, *Main: reviewed release*: confirmed by the owner, 1 January 2027 |
| Release guard and Release evidence run, and stop what they should | Verified after the repair | trial pull request 24, closed without merging. A `dev` without main's last merge: stopped. The same with it: guard passed, evidence NO-GO, as nobody had run Trusted tests ([run](https://github.com/sat-kand/square-ump/actions/runs/52910953943)). A test marked "only" and the required check switched off: both stopped it ([run](https://github.com/sat-kand/square-ump/actions/runs/52911212797)). Not tried on GitHub yet: evidence turning green, which needs the owner's Trusted tests |
| Trusted tests, a repository only the owner writes to | Verified | its three files are the ones in this repository; two runs by the owner |
| Claude's Supabase account reaches staging only | Verified | its list of organizations has one, with one project |
| Production's Supabase and Cloudflare list only the owner | Owner | |
| Two macOS accounts, both checked | Owner | output of `check-mac.sh` for both. The Claude extension stays in the owner's own Chrome, by choice: production is opened in Safari only, and those sites are signed out in Chrome |
| The backup goes only to the approved key and storage | Verified | run of 31 December: the approved configuration, 59 tables restored and compared, stored |
| That backup opens with the owner's key, from both kept copies of it | Owner | confirmed 31 December 2026 |
| An office bearers' meeting saved on the live site stays for office bearers | Owner | confirmed 31 December 2026 |
| The risks that stay open after Step 6 (the owner's private package) | Accepted by the owner | 31 December 2026, in the owner's words |
| The monitor is told after a good backup | Verified | job *Tell the monitor*. That an email arrives when nothing is heard: owner, with a trial check |
| The three old variables are gone | Owner | `check-github.mjs` shows it, run as the owner |
| Production's migrations are recorded | Verified | `supabase/environments/production.json`: 0001 to 0078, no difference |
| No real person's details on staging | Owner | the count of 30 December, and the owner's word that all are made up |

**A limit seen in use:** GitHub shows an account that may push the page *Secrets and variables*. It never shows what a secret holds, but such an account can replace one. This is the limit of section 8;
the fingerprint and the monitor answer for it.

**1 January 2027.** The row *Release guard and Release evidence required on `main`* is closed: the owner added both to ruleset B, and the owner's `check-github.mjs` said ok on all 15 lines, the three old variables among them.
The release of that day (`d53bd23`) went through the repaired gates, with evidence turning green on GitHub after the owner's Trusted tests ([record](releases/2026-12-31-d53bd23.md)). The nightly backup of that morning succeeded.
