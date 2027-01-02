# Database migrations: which ones ran where

How a change to the database is written, recorded and checked. Who may run what is in [RELEASE-GOVERNANCE.md](RELEASE-GOVERNANCE.md).

**Three different things, never mixed up**

| | Question | Where |
|---|---|---|
| Files | What should every database have? | `supabase/migrations/`, with fingerprints in `supabase/migrations.json` |
| History | What is recorded as run in this database? | in the database (section 3) |
| State | What is really there? | read from the database, compared with `supabase/tests/state.txt` |

A later migration being there does not prove an earlier one ran. A history line does not prove the state. `npm run db:status` shows each by itself.

## 1. Commands

None of them connects to a database. They check files, or print SQL that a person pastes into the SQL editor.

| Command | What it does |
|---|---|
| `npm run db:status` | Everything known: files, staging's history and state, what is pending, what to do. Production: only what is known from before |
| `npm run db:validate` | Are the files in order and unchanged? Also part of `npm test` |
| `npm run db:pending` | What staging has not had. `-- production`: as far as was reported |
| `npm run db:verify` | Prints the SQL that reads staging. With `-- staging --answer <file>`: takes in the answer and shows the status |
| `npm run db:add` | Writes a new migration into `migrations.json` |
| `npm run db:apply` | Prints the SQL that runs what is pending on staging, checks it and records it |
| `npm run db:baseline` | Prints the SQL for a database's first record |

The SQL looks for something only staging has and stops anywhere else. For production, `verify`, `baseline` and `apply` print nothing without `--approved "the owner's words for this one thing"`, which go into the SQL and the record; that SQL stops on staging. It is
no lock: only the owner can sign in there and paste it.

## 2. A new migration

1. `supabase/migrations/0064_what_it_does.sql`: the next number in **four figures**, small letters, underscores. Never a date as the number: Supabase's tool compares numbers as text, and mixing the two breaks its order.
2. The first line says what it does and when to run it beside the app. It can run twice without harm (standards DB-13 to DB-15).
3. No `begin` or `commit`, no `concurrently` or `vacuum`: a migration runs as one step, all or nothing.
4. It leaves something that can be checked. One that only changes stored data gets a `data 0064: …` line in `supabase/tests/state.sql`, answering yes or no.
5. `supabase/tests/run-rls.sh --state > supabase/tests/state.txt` and `npm run db:add`, in the same commit.
6. Push to `dev` and wait for Database security. Then `npm run db:apply`, paste it on staging, and take in the state with `db:verify`. Then push to `staging`.

A second half that must wait for the merge is a commit of its own, after the first half's release: `db:apply` runs everything pending.

## 3. Where it is recorded

**The history is Supabase's own table**, `supabase_migrations.schema_migrations`, made as its command line tool makes it. Tried with version 3.8.0 on a
throwaway database with our first record: `migration list` knew all 63, and `db push --dry-run` wanted to run only a new 0064. So
there is one history, and that tool can take over in Step 6C.

**Beside it, `release_log.entries`**, because that table has no place for: the file's fingerprint (SHA-256), the commit, when it ran, who ran it,
how it went, and on what evidence it is recorded. Lines are only added. The history alone says what has run; the log says how we know. If they disagree, `db:status` says stop.

Why not the tool itself today: it needs the database's password or an access token, which AI does not handle, and it does not check the result or
notice a changed file. Neither place can be reached by the app, signed in or not, or by its server functions.

**Recorded only after it worked.** `db:apply` first writes down *started*. Then, in one step, it runs the migrations, compares the state with
`state.txt`, adds them to the history and writes *applied*. If any part fails, all of that step is undone, and *started* stays as the sign that someone has to look.

## 4. The first record of a database that had none

Until 27 December 2026 migrations were pasted by hand and nothing was kept. The first record does not run any and does not guess:

- The migrations build a throwaway database, and `state.txt` keeps which migration last set each of about 1,000 things: tables, columns, rules, rights, functions, triggers, nightly jobs, switches, and yes or no answers about stored data.
- The database must match that, but for differences written down in `supabase/environments/<name>.json`, each with its exact fingerprint and reason. One more, and nothing is recorded.
- Each line says it is a first record, that the time it ran is not known, and that the fingerprint is the file's on that day, **not proof of what ran**.

