# When somebody leaves, and when an invoice is not paid

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **On the day of the release, nothing.** Nobody is deleted, no association is closed, nobody is charged, no wording changes and no email goes out. What follows is ready for when the owner needs it.
- **Deleting a person.** Oxley Tech can delete an account on request, at once and completely. Past games, match reports and everybody's statistics stay as they are, with the name. An admin who opens such a person sees *Account deleted* and no details.
- **Closing an association.** Its Full Admins get a copy of its records as tables that open in Excel. Former umpires still find their games, pull-outs and match reports under Statistics, also when they are in no association any more: My profile, Past associations, *My statistics*.
- **Subscriptions.** Where a price was agreed, Full Admins see an invoice from seven days before it is due. From the day after, the association is read-only until it is paid: everyone still sees everything. Members are only told that it is read-only, not why.
- **Terms and Privacy Policy.** New wording can be announced: a line at the top until it is read or closed, the coming text to read beforehand, and it applies from a day the owner sets. Today's wording stays until then.
- **A line at the top of a page** (read-only, an invoice, new Terms) no longer covers the photo and its buttons on a computer.

## What was asked, and how we know it works
Step 8, delivery B, asked for by the owner on 2 January 2027. Everything was tried on throwaway databases with made-up people: a deletion, a closing, an export, an interruption half way, two at once, a backup that was restored and made to forget again, the due day in several time zones and on both days the clock changes. The record of every umpire was compared before and after, letter by letter. The tests fail on the release before this one where it lacks the rule. In the browser: computer, phone and installed app. Steps: [docs/LEAVING.md](../LEAVING.md), [docs/SUBSCRIPTIONS.md](../SUBSCRIPTIONS.md).

## Agreed rules that change, and what was assumed
- **PRO-9, ASC-7 and SUB-2** are now built as the owner decided on 26 December 2026. **AUT-3 and AUT-4** are new: who knows which Terms apply, and that only the owner sets their day.
- Assumed: 14 days to think over a closing, and two people of the association who ask for it. Names in published minutes stay. Nobody reads the minutes of a closed association in the app. That a parent agreed stays, without a name.
- **For the owner to confirm:** while an invoice is unpaid an umpire can't pull out in the app and is asked to contact the association, as in a suspended one today.

## Privacy and customer data
Less is kept: usage counts go after 13 months, and lose the number of an account that is gone. A deletion leaves one line with random numbers, no name and no address, which the owner keeps outside the database, so that a restored backup can be made to forget again. The change history keeps earlier details for up to 400 days and backups for up to 35, as the policy says. The proposed wording of the Terms and the Privacy Policy is in the app and applies to nobody until the owner gives it a day.

## Speed and running cost
Every page asks the database for as much as before (counted: `npm run test:budget`). Starting the app takes the database a third less time than before, as the check of who is asking keeps its plan. Deleting a person with 300 games took 0.3 seconds, closing their association 0.3, its copy 0.1. One more nightly job, a few milliseconds. No paid service, no new storage to speak of.

## Known limits and open risks
- By hand: a name in text that others wrote, logo files, a web address. A phone that is open shows what it has until it asks for something.
- There is no payment service. A payment counts once the owner has written it down.
- After a cancelled subscription or a trial that is over, nothing happens by itself: the list says so and the owner decides.
- Law: how long records of minors, agreements and invoices have to be kept, and the proposed wording, are for a lawyer.

## Try by hand
On staging, nothing real is deleted, closed or charged there. Read `/terms?next` and `/privacy?next` on a computer and a phone; close the line at the top and see that it stays away. Open Statistics and a past match report. As a Full Admin open Members and a member. Everything else is in the acceptance list the owner has.

## Settings to change by hand
Migrations 0085, 0086, 0087, 0088 and 0089, in that order, on production before the merge. Nothing else. Deleting and closing stay shut until the owner opens them for a day; no Terms get a day with this release.

## Way back
Revert the app. The five migrations can stay: the app from before works with them, and they do nothing by themselves. The new app also works without them. If one of them stops, it is undone as a whole: stop there, do not merge. A person who was deleted and an association that was closed can't be brought back by going back; only a backup from before has them.

## Plan for what cannot go back or side by side
Nothing in this release changes or removes what is stored. The summary says that 0087 *empties a table*: it is the guard that refuses it (`before truncate on associations`), and the tool takes the safe side. So it asks for a yes of its own all the same. Old and new fit in every order (tried for each kind of save, one migration at a time), so no quiet hour is needed and nobody has to be told.
What can't be undone comes later, one case at a time and with the owner's own word for each: a deletion and a closing ([docs/LEAVING.md](../LEAVING.md)). Until the owner opens them they refuse. If a migration stops, it has changed nothing: do not go on, do not merge, and the app from before keeps working.
