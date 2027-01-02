# Audit logging

What Square Ump writes down about sensitive actions, what it doesn't, and how to add to it. The rules are in [SECURITY-STANDARDS.md](SECURITY-STANDARDS.md), section 16; the part's place in the whole is SECURITY-ARCHITECTURE.md, 2.12. Built in batch 5 (migrations 0061 and 0062, December 2026).

## 1. One record

Everything is a row of `audit_log`. There is no second place.

| Field | What it holds | Set by |
|---|---|---|
| `id`, `at` | which record, when | the database |
| `actor` | the sign-in address; without one `(SQL editor)`, `(server)` or `(nightly job)` | the database, from the session (`audit_actor`) |
| `association_id` | whose; empty when it is about all of them | the row itself, or checked by the function |
| `action` | `INSERT`, `UPDATE`, `DELETE`, `REMOVED WITH REASON`, or `DOWNLOAD`, `EMAIL`, `COPY`, `ACCESS`, `IMPORT`, `SYNC`, `CONNECT`, `DISCONNECT`, `ERASE`, `CLOSE` | the database |
| `table_name`, `row_key` | what it is about, by its internal id | the database |
| `old_row`, `new_row` | of a change: before and after | the trigger |
| `op_id`, `op_step` | the save it was part of, and which request of it, when the app sent a number. Random, says nothing by itself, and proves nothing ([TELEMETRY.md](../TELEMETRY.md), section 7) | the app; the database keeps it only if it is a number of that kind |
| `new_row` of an action | only these: `outcome`, `records`, `format`, `category`, `reason`, `token`, `started`, `role` | `note_action`; anything else is refused |

- **A changed row keeps only what changed**, before and after, with the ids that say which row. An added or removed row is kept whole, because it exists nowhere else afterwards.
- **A save that changes nothing is not a change** and is not written. One exception: a member's own save, which the limit of 200 a day counts.
- **`token`** ties a repeated request to the first one. It is a random number of that one press and opens nothing.
- **`role`** is Full Admin, admin, platform owner, or Oxley Tech (the SQL editor), as it was at that moment.

## 2. What is recorded

| What | How | Before 0061 |
|---|---|---|
| Admins added, removed, permissions changed | `officers` | yes |
| Members: asked, approved, turned down, suspended, back, removed, type | `memberships` | yes |
| Appointments, and publishing them | `appointments`, `rounds` | yes |
| Games, days and grounds | `games`, `game_days` | yes |
| Rounds: published, taken back, reopened | `rounds`, `round_reopens` | yes |
| Match reports: sent, changed, reopened; removed, with the reason | `match_reports`, `report_reopens`, `remove_report` | yes |
| Pull-outs | `withdrawals` | yes |
| Meetings; attendance corrected by an admin | `meetings`, `meeting_attendance` | yes |
| The association: settings, name, plan (suspended and back), grades | `associations`, `association_settings`, `grades` | yes |
| Its season dates and groups | `seasons`, `groups` | **new** |
| Features switched on or off, for one or for all; PlayHQ limits | `association_flags`, `feature_flags`, `playhq_limits` | **new** |
| Who the platform owner is | `platform_admins` | **new** |
| Download of the members list | `DOWNLOAD` | yes, without format |
| Download of a meeting as a PDF (with attendance once there are minutes), or of a round's allocations | `DOWNLOAD` | **new** |
| An email draft to a list of members, or their addresses copied | `EMAIL`, `COPY` | **new** (0062) |
| Oxley Tech opens an association's data | `ACCESS` | **new** |
| An import: which, how many, how it ended | `IMPORT` | **new** (its rows were) |
| A PlayHQ update that changed something, or failed | `SYNC` | **new** (its games were) |
| PlayHQ connected or removed: by whom, never the key | `CONNECT`, `DISCONNECT` | **new** |
| A person deleted, in each association they were in; an association closed | `ERASE`, `CLOSE`: one line with the number of the request, never a name (0088, 0092) | **new** |
| Prices agreed, invoices written, paid, opened again or cancelled | `subscriptions`, `invoices` (0086) | **new** |

An import and a PlayHQ update get **one line for the whole**, with the number of people or games the database saw that person change meanwhile. The rows they change are in the history already, each on its own.

## 3. What is not, and why

