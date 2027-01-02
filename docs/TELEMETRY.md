# Telemetry: how Square Ump is used, and what goes wrong in it

Kept in our own database, in Sydney. No outside service sees any of it. Built in December 2026 (migrations 0071 to 0076). The dashboards are the next step and not built: this is what they will stand on.

## 1. Four things, kept apart

| | Question | Where | Who reads it | Kept |
|---|---|---|---|---|
| Business records | What is true? | the association's own tables | as the matrix says | for good |
| Change history | Who changed what? | `audit_log` | nobody through the app (AUD-1) | 400 days |
| Usage | What do people do? | `usage_*` | totals: the platform owner (USE-3). One person's: nobody (USE-4) | below |
| Faults and diagnostics | What went wrong? | `error_*`, `feedback_diagnostics` | kinds of fault: the platform owner. One report's: with a reason that is written down (FBK-3) | below |

**A number for the business comes from the business records**, never from what browsers said. Telemetry is never proof that something was saved.

## 2. Switches

Rows of `feature_flags`, all off to begin with. **Each works alone**, checked twice: the app doesn't collect or send what is off, and the database doesn't keep it whatever an app sends.

| Errors | Usage | Details | In the app's memory | Sent and kept | Old counts (`events`) |
|---|---|---|---|---|---|
| off | off | off | nothing; saves carry no number | nothing | go on |
| on | off | off | faults, failed saves | those, for 30 days | go on |
| off | on | off | screens, steps | those, for 30 days, then totals | stop |
| off | off | on | the last steps, for a report | only what someone attaches to a report, for 30 days | go on |
| on | on | off | both of the first two | both | stop |
| on | off | on | faults, failed saves, the last steps | faults, failed saves; an attached report | go on |
| off | on | on | screens, steps, the last steps | screens, steps; an attached report | stop |
| on | on | on | all | all | stop |

| | Key |
|---|---|
| Errors | `telemetry_errors`: faults, and saves that failed |
| Usage | `telemetry_usage`: visits, screens, steps |
| Details | `telemetry_diagnostics`: the tick box on a bug report |

- **Changed while an app is open:** the app hears it with the answer to its next request, lets go what waits and is no longer wanted, and asks no more. Until then it may send; the database keeps nothing. Turned *on*, an open app starts when it is next opened. *Details* is heard when the app is opened; off, the database drops what a report still attaches.
- **Not readable** (no signal, an error): all three are off.
- **An app from before a switch, or an older version still open:** the database decides, so the same rules hold.
- **Signing out, or another account:** what waits is sent at once under the name of who did it, and nothing waits for it. What can't be sent then is lost, never given to the next person.
- **On production all three stay off until the owner has approved the Privacy Policy that describes them.** Turning one off again is the way back.

**Not in the usage at all**, whatever the switches: someone who told us a date of birth that makes them under 18 (`known_minor`; nothing extra is asked to find out). Their faults are kept, as anyone's. Someone whose age we don't know is treated as an adult: *an owner's decision, open*.

### Environments

- `usage_env`: the environment is taken from the site the request came from, not from the app's word. A test database never holds `production`.
- On the test database only the test accounts (`@thirdumpire.test`) and the platform owner are recorded, by the old counts too. Everyone else there is told `out` and sends nothing.
- `internal` visits (test accounts, the platform owner) are never in a total. Associations for trying things: `usage_left_out`.
- `demo`: made-up use to build dashboards on. Only SQL can write it; no app can claim it.
- Every total, person's month and kind of fault says its environment, and `usage_totals` answers for one at a time.

## 3. How a record gets there

`js/telemetry.js` is the only file that knows how. Pages say `telemetry.begin(…)` or `telemetry.step(…)`; the store tells it how each save ended (`watch` in `js/store-supabase.js`); `js/app.js` gives it the place to send to (`connect`). Another provider would mean another `send`, and nothing in the pages.

- Records wait in memory (50 at most) and go together: when the app is put away, at 25, or after 5 minutes; 3 seconds after a fault. Nothing waits for them.
- No answer: once more under the same ids, then dropped. Three in a row: quiet for the rest of the page. Offline: nothing is tried, and nothing is written to the device. What is more than a day old by then is let go, and counted (`dropped`).
- `log_usage` is the one way in. It sets who, when and the role; checks every field against a list or a pattern; leaves out what does not fit and counts it (`dropped`). 50 records a request, 3,000 records and 60 visits a day.
- The platform owner's own visits and the automated tests' (`@thirdumpire.test`) are marked `internal` and never counted.

## 4. What is recorded

