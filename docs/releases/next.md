# Two admins at once, a last look before publishing, fresher lists, and appointments without a signal

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **Two admins at the same time**: a save in Edit games, Add dates, Select grades or Settings changes only what that admin changed. An umpire, date or ground someone else saved meanwhile stays. If both changed the same thing, the second admin is shown what it is now and chooses; going back keeps what they typed.
- **Publish and Re-publish**: everyone's availability is looked at once more as it is published. If someone on the board has said no since, nothing is published and the admin sees who, which games and which days. They can go back to the board, or confirm they have checked with them and publish. The umpire's answer stays as it was.
- **Match reports, join requests and pull-outs**: when an admin opens the page, or comes back to it, and the list was read 20 seconds ago or more, it is checked in the background and new ones appear. If that is not possible, a bar says how old the list is, with *Try again*.
- **My appointments without a signal**: the app opens and shows the appointments saved at the last visit, with the time they were saved, also when the sign-in has run out meanwhile.
- **Sending a match report**: if no answer comes back, the app looks whether it arrived before asking to send it again, and the reason stays beside the button.

## What was asked, and how we know it works
All asked for by the owner on 1 January 2027. Each fault was first repeated with a test that fails on the release before: two admins in both orders and overlapping, an umpire who says no after the board was filled, a report sent from another browser, and a start without a signal. The database has checks for every kind of person (FIX-2, AVL-5, ASC-8, ALC-4).

## Agreed rules that change, and what was assumed
Publishing asks for a confirmation when someone on the board has said no (ALC-4). Who may publish is unchanged. No answer is not a no. A game a player umpire chose themselves is not asked about, as on the board. That a round was published after such a confirmation, when and for how many places, is kept on the round and in the change history. Without a signal and with a sign-in that has run out, only a person's own pages open, never an admin page.

## Privacy and customer data
No new personal details are collected. What the phone keeps for use without a signal now includes the start-up answer: the person's associations, membership and name, without date of birth, phone or address. It goes at sign-out, as before.

## Speed and running cost
Opening one of the three lists when it is due asks for one or two small answers (about 1 KB with five seasons of data), and nothing on a timer. A pull-out already dealt with is no longer saved again at each visit to Allocate, which made every page read everything again. No new service or cost.

## Known limits and open risks
- Two admins saving at the same moment: the second save is made again on the newer copy, up to five times. After that it says so, and nothing is lost.
- The saved copy is as old as the last visit. A signal is needed to see a change.
- An app still open from before the release saves the old way until it reloads.

## Try by hand
On staging, with two browsers: one changes a ground in Edit games while the other allocates; both add a date; an umpire says no after the board is saved, then publish. On an iPhone and an Android phone with the app installed: open My appointments, close the app, turn on aeroplane mode, open it again.

## Settings to change by hand
Migration 0081 is run on production before the merge. Nothing else.

## Way back
Revert the app. Migration 0081 can stay: it only adds functions, and the app from before works with it (tried: its own browser tests pass on a database that has it). The new app needs 0081: without it pages open, but games, dates, rounds and settings are not saved, and it says so.
