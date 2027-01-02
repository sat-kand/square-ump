# The email when an umpire pulls out

When an umpire pulls out of a game they were given in a published round, by *I can't do this* or by answering *Not available*, the association sees it on Allocate. That has always been so and stays so. An email to the association can go with it. **It is built and switched off:** nothing is sent until the owner has done section 6.

## 1. How it goes

1. The app saves the pull-out (`withdrawals`). It writes no email and promises none. **The pull-out never depends on the email.**
2. The database, on that row (`mail_pull_out`, migrations 0083 to 0085): is the feature on for this association, is there an address, are these games really this umpire's in the published copy, and has this game and day not been pulled out of since the round was last published? Then one line in `mail_queue`, one email for each pull-out. The database sets when a round was published and when a pull-out was made.
3. Every minute `send_pull_out_emails` reads what Resend answered and gives it up to **5** more: the soonest game of each association first, the associations in turn.

**There is no number a day**, for a person, an association or everybody. The 5 a minute is pace only: 100 pull-outs take about 20 minutes, 300 about an hour. What does not go now waits.

## 2. States

| State | Means |
|---|---|
| `waiting` | due, or to be tried again at `next_at`. With a `reason`: delayed, and why |
| `asked` | given to Resend, no answer yet |
| `accepted` | Resend took it. **Not** that it arrived: a full or wrong mailbox shows only in Resend |
| `failed` | not sent and not going to be, with the reason |
| `expired` | the game is over or gone. Never sent late |
| `test` | queued while sending was not switched on. Never sent later |
| `old` | from before migration 0083, or added by an app from before it. Never sent |

