# The email when an umpire pulls out

When an umpire pulls out of a game they were given in a published round, by *I can't do this* or by answering *Not available*, the association sees it on Allocate. That has always been so and stays so. An email to the association can go with it. **It is built and switched off:** nothing is sent until the owner has done section 4.

## 1. How it goes

1. The app saves the pull-out (`withdrawals`). It writes no email and promises none.
2. The database, on that row (`mail_pull_out`, migration 0083): is the feature on for this association, is there an address, are these games really this umpire's in the published copy, and was the same game and day not pulled out of before since it was published? Then one line in `mail_queue`. Whatever goes wrong here, the pull-out stands.
3. Every 5 minutes `send_pull_out_emails` gives what is due to Resend, and reads what Resend answered to the last.

| State | Means |
|---|---|
| `waiting` | due, or to be tried again at `next_at` |
| `asked` | given to Resend, no answer yet |
| `accepted` | Resend took it. **Not** that it arrived: a full or wrong mailbox shows only in Resend |
| `failed` | given up, with the reason |
| `test` | sending was not switched on. Never sent later |
| `old` | from before migration 0083, or from an app from before it. Never sent |

**In it:** the association, the umpire's name, each game's day, time, grade, teams and ground, and a link to Allocate. No email address, phone number or anything else of the umpire. The queue holds only ids. Lines that are done with go after 30 days.

**One pull-out, one email.** The line's own number goes along as a key, and Resend takes the same key once within a day.

## 2. When it can't be sent

No answer, 5xx, or a refused key: again after 5 and 15 minutes, 1, 3 and 6 hours, six tries and one day at most. A wrong address: given up at once. Given up is seen on **Feedback** (and so in the daily email about reports): one line a day for an association, with the last reason.

## 3. Sign-in codes come first

Codes, this and the daily report email share one Resend account. So this takes at most **30 a day** in all, **15** for one association and **5** from one umpire, and stops for an hour when Resend says it has too many. What does not fit waits for up to a day and then is given up; Allocate has it all the same.

## 4. Switching it on (the owner; each step on its own word)

Before: the release with migration 0083 is live, the Privacy Policy says that an association may be emailed an umpire's name and games when they pull out, and the limits in section 3 have been looked at beside the real number of sign-in codes.

1. **What is in the queue:** `select state, count(*) from mail_queue group by 1;` All of it is `old`. To remove it, now or later: `delete from mail_queue where state = 'old';`
2. **A try-out, with one association.** `select platform_set_flag('<association>', 'pull_out_email', true);` A Full Admin there now sees *Email when an umpire pulls out* under Settings, Association, and enters an address. A test umpire pulls out of a test game. Within 5 minutes the line is `test`: everything was done but the sending.
3. **For real:** `select vault.create_secret('yes', 'pull_out_email_live', 'Pull-out emails are sent');` (`resend_api_key`, `feedback_from` and `feedback_site` are there already, for the daily report email.) Pull out once more: `accepted` within 10 minutes, and the email in the mailbox.
4. Other associations one at a time, as in step 2.

**How it goes:** `select association_id, state, reason, count(*), max(created_at) from mail_queue where state <> 'old' group by 1, 2, 3 order by 5 desc;`

## 5. Switching it off

- **All of it, at once:** `delete from vault.secrets where name = 'pull_out_email_live';` What is waiting becomes `test` and never goes.
- One association: `select platform_set_flag('<association>', 'pull_out_email', false);` or its Full Admin empties the address.
- The app and pull-outs are not touched. Migration 0083 can stay with an older app.