The names are in `event_names`; one that is not there is not kept. A new name is a row there, in a migration, with its `since`.
Fields: name, visit, association (only one they are in), role there, screen's name, how it ended, what the app was doing, `op_id`, milliseconds. A visit: kind of device, system, browser, their main versions, installed or browser, size in five steps, upright or flat, app version, environment.

**Never:** what anyone typed, names, email or phone, an address of a page, an error's own words, what was sent or answered, the IP address. A fault holds its type, code, and our own files, functions and lines.

- **Person:** the account number (`auth.uid()`), so two devices are one person. That is a pseudonym, not anonymous: it leads back to the account. Two email addresses are two people.
- **Visit:** one tab, until 30 minutes without anything. A reload goes on with it.
- **Active:** opened at least one screen. Starting, or refreshing by itself, is not enough. Every figure below is of those people, or of the visits in which they did.
- **A screen** counts each time someone goes to it, not when it is drawn again.
- **A flow** (`event_names.flow`): each go has its own number (`run`): begun, finished (also after midnight), put aside (saved as a draft), or neither. Two rounds, or a second go, are two. Leaving the page and coming back to the same round is the same go. Finished without a beginning is no go. A visit from an app without numbers counts its first go only.

| Figure | Of what | Adds up to all? |
|---|---|---|
| `people` | active people, once each, on however many devices | |
| `people_by_form` | *reach*: active on a phone, a tablet, a computer | no: someone can use two |
| `people_by_main_form` | the kind of device they used on most days | yes |
| `visits_by_form`, `visits_by_mode` | visits | yes |
| `people_by_mode` | *installed app*: active in the installed app at least once; in a browser at least once | no |
| `people_by_account` | `new`: their account was made in that period; `returning`: before it | yes |

A share is always of the figure of the same kind: people of `people`, visits of `visits`. A week is Monday to Sunday; summer is September to March, winter April to August.
- **Activated association:** has published its first round. Members reached are milestones of their own.

| How it ended | | A fault too? |
|---|---|---|
| `refused`, `invalid` | our own rule said no, or a field was wrong | no: that is the app working |
| `nothing` | the database changed no row | no |
| `network`, `unknown` | not sent, or no answer | no |
| `failed` | anything else, or a refusal in Postgres's own words (`warning`: the app offered what the database does not allow) | yes |

## 5. How long, and what stays

| | Kept | What |
|---|---|---|
| `usage_events`, `usage_sessions`, `error_samples`, `feedback_diagnostics` | 30 days | raw |
| `usage_people` | 13 months | one row for a person, a month and an association: a bit for each day they were active. A pseudonym. From it people of any week, month or season are counted exactly |
| `usage_features` | 13 months | who used a feature in a month, and came back to it. A pseudonym |
| `usage_sums` | 24 months | totals only: one row for a day, week, month or season |
| `error_groups` | 400 days after it was last seen | the kind of fault, nobody's name |
| `usage_days`, older rows of `usage_metrics` | their own dates (13 and 24 months) | from before 0075; nothing new is written there but the job's own signs |

Zeros aren't kept: a day that was added up and has no figure is zero, and `usage_coverage` says which days were. An association's day keeps its main totals only after 70 days; its week, month and season keep everything.

**Every night** at 16:37 UTC (2:37 am in Sydney, 3:37 am in summer) `tidy_usage` adds up each finished day not yet done, and the last two again: other time zones end later, and an app without signal sends up to a day late. Doing a day twice gives the same.

**A day that can't be added up**
1. The fault is noted (`job_failed`), and the other days go on.
2. It is tried again every night. Its raw records stay past 30 days meanwhile.
3. When its records are 37 days old they go all the same, so a fault of ours never keeps personal records without end. How many went uncounted is noted (`job_lost`).
4. From then on every total of a period with that day in it says `gaps`. It is never shown as nothing.

So raw records are kept **30 days, and up to 37 if adding up fails**. After an outage the job adds up days for half a minute a night, oldest first, and goes on the next night: the database undoes anything longer than two minutes. Past some 500 associations it needs a longer limit of its own.

`usage_coverage`: `ok`, `nothing`, `failed`, `lost`, `not run`, `before` (there was no job yet), `to come`.

**An account that is deleted** takes its visits, steps, months and features with it the next night; so does an association with those of its people. So does what was kept of someone we learn is under 18. Totals name nobody, and stay.

`events` (0015), the counts from before: the store's `track()` is the only thing that writes them, and only while *usage* is off. One row for each: the day and time, one of 14 names, the association, the kind of device, and the account number, which the database adds itself (`who`). A pseudonym, not anonymous. No end date yet, and deleting an account does not remove them: *an owner's decision, open*.