| Table or action | Why not |
|---|---|
| `people`: someone's own profile | Theirs to change; a copy would keep private details they removed |
| `availability`, `member_answers`, `invite_details` | Everyday answers, some private. Not copied, also when an admin edits them |
| `meeting_links`, `meeting_keys`, `playhq_links` | They hold a link or a key. Connecting PlayHQ is recorded without it |
| `meeting_minutes` | Each save is recorded by `audit_minutes`: who, when, which version and whether published, not what they say |
| What a deletion or closing changes, row by row | A copy would keep exactly what has to go. The counts are in `lifecycle` |
| `lifecycle` | The record of deletions and closings itself, and of requests that were refused: random numbers, counts and steps. Nobody using the app reads it |
| `kept_agreements` | That a parent agreed, for an account that is deleted: a version and a day. Nobody changes it, and a copy would be one more place to keep it |
| `membership_ends` | Written by the database from `memberships`, which is recorded |
| `membership_years` | Written by the database from `memberships`, which is recorded |
| `game_notes` | Written with `appointments`, which is recorded |
| `terms_acceptances`, `terms_versions` | A record of its own: who accepted which version, when |
| `usage_sessions`, `usage_events`, `usage_days`, `usage_features`, `usage_metrics`, `usage_people`, `usage_sums`, `usage_left_out`, `error_groups`, `error_samples`, `event_names` | The telemetry (docs/TELEMETRY.md): what the app says happened, kept apart from this history on purpose, and never proof of what someone changed |
| `feedback_diagnostics` | What someone attached to a report. Opening it is recorded (`ACCESS`) |
| `feedback`, `events`, `mail_queue`, `sync_runs`, `daily_adds`, `playhq_turns`, `playhq_use`, `import_turns`, `report_locked`, `round_locked`, `audit_log` | The app's own working tables and logs. (`mail_queue`: what became of an email about a pull-out; the pull-out itself is recorded with `withdrawals`, and the address with `associations`) |
| Opening pages, searching, a member's own replies to meetings | Ordinary use. Recording it would be watching people |
| A refused attempt | It changes nothing, and the refusal undoes its own record. Supabase's API log has the request for a short time |
| Copying an invitation link; the platform owner answering one person's feedback | No list of people is taken out |

`access.sql` compares this list with the database: a new table fails until it has the trigger or is added here and there.

## 4. Downloads

1. The app asks `record_export(association, list, ref, how many, format, token)`.
2. The database checks the permission (members: Full Admin; attendance: Meetings; allocations: Allocate), that the meeting or round is that association's, and no more than 200 a day.
3. It writes the record with outcome `allowed`. Only then the app makes the file.

- **`allowed` is all we know.** The file is made in the browser. Whether it was saved is not known and never claimed. The number is the app's, so it is what the person's app said.
- **It is a record of using the button, not a wall.** An admin may read the list to see it on the screen, and someone who skips the app could copy it without this record. What they can read is decided by the matrix.
- **No record, no file**, for members and attendance. **Allocations are the exception**: that page works without a connection and the file holds what is on the screen, so the PDF is made and the record is sent beside it. Offline, it is missing.

**Email and copy** (owner, 26 December 2026) use the same function, with `email` or `copy` as the format. For Full Admins, who are the only ones offered it: Email these (Members), Email not answered (Availabilities), Email not submitted (Reports), Copy umpire emails and Open email draft (the report of a round still to be played).

- **Recorded:** who, which association, when, which list, `EMAIL` or `COPY`, for how many people, outcome `started`. A draft too long for the mail program copies the addresses instead, and is recorded as `COPY`.
- **Never:** the addresses, the subject or text, or what is on the clipboard. **`started` doesn't say an email was sent**: that happens in the admin's own mail program.
- **Beside the act, not before it** (`noteList`): browsers allow the clipboard and the mail program only straight after the press. Without a connection the record is missing.

## 5. Oxley Tech looks at an association's data (PLT-2)

Only for support, security or the law. Before looking:

```sql
select owner_access('<association id>', 'support', 'Ticket 12');   -- or 'security', 'law'
```

