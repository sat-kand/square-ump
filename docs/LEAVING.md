# When a person or an association leaves

How Oxley Tech deletes a person's account (PRO-9), hands an association a copy of its records, and closes it (ASC-7). Built in migrations 0087, 0088 and 0092. Go through it once with made-up people first: `npm run rehearse` (Docker Desktop running; about 10 minutes, nothing real is touched). **Nothing here happens by itself, and nobody using the app can do any of it.** Each real case needs the owner's own word for that one case ([RELEASE-GOVERNANCE.md](RELEASE-GOVERNANCE.md)). Claude prepares; the owner runs it in production's SQL editor.

## 1. What stays and what goes

| | A person is deleted | An association closes |
|---|---|---|
| Past games, rounds, seasons, who umpired them | stay, with the name | stay, with the names and the association's |
| Match reports | stay, with the name | stay |
| Pull-outs | the game and the day stay, for the statistics; the reason goes | the same |
| Statistics | the same numbers as the day before, for everybody | the same; former members still find theirs under Statistics |
| Names in published minutes | stay | stay, and nobody reads the minutes in the app any more |
| Email, mobile, date of birth, address, accreditation, answers | go | the association's copy goes. A person's own account is theirs and stays |
| Somebody the association entered who never signed in and is in no other association | – | details go; the name stays if they umpired there |
| Availability, membership and its years, games to come, drafts | go | go |
| Admin rights, sign-in | go, at once | the admins there; their accounts stay |
| Contact, web address, logo, office bearers, settings, PlayHQ key | – | go (logo and web address by hand) |
| Invoices | – | stay, with what was agreed |
| That a parent agreed to the Terms | the version and the day stay, apart from the name and the games (section 9) | – |
| Change history | goes by itself after about 400 days, older details included | the same |
| Backups | go within 35 days | the same |
| Files | the association's logo is the association's, and stays (section 3, step 2) | its logos go, by hand |

Two people with one name are two people: everything goes by the address and a number of its own, never by the name. A new account with an old address starts with nothing.

## 2. Opening it, for a day

Without this the last step of each says no. It closes by itself after 24 hours.

- Open: `delete from vault.secrets where name = 'lifecycle_open'; select vault.create_secret('yes', 'lifecycle_open', 'Deleting and closing, for 24 hours');`
- Close sooner: `delete from vault.secrets where name = 'lifecycle_open';`

Everything else below can be used while it is shut: previews only read.

**The list of what was done.** Each deletion and closing answers with one line: a number that counts up, the exact moment, and random numbers. No name and no address. Put it at the end of a plain text file of its own, outside the database, with your keys, **on the same day**: it is what makes a restored backup forget again (section 6). Never take a line out. All of them, if one was missed: `select * from platform_lines();`

## 3. A person asks to be deleted

1. **Is it theirs?** Give the request a number (*Ticket 12*). It is written down; the address is not. One of three has to be true, and you give it with the deletion:
   - `'mailbox'`: they answered a message that **you** sent to the address of the account. Not: an email that only says it comes from there.
   - `'parent'`: under 18, a parent or guardian asks, and the answer came from the address of the account or from the mobile on the record. A young person who understands it may ask themselves, from the mailbox.
   - `'recovery'`: they can't reach that mailbox any more, and it was settled as below.

   **Never enough, alone or together:** a name, a date of birth, their matches, grounds, dates or partners, an old screenshot. Others in the association know those. Never ask for a passport or a licence.
2. **Look:** `select * from platform_person_preview('them@example.com');` It reads and changes nothing. *Who*: the person, whether somebody else has the same name, under 18 or not. *Stays*, *Goes*, *To look at by hand*. **IN THE WAY** comes first:
   - the only Full Admin: the association names another one first
   - published games to come: they pull out, or the association takes them off
   - a file they uploaded. Supabase does not let an account go that still owns files, and only its own pages may change them. The preview says which file, whether it is used, and what to do: the association's logo is chosen again by another Full Admin, or downloaded, deleted and uploaded again under the same name in the dashboard; an old one is deleted there. All files, and whose they are: `select * from platform_files();`
   - two accounts with one address, or the platform owner: ask Claude
