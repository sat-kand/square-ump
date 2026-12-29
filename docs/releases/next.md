# Meetings, imports and how releases are made

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **Meetings**: admins write minutes during or after a meeting, save them for other admins to look at, then publish them. Members read them with the agenda. Meetings are for all members or for office bearers; "admins only" is gone. A new or moved meeting cannot start in the past.
- **Members**: each association has a page, opened from My profile, with its past meetings, also those from before leaving. Office bearers are linked to members and show their title.
- **Imports** of members and availability are checked first, have a size limit, and run one at a time.
- **Saving**: two quick changes, or two admins at once, no longer lose one another; the app only says *saved* when the database changed something.
- **Installed app**: Back always goes up one screen. Association logos show in Safari.
- **Report a problem** gives a reference number.
- New Privacy policy text. Nobody is asked to agree again.

## What was asked, and how we know it works
Meeting minutes, office bearers, past meetings, Back, imports and the policy text were agreed with the owner between 26 and 28 December 2026, most from an approved mockup. They are covered by browser, staging and database tests; each rule about who may do what has its number in the permission matrix, tried as every kind of person.
Eleven of main's older tests no longer hold. Each was looked at, and none is a lost rule: one on who is invited to a meeting (office bearers in place of admins); four on PlayHQ (who may ask is now decided, and tested, in the database: 0060); five on saving (a save that changed nothing, or got no answer, is no longer called saved); one names a helper that moved to another file.

## Agreed rules that change, and what was assumed
Fifteen rules read differently and seven are new, all by the owner's decisions of 26 to 28 December 2026: who may suspend a Full Admin, who sees invited admins, meeting times on the association's own clock, exports written down, a suspended association being read-only everywhere, and what is recorded of the app's use.
Assumed: the three switches for recording use and faults stay **off** in production until the owner turns them on (docs/TELEMETRY.md).

## Privacy and customer data
No customer row is deleted. 0067 turns "admins only" meetings into office bearers' ones. Recording of use is built and switched off; when on, it leaves out names, text and anyone known to be under 18, and is kept 30 days. Downloads of member lists are written in the change history.

## Speed and running cost
The app's code grows by about a tenth, for meetings, imports and problem reports. Pages read no more than before (tests/read-less.test.mjs). One new nightly job, with next to nothing to do while recording is off. No new paid service.

## Known limits and open risks
- What ran on production's database is what the owner reported (0061 to 0076), not a reading of it.
- Production's fixture service may still be the older one; nobody uses it while PlayHQ is switched off.
- Claude still works with the owner's own GitHub account until the steps in docs/PRODUCTION-ACCESS.md are done, so these rules do not yet hold it back technically.

## Try by hand
On staging, on a phone's installed app: a meeting with minutes, saved and published, then read as a member; the association page from My profile; Back from three screens deep; an import with one bad row. As an admin on a computer: Settings, office bearers; two quick changes in Settings.

## Settings to change by hand
None before the merge. The four `BACKUP_PROD_…` settings the summary lists (key, account, bucket, monitor) are for afterwards: the backup runs as before until its fingerprint comes in a release of its own (README, Backups).

## Way back
Every page of the release before works with today's database: it has run beside it since 28 December. Rolling the app back is enough.
