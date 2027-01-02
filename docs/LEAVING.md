# When a person or an association leaves

How Oxley Tech deletes a person's account (PRO-9), hands an association a copy of its records, and closes it (ASC-7). Built in migrations 0087 and 0088. **Nothing here happens by itself, and nobody using the app can do any of it.** Each real case needs the owner's own word for that one case ([RELEASE-GOVERNANCE.md](RELEASE-GOVERNANCE.md)). Claude prepares; the owner runs it in production's SQL editor.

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
| That a parent agreed to the Terms | stays, without a name | – |
| Change history | goes by itself after about 400 days, older details included | the same |
| Backups | go within 35 days | the same |

Two people with one name are two people: everything goes by the address and a number of its own, never by the name. A new account with an old address starts with nothing.

## 2. Opening it, for a day

Without this the last step of each says no. It closes by itself after 24 hours.

- Open: `delete from vault.secrets where name = 'lifecycle_open'; select vault.create_secret('yes', 'lifecycle_open', 'Deleting and closing, for 24 hours');`
- Close sooner: `delete from vault.secrets where name = 'lifecycle_open';`

Everything else below can be used while it is shut: previews only read.

**The list of what was done.** Each deletion and closing answers with one line: random numbers and counts, no name and no address. Keep it outside the database, in a file of its own with your keys, **on the same day**: it is what makes a restored backup forget again (section 6). All of them, if one was missed: `select * from platform_lines();`

## 3. A person asks to be deleted

1. **Is it them?** The request comes from the address of the account, or they answer a message you send to it. Never from the name alone. Never ask for a passport. Under 18: a parent or guardian, or a young person who understands it. Somebody who can't reach that mailbox any more: ask for two things only they know (say, a game they umpired and who with) and decide with care. Give the request a number (*Ticket 12*). It is written down; the address is not.
2. **Look:** `select * from platform_person_preview('them@example.com');` It reads and changes nothing. *Who*: the person, whether somebody else has the same name, under 18 or not. *Stays*, *Goes*, *To look at by hand*. **IN THE WAY** comes first:
   - the only Full Admin: the association names another one first
   - published games to come: they pull out, or the association takes them off
   - two accounts with one address, or the platform owner: ask Claude
3. **By hand, if it says so:** the name in reports or minutes that others wrote (the association decides; nothing is rewritten silently), an office bearer's name that was typed in, an open bug report of theirs to read first. Tell the association if they were its contact or alert address.
4. **A backup of today**, and last night's is good: Actions, Backup, green.
5. **Open it** (section 2), make the preview again and take its `CODE`.
6. **Delete:** `select platform_delete_person('them@example.com', '<the code>', 'Ticket 12');` All of it or nothing. *The preview is out of date*: something changed since; look again.
7. **Keep the line** (section 2). **Check:** the preview again says *Nothing*. Open one of their past games: the name is there.
8. **Tell them,** then delete the request's address from your own mail when you no longer need it.

**What can't be reached,** and what to tell them: an app that is still open on their phone shows what it has until it asks for something, then they are signed out, within the hour at most; the installed app keeps saved appointments for 14 days at most, or until they sign out; unsent drafts are only on their own phone; a list somebody downloaded, or an email somebody received, is theirs. Supabase's and Cloudflare's own logs go by themselves.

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
   From now on it is read-only. They have 14 days to think it over. *Stop:* `select platform_closing_stop('<id>', '<why>');` and it goes on as before. *Sooner,* only when they ask: `platform_closing_sooner('<id>', '<why>')`.
2. **Tell its members,** or make sure the association does: what closes, when, and that their account and their statistics stay.
3. **The copy** (section 4, from a backup made after step 1), and write it down with the line the tool prints (`platform_export_given`). They don't want one: `select platform_export_not_wanted('<id>', '<who said so and how>');`
4. **A backup** made after step 1, of the last 36 hours: `select platform_closing_backup('<id>', '2027-01-31-0230.tar.age');`
5. **Look:** `select * from platform_closing_preview('<id>');` Nothing may be **IN THE WAY**: the 14 days, the copy, the backup, a published round to come, or something that changed since the copy.
6. **Open it** (section 2) and **close:** `select platform_close('<id>', '<its name, typed out>', '<the code>');` Past games, reports and names are compared before and after, in the same step. One difference and nothing is closed.
7. **Keep the line.** By hand: its logos in Supabase under Storage, its web address in Cloudflare, open invoices settled or cancelled.
8. **Check:** the preview says *Closed*; a former member still sees their statistics; tell them it is done. The Privacy Policy promises 90 days at most from the end of the subscription.

## 6. After a restored backup

A backup from before a deletion still holds what was deleted. So, **before anybody signs in** to a restored database, and after `after-restore.sql`:

1. Open it there (section 2).
2. For each line of your list from after the day of that backup, **associations first**, then people: `select platform_repeat('<the line>');`
3. Each answers with its line, or *Nothing to do*. *Another account has this address now* or *another association has this id*: nothing was changed; ask Claude.

It goes by random numbers alone. Whoever registered since, with the same address or the same name, is never touched. Doing it twice does nothing the second time. Copying single rows back out of a backup: leave out everybody on the list.

## 7. What keeps it safe

- An association can't be deleted with `delete from associations`, by anyone, in a restored database either.
- None of these functions can be called by anyone using the app, by the platform owner in the app, or with the app's server key. The last steps also need section 2 and a code from a preview that is still true.
- One of these at a time. If something else is busy with the same rows it gives up after 5 seconds and nothing has happened.
- The change history gets one line with the number of the request, never a name.

**Tests:** `supabase/tests/lifecycle.sh` (also in Database security): a deletion, a closing, an interruption, two at once, and a backup restored and made to forget again. `scripts/backup/test.sh`: the same guard in a real restore. `tests/lifecycle-export.test.mjs`: the copy.
