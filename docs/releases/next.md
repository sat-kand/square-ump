# Faster pages, one meeting for one press, and a release that waits for its backup

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **Match reports** opens about twice as fast with several seasons of reports. It reads the newest week first and an older week when it is opened. Every older week, the search, the filters, the totals and editing are as they were.
- **My appointments** opens faster for someone in several associations. If one association does not answer, the page waits at most some seconds for it, shows the others, and says whose games may be missing, with *Try again*. Until now it stayed empty for over a minute, or left them out without a word.
- **Call a meeting**: pressing twice, or losing the signal at that moment, makes one meeting. If no answer came back, the app looks whether it is there before asking to try again. Two meetings that are alike can still be called on purpose.
- **Two admins at the same time**: the umpires each grade gets (Settings), a member's details and someone's availability now work as games and settings already do. Only what was changed is saved. If both changed the same thing, the second is shown what it is now and chooses.
- **On a computer** the page no longer moves to the right while it opens: the place of the side menu is kept from the start.
- **My appointments without a signal** also opens for a member whose association has no published round yet. It said that it could not load. Meetings seen yesterday are there today as well.

## What was asked, and how we know it works
Step 7, delivery 2, asked for by the owner on 1 January 2027: nine items of the backlog, the remaining saves by two people at once, and faster checks on GitHub. Each fault was first repeated with a test that fails on the release before. The journeys of staging now also run on a throwaway copy on GitHub, in three engines, before staging. A second new check tries the app on production now and this one, each with the database of both, in every order they can arrive in. It finds the meeting that could not be saved in 0078, which the comparison of names did not. Emailing the umpires of a played round has a test of its own, which sends nothing. The database has checks for every kind of person for the new function (ALC-2).

## Agreed rules that change, and what was assumed
For people in the app: none. For releases, as agreed in the delivery: a sensitive release needs a backup of production made on the day, after the approval and before the first change, and Release evidence stays red until it is there. Significant and sensitive ones need the owner's comment for exactly the commit there as well. A small release still takes one approval.

## Privacy and customer data
No new personal details are collected, shared or kept. The browser remembers whether the side menu was shown, nothing else.

## Speed and running cost
Counted with five seasons of made-up data (15,000 games, 10,726 reports), everything a page sends until it is quiet: Match reports 112 requests to 11, My appointments in three associations 41 to 20, My availability 22 to 13, Allocate 116 to 15, Members 113 to 12. An older week of reports asks 4 times when it is opened. Nothing is read on a timer. No new service or cost: GitHub's checks are free while the repository is public, and use more minutes side by side.

## Known limits and open risks
- This release changes the rules for releases themselves. Until it is on main, main's older copy of the check knows only part of them, so the pull request's own copy is asked as well, and both have to agree.
- No machine can see whether Trusted tests said YES or LOOK, or whether the steps on production were done in order before the merge. Both rest on the owner.
- The measurements are from one computer. They compare before and after, and say nothing about how many people the real servers can take.
- An app still open from before the release saves the old way until it reloads.

## Try by hand
On staging: open Match reports, go back a few weeks, search and filter, open a report. Call a meeting with a double press, then cancel it. With two browsers, change the umpires per grade of two grades and then of the same one; the same with one member. Open My appointments on a phone with the app installed, then without a signal. On a computer, load a page again and watch that it does not move sideways.

## Settings to change by hand
Migration 0082 is run on production before the merge. Nothing else.

## Way back
Revert the app. Migration 0082 can stay: it only adds a function, and the app from before works with it (tried, every kind of save). The new app without 0082 saves everything but the umpires per grade, and says so; nothing is half saved. Going back with the app never takes the database back.