3. **By hand, if it says so:** the name in reports or minutes that others wrote (the association decides; nothing is rewritten silently), an office bearer's name that was typed in, an open bug report of theirs to read first. Tell the association if they were its contact or alert address.
4. **A backup of today**, and last night's is good: Actions, Backup, green.
5. **Open it** (section 2), make the preview again and take its `CODE`.
6. **Delete:** `select platform_delete_person('them@example.com', '<the code>', 'Ticket 12', 'mailbox');` All of it or nothing. *The preview is out of date*: something changed since; look again.
7. **Keep the line** (section 2). **Check:** the preview again says *Nothing*. Open one of their past games: the name is there.
8. **Tell them,** then delete the request's address from your own mail when you no longer need it.

**What can't be reached,** and what to tell them: an app that is still open on their phone shows what it has until it asks for something, then they are signed out, within the hour at most; the installed app keeps saved appointments for 14 days at most, or until they sign out; unsent drafts are only on their own phone; a list somebody downloaded, or an email somebody received, is theirs. Cloudflare's own logs go by themselves.

**Supabase's own record of sign-ins** (`auth.audit_log_entries`) can hold the address. It is Supabase's table and Supabase describes no way to take lines out, so this leaves it alone and the preview says how many there are. What Supabase does offer is to stop writing it: in the dashboard, Authentication, Audit Logs, *Write audit logs to the database*. Whether to switch that off, and to ask Supabase's support about the lines that are there, is the owner's decision before the first real deletion. Only Oxley Tech can read them.

### They can't reach the mailbox any more

Only the owner decides this, for one case at a time, and never in a hurry. Nothing is deleted while it is open.

1. **Two things that don't depend on each other**, both from what was on record *before* they wrote:
   - you ring the mobile on their own record (not a number from the request), and they confirm the request's number and what is to be deleted;
   - a Full Admin of an association they belong to, whom you write to at the address the app has, confirms in writing that they spoke to this person, by phone or in person, about this request.
   If one of them can't be had, a second association's Full Admin may stand in for the mobile. The person who asks can't be the one who confirms.
2. **Tell the old address** that a deletion was asked for, and wait 14 days. An answer that it was not them ends it.
3. **Write down** in your own notes: the number, which two things, the days, your decision. Then go on with step 2 above, and `'recovery'`.

**More care, and when in doubt no:**

| | |
|---|---|
| Under 18 | A parent or guardian, confirmed by a Full Admin who knows the family. Never on the young person's word alone by this road |
| Two people claim the account, or separated parents disagree | Nothing is deleted until they agree in writing, or a court says so. Ask a lawyer |
| The mailbox may be in somebody else's hands | `'mailbox'` no longer counts. Ring the mobile on the record first. If they still have access to the app, they sign out everywhere by changing the mailbox's password |
| They are in several associations | A Full Admin of each is told before, that the name stays and the details go. One who doubts it is them stops it |
| Somebody asks for another person | Only a parent or guardian, or someone with a written authority you can check. Somebody has died: the executor, and ask a lawyer |

**It can't be settled:** it is refused, kindly, and written down so that it can be found again: `select platform_not_deleted('Ticket 12', 'not shown to be theirs');` (or `'two people claim it'`, `'asked by somebody else'`, `'their mailbox may be in other hands'`, `'a parent has to ask'`, `'taken back'`). No name, no address. They may come back with more. All of them: `select asked_at, steps ->> 'ref', steps ->> 'refused' from lifecycle where steps ? 'refused';`

None of this changes how anybody signs in.

### A name, or something sensitive, in published minutes

