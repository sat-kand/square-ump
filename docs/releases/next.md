# Meeting PDF, one Allocate permission, and fixes

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **Google sign-in**: Google's account chooser shows every time, even with one account on the browser.
- **Meetings**: *Export* (a spreadsheet of names and emails) is now *Download PDF*: when, where, who and the agenda. Once minutes are saved, they take the agenda's place, with the names of who attended and who apologised only.
- **Admin permissions**: *Allocate* now covers availabilities too; the separate *Availabilities* tick is gone. Admins who had either one have both.
- **Past allocations**: a round that has been played no longer offers *Copy umpire emails* or *Open email draft*.
- **Members**: every tick in the filter is applied and kept, and Full Admins can filter to *Admin*.

## What was asked, and how we know it works
All asked for by the owner. Database checks cover the merged permission for every kind of person (ADM-4). Browser tests cover the filter, the PDF and the account chooser.

## Agreed rules that change, and what was assumed
Allocate and Availabilities are one permission (ADM-4). Publish still needs its own tick, with Allocate. Assumed: an admin who had Publish without Allocate, which did nothing, loses that tick.

## Privacy and customer data
The meeting download no longer holds anyone's email address. It is still written down before the file is made.

## Speed and running cost
The Members page reads the admin list, for Full Admins only, together with the members. No new service or cost.

## Known limits and open risks
- A PDF shows letters outside Western European alphabets as "?".
- A page still open from before the release may show both old ticks until it reloads; saving either one gives both.

## Try by hand
On staging: sign in with Google; download a meeting with and without minutes; open an admin's permissions; tick two filters on Members.

## Settings to change by hand
None. Migration 0079 is run on production before the merge.

## Way back
Revert the app. Migration 0079 can stay: the older app shows both ticks, both set.