- **With the platform owner's own sign-in** the database keeps this: no settings, dates, groups or grades of an association can be read until it is written down. It opens that association only, for that person only, for an hour. The same reason within the hour is one record. Members, reports and appointments are not open to that sign-in at all.
- **In the Supabase dashboard** nothing can make us run it: that account can read every table. There it is a rule we keep, by hand, before the first look. So the history shows what was written down, and **can't prove that nothing else was looked at**. Changes made there are recorded like any other, as `(SQL editor)`; the dashboard doesn't say which person it was.
- The nightly backup, and a backup opened on the owner's computer, are also outside it.
- **The reason** is a ticket number or a few words, never a person's name. An email address in it is refused.
- Setting up an association, its plan and its features is ordinary administration: recorded as a change, no reason asked.

To see it: `select at, actor, new_row from audit_log where action = 'ACCESS' order by at desc;`

## 6. When something goes wrong

| What happens | What is recorded |
|---|---|
| The record can't be written | The change is undone too, or the download refused. Exceptions: the allocations PDF, and emailing or copying a list (section 4) |
| A change is refused or fails | Nothing: it didn't happen |
| The same request arrives twice | One download record for one token; one access record for one reason in the hour; an import's end is written once |
| An import is stopped by the person | `stopped`, with what was saved |
| An import or PlayHQ update fails | `failed`, with what was saved before it |
| The tab is closed in the middle | `not finished`, written when someone starts the next one, or in the night |
| A PlayHQ update finds nothing new | Nothing |

## 7. Who may read it

Nobody through the app: not members, admins, Full Admins, nor the platform owner's app sign-in (AUD-1). The platform owner reads it in the Supabase dashboard. Nobody changes it (AUD-2); only the nightly trim removes from it. There is no page for it, on purpose.

Full Admins don't see their own association's history for now (owner, 26 December 2026). An Activity history page is backlog 15.

## 8. How long, and how large

400 days on production, 7 on staging (`trim_audit_log`, nightly). The new kinds are kept as long as the rest; the Privacy Policy says about 400 days.

Measured on a made-up round of 40 games with two umpires each, before and after 0061:

| Action | Rows before | Rows after | Size before | Size after |
|---|---|---|---|---|
| First save | 160 | 160 | 54 KB | 55 KB |
| Saved again, 3 umpires changed | 280 | 6 | 105 KB | 2 KB |
| Saved again, or updated from PlayHQ, nothing changed | 280 | 0 | 105 KB | 0 |
| Published | 81 | 81 | 51 KB | 28 KB |
| A member suspended | 1 | 1 | 0.9 KB | 0.2 KB |

**Estimate for 400 days.** Assumed: 100 active users make one association; 26 rounds a year of 40 games with two umpires; each round saved five times and updated three times; a report for every game, half of them changed once; ten meetings; 50 downloads. That is about 13,000 records and 7 MB, and 1.2 MB of indexes (90 bytes a record, as measured on staging).

| Active users | Records | With indexes | The same use before 0061 |
|---|---|---|---|
| 100 | 13,000 | 8 MB | 35 MB |
| 1,000 | 130,000 | 80 MB | 350 MB |
| 5,000 | 650,000 | 400 MB | 1.8 GB |
| 10,000 | 1.3 million | 800 MB | 3.5 GB |

An estimate, not a promise: match reports with long answers weigh most. Look at the real size at 1,000 users.

## 9. Never in a record

Passwords, sign-in codes, tokens that open something, cookies, keys (PlayHQ, Supabase, email), the contents of a file, whole requests, or more about a person than which one it is. `note_action` refuses fields it doesn't know, anything with an email address in it, and more than 600 bytes. The rows of audited tables are the exception: an added or removed member or admin is identified by their address, as it always was.

## 10. Adding to it

1. **A table admins change:** in its migration, `create trigger audit_<table> after insert or update or delete on <table> for each row execute function write_audit()`.
2. **An action that changes no row:** a definer function that checks who asks and that the thing is that association's, then `note_action(aid, what, about, ref, details)`. A new `what` or field is added to `note_action`, on purpose.
3. **A download:** `await store.recordExport(…)`, then the file. A new list gets its permission in `record_export`. An email or copy: `noteList` in the same press.
4. **A long job:** `oneAtATime`, which says how it ended, and `note_turn`.
5. **Neither fits, or it needn't be recorded:** a line in section 3 with the reason.
6. **Tests:** who may, who may not, what is in it, and that nothing private is.