Names stay in published minutes for now (the owner, 2 January 2027; a lawyer still looks at it). Somebody can always ask for a passage about them to be looked at: a number, and make sure it is them; read only that passage; ask the association's Full Admin in writing what they think; the association changes its own minutes in the app. Health, family, discipline, money and anything about somebody under 18 comes out unless there is a reason to keep it, and you say so to the association. If the association is closed, it is done by hand for that one case, with the owner's word. Write down the number, the meeting and what was decided, not the passage.

**It stopped half way.** It can't be half done. If the answer never came: run step 2. *Nothing*: it was done, and `platform_lines()` has the line. Otherwise start again.

## 4. A copy for the association

It can be asked for at any time, also without closing. Full Admins only.

1. Open a backup of last night on your own computer: `scripts/backup/open.sh <file> <your key file>` ([README](../README.md#backups)). It prints an address.
2. `EXPORT_DB='<that address>' node scripts/lifecycle/export.mjs <association id>` It writes one zip in `~/Square Ump copies`: a table for each list (`.csv`, opens in Excel, Google Sheets and Numbers), `everything.json`, `manifest.json` with the number of lines and a fingerprint, and `READ ME.txt`, which explains every column. It counts every line again and refuses to call a copy complete when one is missing. A cell that looks like a formula is made text.
3. Not in it: another association's anything, account numbers, keys, sign-in, Oxley Tech's notes, and details a person never shared with that association.
4. **Hand it over** so that only the Full Admin who asked can open it: a password-protected zip or a shared folder for their address alone, and the password by phone. Never as a plain attachment. Ask them to say that it opened.
5. **Delete** your own zip and run `scripts/backup/open.sh --close`, once they have said so and at the latest after 7 days.

## 5. An association closes

Read-only is enough for a pause: suspend it instead (`update associations set plan = 'suspended' where id = '…';`). Closing is for good.

1. **Asked for in writing** by a Full Admin, and confirmed by a second person of its committee. Write down roles, not names:
   `select platform_closing('<id>', '<asked on>', 'Full Admin', '<confirmed on>', 'President', 'Ticket 20');`
   From now on it is read-only. They have 14 days to think it over. *Stop:* `select platform_closing_stop('<id>', '<why>');` and it goes on as before.
   *Sooner* takes three things, all written down: their own request for it, checked like the first one; why; and the owner's approval of this one case. `select platform_closing_sooner('<id>', '<where their request is>', '<why>', '<your approval and the day>');` Without all three it refuses.
2. **Tell its members,** or make sure the association does: what closes, when, and that their account and their statistics stay.
3. **The copy** (section 4, from a backup made after step 1), and write it down with the line the tool prints (`platform_export_given`). They don't want one: `select platform_export_not_wanted('<id>', '<who said so and how>');`
4. **A backup** of the last 36 hours, made at least half an hour after step 1 (the name says when the file was locked, some minutes after the moment it holds): `select platform_closing_backup('<id>', '2027-01-31-0230.tar.age');`
5. **Look:** `select * from platform_closing_preview('<id>');` Nothing may be **IN THE WAY**: the 14 days, the copy, the backup, a published round to come, or something that changed since the copy.
6. **Open it** (section 2) and **close:** `select platform_close('<id>', '<its name, typed out>', '<the code>');` Past games, reports and names are compared before and after, in the same step. One difference and nothing is closed.
7. **Keep the line.** By hand: its logos in Supabase under Storage, its web address in Cloudflare, open invoices settled or cancelled.
8. **Check:** the preview says *Closed*; a former member still sees their statistics; tell them it is done. The Privacy Policy promises 90 days at most from the end of the subscription.

## 6. After a restored backup

A backup from before a deletion still holds what was deleted. So, **before anybody signs in** to a restored database, and after `after-restore.sql`:

1. **Your list.** Open your text file and copy **all of it, every time**. Don't pick lines by their day: a deletion at 10 am is missing from that night's backup at 2 am, and the name of a backup file is not the exact moment it holds. A line that is not needed does nothing.
2. **Look:** `select * from platform_repeat_check('<the whole list>');` It only reads. *STILL HERE*: back with the backup. *gone*: fine.
3. **Open it there** (section 2), then: `select * from platform_repeat_list('<the whole list>');`
4. **Read the last row.**
   - **FINISHED**: done. Run step 2 again: every line says *gone*. Now people may sign in.
   - **NOT FINISHED**: nobody signs in yet. Every row that needs something says what. *Your list has no line 3*: find it, then paste everything again. *This line is not whole*: copy it again from your file. Anything else: ask Claude.
5. **Look at what it tells you beside that.** An older backup can have somebody on games to come, or as the only Full Admin, which was settled before the deletion. Their details go all the same; the association fills the place and names a Full Admin.

**A line is missing and can't be found.** The same lines are in the database that was lost, if it can still be read, and in every backup made after that deletion: `select * from platform_lines();` there. If it is nowhere: read through the people who were active before the backup and compare with your own notes of requests, before anybody signs in.

It goes by random numbers alone. Whoever registered since, with the same address or the same name, is never touched. It can be stopped and run again at any point: what is done stays done, and doing it twice changes nothing. Each line is done as of its own moment, by each association's own clock, whatever day the restore is. Copying single rows back out of a backup: leave out everybody on the list.

## 7. What keeps it safe

- Files, sign-in logs and other things that are Supabase's are never changed from here, but the account itself, which Supabase says may be deleted in SQL.
- An association can't be deleted with `delete from associations`, by anyone, in a restored database either.
- None of these functions can be called by anyone using the app, by the platform owner in the app, or with the app's server key. The last steps also need section 2 and a code from a preview that is still true.
- One of these at a time. If something else is busy with the same rows it gives up after 5 seconds and nothing has happened.
- The change history gets one line with the number of the request, never a name.

## 8. What goes by itself at night

Agreed before, and unchanged: the change history after 400 days, telemetry, answers of the email service.

**New, and off:** old usage counts (`events`) after 13 months, and the account's number on the counts of an account that is gone. Putting the release on a database removes nothing, and no night does, until you switch it on.

- **Look:** `select * from platform_cleanup();` How many, from when to when, and whether it is on. It only reads.
- **On:** `select vault.create_secret('yes', 'old_counts_cleanup', 'Nightly removal of old usage counts');` The next night (about 3 am in Sydney) takes what the preview shows, and each night after that what has become too old.
- **Off:** `delete from vault.secrets where name = 'old_counts_cleanup';` It stops at once. What is gone comes back only from a backup, for 35 days.
- After a restore it is off.

The proposed Privacy Policy says that these counts are kept for 13 months at most. So it is switched on **before or on the day** that policy applies, not later.

## 9. That a parent agreed

When somebody under 18 is deleted, that a parent or guardian agreed stays: the version of the Terms and the day, in a table of its own (`kept_agreements`), under a random number that is in no other place. No name, address, game or number of the request beside it, and nobody using the app can read it.

**It is not anonymous.** Whoever can read the database and knows on which day somebody joined, or sees when a row was added, may work out whose it is. It is treated as personal information.

**For a lawyer, before the first young person is deleted:** is it needed at all; if so, does it have to lead back to a person to be of use (now it does not, so it can only be matched by what the family says); and for how long. Until then it stays, as little as this. Taking it all out later is one line: `delete from kept_agreements;`

**Tests:** `supabase/tests/lifecycle.sh` (also in Database security): a deletion, a closing, an interruption, two at once, and a backup restored and made to forget again. `supabase/tests/recovery.sh`: a deletion on the day of the backup, several of them, around midnight, in other time zones, when the clocks change, a list with a line missing or broken. `supabase/tests/rehearse.sh`: the rehearsal. `scripts/backup/test.sh`: the same guard in a real restore. `tests/lifecycle-export.test.mjs`: the copy.
