# Telemetry: how Square Ump is used, and what goes wrong in it

Kept in our own database, in Sydney. No outside service sees any of it. Built in December 2026 (migrations 0071 and 0072). The dashboards are the next step and not built: this is what they will stand on.

## 1. Four things, kept apart

| | Question | Where | Who reads it | Kept |
|---|---|---|---|---|
| Business records | What is true? | the association's own tables | as the matrix says | for good |
| Change history | Who changed what? | `audit_log` | nobody through the app (AUD-1) | 400 days |
| Usage | What do people do? | `usage_*` | totals: the platform owner (USE-3). One person's: nobody (USE-4) | below |
| Faults and diagnostics | What went wrong? | `error_*`, `feedback_diagnostics` | kinds of fault: the platform owner. One report's: with a reason that is written down (FBK-3) | below |

**A number for the business comes from the business records**, never from what browsers said. Telemetry is never proof that something was saved.

## 2. Switches

Rows of `feature_flags`, all off to begin with; each works alone. Off, the database keeps nothing, whatever an app sends, and an open app stops at its next request.

| Key | Keeps |
|---|---|
| `telemetry_errors` | faults, and saves that failed |
| `telemetry_usage` | visits, screens, steps. Off: the old counts (`events`, 0015) go on as before; on: they stop, never both |
| `telemetry_diagnostics` | the tick box on a bug report |

**On production they stay off until the owner has approved the Privacy Policy that describes them.** Turning one off again is the way back: nothing else changes.

## 3. How a record gets there

`js/telemetry.js` is the only file that knows how. Pages say `telemetry.begin(…)` or `telemetry.step(…)`; the store tells it how each save ended (`watch` in `js/store-supabase.js`); `js/app.js` gives it the place to send to (`connect`). Another provider would mean another `send`, and nothing in the pages.

- Records wait in memory (50 at most) and go together: when the app is put away, at 25, or after 5 minutes; 3 seconds after a fault. Nothing waits for them.
- No answer: once more under the same ids, then dropped. Three in a row: quiet for the rest of the page. Offline: nothing is tried, and nothing is written to the device.
- `log_usage` is the one way in. It sets who, when and the role; checks every field against a list or a pattern; leaves out what does not fit and counts it (`dropped`). 50 records a request, 3,000 records and 60 visits a day.
- The platform owner's own visits and the automated tests' (`@thirdumpire.test`) are marked `internal` and never counted.

## 4. What is recorded

The names are in `event_names`; one that is not there is not kept. A new name is a row there, in a migration, with its `since`.
Fields: name, visit, association (only one they are in), role there, screen's name, how it ended, what the app was doing, `op_id`, milliseconds. A visit: kind of device, system, browser, their main versions, installed or browser, size in five steps, upright or flat, app version, environment.

**Never:** what anyone typed, names, email or phone, an address of a page, an error's own words, what was sent or answered, the IP address. A fault holds its type, code, and our own files, functions and lines.

- **Person:** the account number (`auth.uid()`), so two devices are one person. That is a pseudonym, not anonymous: it leads back to the account. Two email addresses are two people.
- **Visit:** one tab, until 30 minutes without anything. A reload goes on with it.
- **Active** on a day: opened at least one screen. Starting, or refreshing by itself, is not enough.
- **A screen** counts each time someone goes to it, not when it is drawn again.
- **A flow** (`event_names.flow`): begun, and finished in the same visit. Not finished is abandoned.
- **Activated association:** has published its first round. Members reached are milestones of their own.

| How it ended | | A fault too? |
|---|---|---|
| `refused`, `invalid` | our own rule said no, or a field was wrong | no: that is the app working |
| `nothing` | the database changed no row | no |
| `network`, `unknown` | not sent, or no answer | no |
| `failed` | anything else, or a refusal in Postgres's own words (`warning`: the app offered what the database does not allow) | yes |

## 5. How long, and what stays

`tidy_usage` runs every night. A raw day goes only when it is 30 days old **and** has been added up; if the job misses nights, it catches up first. A day that can't be added up is noted (`job_failed`) and tried again each night; it stops nothing else, and after 37 days its raw records go all the same (0073). The job's own work is kept (`job_added_up`, `job_removed`, `job_failed` in `usage_metrics`), so a missed or failed night shows.

| | Kept | Why it cannot be worked out later from something else |
|---|---|---|
| `usage_events`, `usage_sessions`, `error_samples`, `feedback_diagnostics` | 30 days | raw |
| `usage_days` | 13 months | people of a week, a month or a season: days can't be added up to people |
| `usage_features` | 13 months | who uses a feature, and comes back to it |
| `usage_metrics` | 36 months | totals, ways through the app, flows, speed; each association's plan and size by month |
| `error_groups` | 400 days after it was last seen | which version it came with |

An account that is deleted takes its records with it the next night, and so does an association with those of its people (0074). Totals name nobody, and stay.

`events` (0015) is untouched. It has no end date yet: that needs a plan of its own.

## 6. Looking into a report

1. The person gives their reference (`SU-…`). It is random, and opens nothing by itself.
2. Feedback, that report, *Technical details*: say why. The database writes it in the change history first, then shows what was attached, the faults of that visit, and which changes those saves made (section 7).
3. No details attached: the page, device and version are there as always. Without a reference nobody's records can be opened.

## 7. One save, followed through (`op_id`)

Each save the person asks for gets a random number. It goes with every request of that save as the header `x-su-op: <number>.<which request>`, and the change history keeps it beside each change it made (`audit_log.op_id`, `op_step`).

- **It proves nothing.** Who, when and which association are the database's own, as before. A number that is not one is left out, never refused.
- **Saved?** The app's record says how it ended; the history shows what changed. No answer and no change: it did not get through. No answer and a change: it did.
- **Not covered:** tables that are not in the history (answers, own profile: AUDIT-LOGGING.md, section 3); the PlayHQ function and logo storage, which do not take the header; saves of an app from before this.
- Only sent while one of the switches is on.

## 8. What it cannot see

- A fault before `js/boot.js` runs, or inside the service worker.
- What went wrong before signing in, unless that person then signs in in the same tab (five lines, `su-early`). There is no way in for people who are not signed in, on purpose.
- Anything while the database is down. That needs a watch from outside (section 9).
- What an ad blocker or a closing phone keeps back: `dropped` counts only what the app knows of.

## 9. Not built yet

| Gap | For the platform health step |
|---|---|
| Is the site up? Is the database answering? | A check from outside every few minutes. Today: once each morning (`production-checks.yml`) |
| Did the nightly jobs run? | `job_added_up` for this one; the other three leave no such sign |
| A mail when a new kind of fault appears | None is sent |
| The PlayHQ function's own errors | Only in Supabase's log, for a day |
