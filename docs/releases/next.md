# When somebody leaves, and when an invoice is not paid

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **On the day of the release, nothing.** Nobody is deleted, no association is closed, nobody is charged, no wording changes and no email goes out. What follows is ready for when the owner needs it.
- **Deleting a person.** Oxley Tech can delete an account on request, at once and completely. Past games, match reports and everybody's statistics stay as they are, with the name. An admin who opens such a person sees *Account deleted* and no details.
- **Closing an association.** Its Full Admins get a copy of its records as tables that open in Excel. Former umpires still find their games, pull-outs and match reports under Statistics, also when they are in no association any more: My profile, Past associations, *My statistics*.
- **Subscriptions.** Where a price was agreed, Full Admins see an invoice from seven days before it is due. From the day after, the association is read-only until it is paid: everyone still sees everything, and an umpire can still pull out of a published game. Members are only told that it is read-only, not why.
- **Terms and Privacy Policy.** New wording is in the app and applies once the owner says so. From that moment everybody is asked to agree at their next opening, before anything else, and under 18 a parent again. No notice is given before, and none is promised any more. Nobody is asked with this release: today's wording stays until the owner's word.
- **A line at the top of a page** (read-only, an invoice) no longer covers the photo and its buttons on a computer.

## What was asked, and how we know it works
Step 8, delivery B, asked for by the owner on 2 January 2027. Everything was tried on throwaway databases with made-up people: a deletion, a closing, an export, an interruption half way, two at once, a backup that was restored and made to forget again (also one of the same day, and one from between two deletions), the due day in several time zones and on both days the clock changes. The record of every umpire was compared before and after, letter by letter. The tests fail on the release before this one where it lacks the rule. In the browser: computer, phone and installed app. The owner can go through all of it with made-up people on a computer: `npm run rehearse`. Steps: [docs/LEAVING.md](../LEAVING.md), [docs/SUBSCRIPTIONS.md](../SUBSCRIPTIONS.md).

## Agreed rules that change, and what was assumed
- **PRO-9, ASC-7 and SUB-2** are now built as the owner decided on 26 December 2026. **AUT-3 and AUT-4** are new: who knows which Terms apply, and that only the owner puts new ones in force.
- **Decided by the owner on 2 January 2027:** an umpire can pull out of a published game while the association is unpaid, and do nothing else there (SUB-2, WDR-1); suspended and closed associations refuse it as before. 14 days to think over a closing; fewer only with the association's request, a reason and the owner's approval. Nobody reads the minutes of a closed association in the app; its copy has them. What happens after a trial or a cancellation is decided by hand, each time.
- **Also decided that day:** new Terms need no 14 days' notice, as only test accounts have agreed to the ones that promised it, and a price needs no 30 days' notice. An association is still never charged before it has agreed in writing, nor for the time before that.
- **Until a lawyer has looked at it:** names in published minutes stay, and can be looked at one case at a time. That a parent agreed stays as a version and a day, apart from the name; that is little, but not anonymous.
- Nobody is deleted because they know somebody's matches. Without the mailbox it takes two proofs that don't depend on each other, and the owner.

## Privacy and customer data
**Nothing is removed by this release, and no night after it removes anything new.** A clean-up of usage counts older than 13 months is ready and switched off; the owner looks at what it would take and switches it on by hand, at the latest when the new Privacy Policy applies. A deletion leaves one line with a number, the moment and random numbers, no name and no address, which the owner keeps outside the database, so that a restored backup can be made to forget again. The change history keeps earlier details for up to 400 days and backups for up to 35, as the policy says. The proposed wording of the Terms and the Privacy Policy is in the app and applies to nobody until the owner puts it in force.

## Speed and running cost
Every page asks the database for as much as before (counted: `npm run test:budget`). Starting the app takes the database a third less time than before, as the check of who is asking keeps its plan. Deleting a person with 300 games took 0.3 seconds, closing their association 0.3, its copy 0.1. One more nightly job, which does nothing until it is switched on. No paid service, no new storage to speak of.

## Known limits and open risks
- By hand: a name in text that others wrote, logo files, a web address. Supabase's own record of sign-ins can keep an address; it is Supabase's, and the owner decides whether it goes on being written. A phone that is open shows what it has until it asks for something.
- There is no payment service. A payment counts once the owner has written it down.
- After a cancelled subscription or a trial that is over, nothing happens by itself: the list says so and the owner decides.
- Law: how long records of minors, agreements and invoices have to be kept, and the proposed wording, are for a lawyer.

## Try by hand
On staging, nothing real is deleted, closed or charged there. The new Terms are in force there: agree to them at the next opening, on a computer and a phone, and read `/terms` and `/privacy`. Open Statistics and a past match report. As a Full Admin open Members and a member. Everything else is in the acceptance list the owner has, and in the rehearsal.

## Settings to change by hand
Migrations 0085 to 0094, in that order and on one day, on production before the merge. Nothing else. 0091 switches off the clean-up that 0087 brings, so the two are not left a night apart. Deleting and closing stay shut until the owner opens them for a day; the clean-up of old counts stays off; no Terms come into force with this release. When the owner wants them to: `select platform_terms('2027-01-02');`, only once the app of this release is live, as it holds their text.

## Way back
Revert the app. The ten migrations can stay: the app from before works with them, and they do nothing by themselves. The new app also works without them, but for pulling out of an unpaid association, and there is none. If one of them stops, it is undone as a whole: stop there, do not merge. A person who was deleted and an association that was closed can't be brought back by going back; only a backup from before has them.

## Plan for what cannot go back or side by side
Nothing in this release changes or removes what is stored: every table was compared before and after the migrations and after the night that follows, with old records in it. The summary says that 0087 *empties a table*: it is the guard that refuses it (`before truncate on associations`), and the tool takes the safe side. So it asks for a yes of its own all the same. Old and new fit in every order (tried for each kind of save, one migration at a time), so no quiet hour is needed and nobody has to be told.
What can't be undone comes later and with the owner's own word for each: a deletion and a closing, one case at a time, and switching on the clean-up of old counts ([docs/LEAVING.md](../LEAVING.md), section 8: how to look first, and how to stop it). Until the owner opens them they do nothing. What the clean-up took comes back only from a backup, for 35 days. If a migration stops, it has changed nothing: do not go on, do not merge, and the app from before keeps working.