A game day is **over** three hours after its start, or at the end of the day where no time is known (the association's own time).

## 3. When it can't be sent

| What happened | Then |
|---|---|
| No answer, a slow answer, or Resend's own fault (408, 500, 502, 504, or 409 *still busy with it*) | It may have been sent: **in doubt**. Again after 5 and 15 minutes, 1, 3 and then every 6 hours, always as the very same request, which Resend recognises for a day and doesn't send twice |
| Resend can't take it now (503) | The same times, without doubt, while a game is ahead |
| The database itself never sent it (it still lies in its outbox after 15 minutes) | Taken back out, and tried again without doubt |
| A refused key (401, 403) | The same, so that mending the key sends what waits |
| Too many a second | Again after 2 minutes, one first |
| The day's quota used up | Nothing for an hour, then one to see |
| The month's quota used up | Nothing for 6 hours, then one to see |
| A wrong address or other refusal for good (other 4xx) | `failed` at once |
| In doubt for 23 hours | `failed`, *may have been sent*. Looked at just before each try, so also when the job stood still meanwhile. Later, Resend would no longer recognise it and could send it twice |
| In doubt, and the association's address has changed | `failed`, *may have been sent, to the address before*: the new address is not told what the old one may have been. Look in Resend, then tell the association |
| The game over or gone first | `expired` |

**What is seen.** Under **Feedback** (and so in the daily email about reports): one line a day for an association when emails failed or expired unsent, and one when some have waited more than an hour. If the day's Resend quota is used up, that daily email can't go either: look at Feedback.

**A run that is cut off** is undone as a whole, and the next one does it again. Only one run works at a time.

**To try a failed one again**, after mending the cause (the owner, on production):
`update mail_queue set state = 'waiting', next_at = now(), tries = 0, reason = null where state = 'failed' and reason in ('Resend said 422', 'Resend said 400') and created_at > now() - interval '7 days';`
Every check is made again before it goes. Do not do this for *may have been sent*: look in Resend first.

**Stopped there and then** when the feature is switched off, the address is taken out or the association is suspended or closed: what waits becomes `failed` at once (*may have been sent*, where it was in doubt), and switching on again does not bring it back. An invoice that is not paid stops nothing that was already waiting.

## 4. Privacy

**In the email:** the association's name, the umpire's name (also in the subject), each game's day, start time, grade, teams and ground, when they pulled out, and a link to Allocate. No email address, phone number, date of birth or reason.

**In `mail_queue`:**

| Column | Holds |
|---|---|
| `association_id` | which association |
| `to_email` | the association's address: when queued, then the one actually used |
| `message` | the umpire's number in the association and the ids and dates of the games. No name |
| `withdrawal_id` | the pull-out (its id contains the umpire's number) |
| `state`, `reason`, `tries`, `next_at` and other times, `request` | how it went |
| `sender` | empty for these lines (old lines may hold the email address of the person whose app added them) |

**Elsewhere for a while:** while a request waits to go, the database's request queue (`net.http_request_queue`) holds the whole email and the address; Resend's answer is kept some hours in `net._http_response`. **Resend** receives the address, subject and text and keeps its own records of them ([privacy policy](../js/legal.js), section 5, names it and where it works).

**Who can read it:** nobody signed in to Square Ump, whatever their role. The owner, in the database's SQL editor. It is in the nightly encrypted backup.

**How long:** `accepted`, `failed`, `expired` and `test` lines go after 30 days (backups as the policy says). `old` lines stay until the owner removes them.

**Who gets it** is decided by the database: only the address a Full Admin of that association has set, read at the moment of sending. Changing it sends what still waits to the new address, but never one that is in doubt (section 3). Square Ump does not check that the address belongs to the association.

## 5. Sign-in codes share the Resend account

Codes, these emails and the daily report email share one Resend account and its quota. On the free plan that is **100 a day and 3,000 a month**, emails received counted too. Since no pull-out is held back by a number, **enough pull-outs in one day can use up the quota, and then no sign-in code can be sent until it resets.** Pacing leaves room in each second but cannot keep part of a day's quota for codes, and nothing here promises it. A paid Resend plan removes the daily quota (its monthly one stays); that is the owner's decision. Check the plan and today's use under Resend, Settings, Usage, before switching on.

## 6. Switching it on (the owner; each step on its own word)

Before: the release with migrations 0083 to 0085 is live, the Privacy Policy says what is emailed, and section 5 is decided.

1. **The recipient.** Ask the association, outside Square Ump, for the address and who reads it. Check it letter by letter.
2. **What is in the queue:** `select state, count(*) from mail_queue group by 1;` All of it should be `old`. To remove it: `delete from mail_queue where state = 'old';`
3. **Dry run.** `select platform_set_flag('<association>', 'pull_out_email', true);` A Full Admin enters the address under Settings, Association. A test umpire pulls out of a test game. Within 2 minutes the line is `test`: everything was done but the sending.
4. **The first real one.** `select vault.create_secret('yes', 'pull_out_email_live', 'Pull-out emails are sent');` (`resend_api_key`, `feedback_from` and `feedback_site` are there already.) Nothing from before this moment goes. With a test umpire and a game a few days off, pull out once.
5. **Check it:** the line is `accepted` within 5 minutes, Resend's log shows it delivered, and the association confirms the mailbox has it and that the names and time are right.
6. Other associations one at a time: steps 1 and 3, then one look after their first real one.

**How it goes:** `select association_id, state, reason, count(*), max(created_at) from mail_queue where state <> 'old' group by 1, 2, 3 order by 5 desc;`

## 7. Switching it off, and getting back

- **All of it, at once:** `delete from vault.secrets where name = 'pull_out_email_live';` What waits becomes `test` within a minute and never goes, even if switched on again.
- **One association:** `select platform_set_flag('<association>', 'pull_out_email', false);` or its Full Admin empties the address. Stopped at once.
- **One already given to Resend can't be called back.**
- **Wrong recipient:** switch off first, then correct the address, then switch on. Tell the owner: a name and games reached somebody they should not have.
- The app and pull-outs are not touched. Migrations 0083 to 0085 can stay with an older app. To stop the job altogether: `select cron.unschedule('pull-out-email');`
