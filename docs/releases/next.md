# The saved appointment when the server is in trouble, and pull-outs said as they are

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **My appointments when Square Ump does not answer.** With a signal but a server that refuses for now or never answers, the appointment saved on the phone shows within 10 seconds, as it already did without a signal. Until now it said *This page could not be shown*, or *Loading* without end. This also holds when the sign-in ran out meanwhile: nobody is signed out by an outage.
- **The line at the top** says which of the two it is, when the copy was saved, and that it may be out of date, with *Try again*. When the server is back the page is read anew by itself and the line goes. What someone is typing stays: the page then waits until they press *Refresh*.
- **14 days.** What is saved on a phone is shown for 14 days after the server last gave it, then never again, and it goes from the phone at the next opening. It also goes when someone is suspended, turned down, taken off a list or loses an admin right.
- **Try again brings the same person's page back.** After a passing fault a member could be shown *Join an association*, or a Profile that loaded without end. Now the app says it could not reach the server until it knows who they are.
- **Starting slowly** no longer advises signing out, which would have removed the saved appointment.
- **Pulling out** tells the umpire that the association *will see it on its Allocate page*, no longer that it *has been told*. With a game within two days it asks them to contact their Appointments Officer as well.
- **For admins, nothing yet:** an email to the association about a pull-out is built and switched off. Where the owner switches it on, a Full Admin finds *Email when an umpire pulls out* under Settings, Association. Every pull-out from a published game gets one: no number a day holds any back.

## What was asked, and how we know it works
Step 8, delivery A, asked for by the owner on 2 January 2027: the saved appointment during an outage, recovery after one, true and optional emails about pull-outs, and a five-minute check from outside made ready. Each fault was first repeated in a browser with a test that fails on the release before (17 of 20 new ones; the other 3 guard what was right), then mended: `e2e/tests/browsers/offline.spec.ts`, in Chromium, Firefox and WebKit. The email's rules are tried on a throwaway database with a stand-in for the mail service: once for each pull-out, a busy weekend of 120, two things at the same moment, outages and used-up quotas, every switch, and nothing from before.

## Agreed rules that change, and what was assumed
- **Kept on the phone (the owner, 2 January 2027):** 14 days, and shown during a server's trouble too. A refusal (401, 403) is never covered by a copy.
- **NOT-2, an email to the association:** now written and sent by the database, not by the app, for games the umpire really has; one for each pull-out, with **no number a day** for a person, an association or everybody (the owner, 2 January 2027). Who may cause one is as before.
- Assumed: an umpire who is given the same game again after a later publication and pulls out again is a new pull-out. An email is no longer worth sending three hours after its game day starts. It waits while a game is ahead, not for one day only.

## Privacy and customer data
Nothing more is kept on the phone, and it is kept for less long. The queue for emails holds the association's address, the umpire's number in the association and the games; no name and nothing of the umpire's own address. A finished line goes after 30 days. What is emailed and kept: [docs/PULL-OUT-EMAIL.md](../PULL-OUT-EMAIL.md), section 4. Before the emails are switched on, the Privacy Policy has to say that an association may be emailed an umpire's name and games when they pull out. The policy's text is not changed here.

## Speed and running cost
With a server that answers, every page asks for exactly what it did (counted: `npm run test:budget`). Only while a saved copy is on screen, one small read is made after 15 and 30 seconds, 1, 2 and then every 5 minutes, and stops when the app is put away. The database gets one small job every minute, which finds nothing to do. No new service and no cost. With the emails on, Resend's free quota is shared with sign-in codes: a day of very many pull-outs could use it up (PULL-OUT-EMAIL.md, section 5). The check from outside would use under 1% of Cloudflare's free allowance ([docs/MONITORING.md](../MONITORING.md)).

## Known limits and open risks
- A phone that never opened a page with a signal has nothing saved of it.
- While the server is in trouble, a change may be refused. It is then said so, and nothing is half saved; changes are never made on top of a saved copy.
- Slow is not broken: after 5 seconds without an answer the saved copy shows first, and the page is drawn again when the answer comes.
- The emails: *accepted* means the mail service took it, not that it arrived. No capacity is kept back for sign-in codes.
- An app still open from before the release works as before until it is opened again. What it still adds to the mail queue is never sent.

## Try by hand
On staging, on an iPhone and an Android phone with the app installed: open My appointments with a signal, then in flight mode; the line at the top names the time. Turn the signal on: the line goes. Sign out and open it in flight mode: nothing of anyone. Pull out of a test game and read what it says. In Settings, Association, there is no email field, because the emails are off.

## Settings to change by hand
Migrations 0083 and then 0084 are run on production before the merge. Nothing else: the emails and the check from outside each have their own steps and need their own yes ([docs/PULL-OUT-EMAIL.md](../PULL-OUT-EMAIL.md), [docs/MONITORING.md](../MONITORING.md)).

## Way back
Revert the app. Migrations 0083 and 0084 can stay: the app from before works with them, and they send nothing. To stop its job: `select cron.unschedule('pull-out-email');`. Without them the new app works too; only the email field could not be used. If 0083 runs and 0084 fails, stop: 0084 is undone as a whole, and nothing is sent either way. Going back with the app never takes the database back.