| Evidence, for each migration | Means | Staging |
|---|---|---|
| ran here | run and recorded by `db:apply` | 0 so far |
| definitions match | something it set still stands, and is as in the code | 57 |
| replaced, and what replaced it matches | nothing of it is left to see, which is right: 0005, 0007, 0010, 0014, 0038 (on that day; later ones have joined them: the lines `standing 0` in `state.txt`) | 5 |
| its effect is not there | **conflicting**: 0016 | 1 |
| pending, missing, or not possible to tell | | 0 |

**0016 on staging.** It takes an old setting off associations, and three still have it: it did not run there, or the setting came back. The app does not read it.
It is recorded as not there, so it is neither run again nor passed off as done. To clear it: a new migration.

## 5. Reading a database again

After each migration, and whenever something looks odd: `npm run db:verify`, paste, copy the answer into a file, `npm run db:verify -- staging --answer <file>`. It reads
definitions and counts, never a person's data. The result is kept in `supabase/environments/staging.json`; commit it.

## 6. A file that has run never changes

`db:validate` fails when one does, and a test holds the first 63 together. A mistake is put right by a **new migration**.

**The exception**, for a file that is itself wrong (a secret in a comment, or it can no longer build a new database):

1. The owner agrees to that exact change. What it does in a database that had it stays the same.
2. In `migrations.json` the new fingerprint goes in, the old one stays in `"was": ["…"]`, and `"why"` says the reason. For 0001 to 0063 the fingerprint in `tests/migrations.test.mjs` changes too.
3. `state.txt` must come out the same. If it does not, it was not a correction: write a new migration.

## 7. When something is not right

Nothing repairs itself. Everything stops until a person has looked.

| What you see | What it means | What to do |
|---|---|---|
| An error while running, then *started and not finished* | Everything of that step was undone. *Started* was kept | `db:verify`: the state should be as before. Mend the file (it has not run, so it may change), `db:add`, push, then `npm run db:apply -- staging --after-failure "what happened"` |
| The connection dropped, no answer | It ran in full or not at all | `db:verify`. In the history: done. Not there: as above |
| *Already recorded as run* | It is there | Nothing. Take in the state with `db:verify` |
| *Not what the migrations say it should be* | Something was changed by hand, or `state.txt` is old | `db:verify` names the things. Bring them into a new migration, or take them away by one |
| *Its history is not the expected one*, or one is missing before it | One was skipped, or your code is older than the database | Get the newest code. If one really is missing, stop and ask the owner |
| *The file is not the one that was recorded* | A file changed after it ran | Put it back (section 6) |
| *This is not staging* | Wrong tab | Close it |

Never write in the history or the log by hand, run an old migration again on a hosted database, or reset one. A restored backup holds the app's
data, not this record: after a restore, make a first record again. Before anybody signs in, run the owner's list of deletions once more ([LEAVING.md](LEAVING.md), section 6).

## 8. Environments

| | Migrations | Record |
|---|---|---|
| Throwaway databases (`run-rls.sh`) | all, every time | tried there: `supabase/tests/tracking.sh` |
| Staging, used by `dev` too | AI, by `db:apply` | yes, since 27 December 2026 |
| Production | the owner only | yes, since 31 December 2026. `environments/production.json` keeps the last reading, and what was known before the record |

## 9. The first record of production

**Made on 31 December 2026**, by the owner, from release `ae0b5dc`: 0001 to 0076, after `db:verify` showed no difference. Read again straight
after: no difference. When each migration first ran is not known. What it created is in `supabase/tracking/setup.sql`; corrections are new lines in
the log, never changed ones. A restored backup does not hold the record: make it again.

## 10. Production releases later

Steps 6C to 6F, not built. Whatever carries a release out must: run only the migrations of the exact approved commit; check history, fingerprints and
state first and stop on any doubt; run and record as section 3 says; and leave recovery to the owner. Production has its record, so `db:apply -- production --approved "…"` prints one SQL that checks, runs and records, for the owner to paste.
