# Meeting PDF, one Allocate permission, and fixes

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **Google sign-in**: Google's account chooser shows every time, even with one account on the browser.
- **Meetings**: *Export* (a spreadsheet of names and emails) is now *Download PDF*: when, where, who and the agenda. Once minutes are saved, they take the agenda's place, with the names of who attended and who apologised only. The PDF is on the association's letterhead: logo and name, then the President, Secretary and contact email from Settings.
- **Meeting times**: a meeting has a start time only. Check-in opens half an hour before it and closes 4 hours after it.
- **Admins who are also members elsewhere**: the app opens on the association they run, and the installed app has an *Admin view* button while they are looking at another.
- **Admin permissions**: *Allocate* now covers availabilities too; the separate *Availabilities* tick is gone. Admins who had either one have both.
- **Past allocations**: a round that has been played no longer offers *Copy umpire emails* or *Open email draft*.
- **Releases** (the owner only): the pull request now shows *Release guard* working, and *Release evidence*, which stays red until everything a release needs has run.
- **Members**: every tick in the filter is applied and kept, and Full Admins can filter to *Admin*.

## What was asked, and how we know it works
All asked for by the owner. Database checks cover the merged permission for every kind of person (ADM-4). Browser tests cover the filter, the PDF and the account chooser. The release checks were asked for after a review found that the guard never ran; tests cover each way it can be missing (SR-37).

## Agreed rules that change, and what was assumed
Allocate and Availabilities are one permission (ADM-4). Publish still needs its own tick, with Allocate. Check-in closes 4 hours after the start, not half an hour after an end (MTG-4). Assumed: an admin who had Publish without Allocate, which did nothing, loses that tick.

## Privacy and customer data
The meeting download no longer holds any member's email address, only the association's own contact email. It is still written down before the file is made.

## Speed and running cost
The Members page reads the admin list, for Full Admins only, together with the members. No new service or cost.

## Known limits and open risks
- A PDF shows letters outside Western European alphabets as "?".
- A page still open from before the release may show both old ticks until it reloads; saving either one gives both.

## Try by hand
On staging: sign in with Google; download a meeting with and without minutes; open an admin's permissions; tick two filters on Members.

## Settings to change by hand
Migrations 0079 and 0080 are run on production before the merge. After the merge, on GitHub: Settings, Rules, Rulesets, *Main: reviewed release*, add *Require status checks to pass* with `Release guard` and `Release evidence`.

## Way back
Revert the app. Migrations 0079 and 0080 can stay: the older app shows both ticks, both set. A meeting called since then has no end time, so the older app shows its start with a dash after it.