## 6. Looking into a report

1. The person gives their reference (`SU-…`). It is random, and opens nothing by itself.
2. Feedback, that report, *Technical details*: say why. The database writes it in the change history first, then shows what was attached, the faults of that visit, and which changes those saves made (section 7).
3. No details attached: the page, device and version are there as always. Without a reference nobody's records can be opened.

## 7. One save, followed through (`op_id`)

Each save the person asks for gets a random number. It goes with every request of that save as the header `x-su-op: <number>.<which request>`, and the change history keeps it beside each change it made (`audit_log.op_id`, `op_step`).

- **It proves nothing.** Who, when and which association are the database's own, as before. A number that is not one is left out, never refused.
- **Saved?** The app's record says how it ended; the history shows what changed. No answer and no change: it did not get through. No answer and a change: it did.
- **Not in the history, so said otherwise:** a report shows when their answers, their own details and the association's logo were last kept, and that it was *by this save or a later one*. PlayHQ and saves of an app from before this have no number: the report counts changes without one. How far back the history goes is shown too.
- **Nothing found is not proof** that nothing was saved, and the report never says so.
- Only sent while one of the switches is on.

## 8. What it cannot see

- A fault before `js/boot.js` runs, or inside the service worker while it runs. That it can't be registered, or can't save its files, is a fault like any other (`worker`). Not a browser that is set to allow none the first time.
- What went wrong before signing in, unless that person then signs in in the same tab (five lines, `su-early`). There is no way in for people who are not signed in, on purpose.
- Anything while the database is down. That needs a watch from outside (section 9).
- What an ad blocker or a closing phone keeps back: `dropped` counts only what the app knows of.

## 9. Not built yet

| Gap | For the platform health step |
|---|---|
| Is the site up? Is the database answering? | A check from outside every five minutes is written and waits for the owner to set it up: [MONITORING.md](MONITORING.md). Until then: once each morning (`production-checks.yml`) |
| Did the nightly jobs run? | `job_added_up` for this one; the other three leave no such sign |
| A mail when a new kind of fault appears | None is sent |
| The PlayHQ function's own errors | Only in Supabase's log, for a day |

## 10. What can be answered

| Question | | How, or what is missing |
|---|---|---|
| Active people by day, week, month, season | yes | exact, once each, also across devices and associations |
| New and returning people | yes | by when the account was made |
| Admins, umpires, both | yes | `people_by_role`: by the role in the association they were in |
| In one, two or more associations | yes | `people_by_associations` |
| Reach by device, main device, installed app | yes | section 4 |
| Screens, systems, browsers by people | whole months | a day is not kept person by person |
| Views, ways through the app, first and last screen | yes | |
| Uses of a feature, and coming back to it | yes | months |
| Adoption among those who could | partly | admins: beside who has the permission (`records`, `can`). Not whether they had a reason to that month |
| A piece of work finished, put aside, given up, how long | yes | a go with the page closed for more than one visit is given up in the first |
| Busy hours and days | yes | in the association's own time zone; all of Square Ump in Sydney's |
| Season beside season | from the second season | 24 months of totals; new and returning people only within 13 |
| Speed | yes | the middle and the slowest twentieth; steps from under 100 ms to over 2.5 s |
| Who opened the site and never signed in | no | on purpose: there is no way in without signing in |
| What someone under 18 does | no | on purpose |

**Nobody can be picked out:** fewer than 5 people, or what a total less the others would give away, comes back as `few` without a number. That is for people, for few of something in one association, and for one association among all.

`supabase/tests/usage-figures.mjs` makes up two seasons, counts every figure a second way outside the database, and compares.

## 11. What the review of December 2026 found

| | Was | Now | Test |
|---|---|---|---|
| A save begun in one association and answered in the next, or after another person signed in | told as the second one's | where and by whom it was begun is held from the start | telemetry: *another person, or another association*; *two tabs* |
| Totals over environments | mixed | each says its own | rls: USE-3 |
| What waited at sign-out | lost | sent as they sign out, under their name | telemetry: *signing out sends what was waiting* |
| Switches | a failed save went with *usage* on alone; steps were held with *details* off | independent | *all eight ways*, in telemetry and rls |
| Old counts | under-18s and testers counted | not counted | rls: USE-1 |
| People, devices, installed app | different groups in one share | section 4 | rls, usage-figures |
| Pieces of work | a second go merged with the first, midnight broke one | each go has its number | *each go at a piece of work*; usage-figures |
| Space | two rows a person a day, some 184 rows an association a day | one row a person a month, one row a day | |
