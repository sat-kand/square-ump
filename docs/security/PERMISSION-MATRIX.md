# Permission matrix

Who may do what in Square Ump. This is the agreed business rule book: code follows it, not the other way round. How the rules are enforced is in [SECURITY-STANDARDS.md](SECURITY-STANDARDS.md); missing safeguards are in [SECURITY-BACKLOG.md](SECURITY-BACKLOG.md).

**Changing it.** Only the product owner changes a business rule. A new role, permission, status or feature adds its rows here first. Anything UNDEFINED is refused in new work until the owner decides. What already works today stays as it is until then.

**This file is public.** It says what the rules are. A place where the app does not keep a rule and someone could use it goes to the owner directly, not here.

First written 26 December 2026, from the owner's decisions, the README, the Privacy Policy, the permission labels in the app, the final database rules (migrations 0001 to 0055) and the tests.

## 1. Who

| Code | Person | In the app | Decided by |
|---|---|---|---|
| V | Visitor | not signed in | no session |
| N | No membership here | signed in, never asked to join | no row in `memberships` |
| W | Waiting | *Waiting for approval*, *Invited*, or *Not a member* (found in an availability sheet) | not approved |
| M | Member | *Member* or the association's own type; *Renewal pending* counts as a member | `is_approved_member()` |
| S | Suspended | *Suspended* | `suspended` |
| R | Turned down | *Rejected* by an admin, or *Declined* the invitation | `rejected` |
| X | Former | *Not a member*, after a full year without renewing | was approved, now a non-member |
| L | Limited admin | an admin with ticked permissions | `officer_can(aid, '…')` |
| F | Full Admin | *Full admin* | `is_full_officer(aid)` |
| P | Platform owner | Oxley Tech | `is_platform_admin()`, or the Supabase dashboard |

- **Admin permissions** (`js/perms.js`): **Allocate**, **Publish** (counts only with Allocate), **Members**, **Match reports**, **Meetings**. Several ticked add together; none takes anything away. **Allocate** includes what was **Availabilities** (0079): the database stores both names together.
- **Admin and member are separate.** An admin is not a member until they join like anyone else. Someone who is both has both sets of rights.
- **Player umpire** is not a role. It is a way for a member to choose games, where the platform owner has switched the feature on.
- **Each association is judged on its own.** Every code above means "in this association".

## 2. How to read the tables

**A** ALLOW · **D** DENY · **C** CONDITIONAL (the condition is in the row) · **U** UNDEFINED (refused until the owner decides; none is open now)

- **Admin** names the permission that is needed. Limited admins without it are denied. A Full Admin has every permission, so F is shown only when it differs. "any" means every admin.
- **Source**: *O* the owner's decision, *R* README, *P* Privacy Policy, *L* the label in the app, *S* security standards, *T* only a test or a comment in a migration.
- **Now**: what is built. *same* as the rule; *app* the app keeps the rule but the database does not; *differs*; *none* not built; *to build* is agreed but not made yet, with what happens today.
- **Tests** (written by `supabase/tests/coverage.mjs`, never by hand): *yes* everyone the rule allows was tried and may, everyone it denies was tried and may not; *app* the same, for what only the app or the PlayHQ function keeps; *part* covered as far as it is built; *none* nothing can be tested yet (section 10 says why).
- Every write also needs the association not to be suspended (SUB-1), unless the row says otherwise.

## 3. Whose data

| Kind | Examples | Who |
|---|---|---|
| Public | association's name, logo, About, contact, office bearers | everyone (ASC-1) |
| Own records | profile, availability, reports, meeting replies, memberships | the person, in every association |
| Other members' records | their details, answers, reports | never other members; admins by permission |
| Published | who is on which game in a published round, by name only | members of that association |
| Unpublished | draft allocations, changes not yet published, game notes | admins of that association |
| Private member information | mobile, accreditation, date of birth, address, join answers | the person; some admins, once the person shares (PRO) |
| Administrator-only | pull-outs, everyone's availability, attendance, past member lists, meeting links and codes | admins by permission |
| Historical and locked | rounds a week after their last day, reports past their due date | read as before; changed only after being opened for 24 hours |
| Other associations | everything above | nobody, except MEM-13 and a person's own records |
| Global platform records | plans, feature flags, feedback, usage counts, change history, Terms ticks, prices and invoices, the lines of deletions and closings | the platform owner; a Full Admin sees that their own association's invoice is due |

Appointments, match reports, memberships and statistics are kept for good (O). Only the change history is trimmed, after 400 days. When a person is deleted or an association closes, names stay on past games and match reports and the rest is deleted (PRO-9, ASC-7).

## 4. The matrix

### Signing in
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AUT-1 | Sign in with an emailed code or Google | A | A | A | A | A | A | A | A | Never with a password, except the `.test` accounts on staging | R | same | yes |
| AUT-2 | Agree to the Terms and Privacy policy | D | C | C | C | C | C | C | C | Their own, for a published version. The first time, only with first name, last name, date of birth and mobile on their record; under 18 only with a parent's or guardian's agreement, which is recorded; asked again only for a version marked as needing it | O R | same | yes |
| AUT-3 | Know which Terms apply, and from which day new ones do | A | A | A | A | A | A | A | A | Only the version and the day; the wording is in the app | O (2 Jan 2027) | same (0089) | yes |
| AUT-4 | Set the day new Terms apply | D | D | D | D | D | D | D | D | Platform owner, in the database's SQL editor only, at least 14 days ahead. Releasing the app changes nothing | O (2 Jan 2027) P | same (0089) | yes |

### Association and settings
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ASC-1 | See the public page | C | C | C | C | C | C | C | C | The association has an address and is not suspended. A linked office bearer shows the member's own name where their details are shared; no member id leaves | O R | same | yes |
| ASC-2 | See the list of associations to join | D | A | A | A | A | A | A | A | Name and joining settings only; suspended ones are left out | O | same | yes |
| ASC-3 | Read the association's settings | D | D | D | A | C | D | C | any | S and X: only what showing their own past games and reports needs. W, R and others have the card (ASC-2) | O (26 Dec 2026) | same | yes |
| ASC-4 | Change name, logo, time zone, alerts address, About, contact, office bearers and their link to a member | D | D | D | D | D | D | D | F only | Any setting not named elsewhere is F only | O R S | same | yes |
| ASC-5 | Change plan, address or features | D | D | D | D | D | D | D | D | Platform owner only | O R | same | yes |
| ASC-6 | Create an association | D | D | D | D | D | D | D | D | Platform owner only | O | same | yes |
| ASC-7 | Close an association and remove its data | D | D | D | D | D | D | D | D | Platform owner, in the database's SQL editor only ([LEAVING.md](../LEAVING.md)). Asked for by a Full Admin and confirmed by a second person; read-only at once, 14 days to think it over, a copy if asked for, then deleted within 90 days. Past games and match reports stay, with the association's and the umpires' names. The row itself is never deleted | O (26 Dec 2026, 2 Jan 2027) P | same (0087, 0088) | yes |
| ASC-8 | Change groups and how grades are grouped | D | D | D | D | D | D | D | Allocate | | R L | same | yes |
| ASC-9 | Change how people join, the membership form and types | D | D | D | D | D | D | D | Members | Not when the membership year starts, which is ASC-4 | O (26 Dec 2026) | same | yes |
| ASC-10 | Change match report questions and due days | D | D | D | D | D | D | D | Match reports | | R L | same | yes |

### Joining and membership
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| MEM-1 | Ask to join | D | C | D | D | D | D | C | C | Joining is open. Nobody arrives approved. R: a rejection stands until an admin changes it, and the person is told whom to ask; someone who *Declined* may still accept | O (26 Dec 2026) R | same | yes |
| MEM-2 | Take back their own request | D | D | A | D | D | D | D | D | | T | same | yes |
| MEM-3 | Add a person by hand | D | D | D | D | D | D | D | Members | They are Invited, not a member. Allocate may add a non-member found in a sheet, nothing more | O R | same | yes |
| MEM-4 | Upload a member list | D | D | D | D | D | D | D | Members | They are members at once and are asked to confirm | O | same | yes |
| MEM-5 | Accept or decline an invitation | D | D | C | C | D | C | D | D | The person themselves only. R: only who *Declined* | O | same | yes |
| MEM-6 | Approve or reject | D | D | D | D | D | D | D | Members | Never themselves, except that a Full Admin may approve themselves. Only a Full Admin turns down a Full Admin | O (26 Dec 2026) R L | same | yes |
| MEM-7 | Suspend or lift a suspension | D | D | D | D | D | D | D | Members | Nobody lifts their own suspension: another Full Admin or Oxley Tech does. A Full Admin is suspended, or has it lifted, only by another Full Admin or Oxley Tech | O (26 Dec 2026) R | same | yes |
| MEM-8 | Change type, or mark as renewed | D | D | D | D | D | D | D | Members | Members renewing themselves is planned, not built | O R | same | yes |
| MEM-9 | Remove a member | D | D | D | D | D | D | D | Members | Not someone who is on a game | R L | same | yes |
| MEM-10 | Leave the association | D | D | A | C | D | D | D | C | No published games to come. Past games stay, and so do admin rights, which are separate | O (26 Dec 2026) | same | yes |
| MEM-11 | See the members list: name, email, status, type | D | D | D | D | D | D | D | any | Everyone sees their own line | O (26 Dec 2026) R P | same | yes |
| MEM-12 | See past years' lists | D | D | D | D | D | D | D | Members or Allocate | Everyone sees their own years | R | same | yes |
| MEM-13 | See which other associations a member belongs to | D | D | D | D | D | D | D | Members | The person shares, and is a current member there. Nothing else from there | O P | same | yes |
| MEM-15 | See which associations they were in before, and how that ended | D | D | D | D | A | D | A | D | Their own. S and X: left, taken off the list, suspended or not renewed. An admin only as such a person | O (27 Dec 2026) | same | yes |
| MEM-14 | Move a membership to another person or association | D | D | D | D | D | D | D | D | | S | same | yes |

### Personal profile and information
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PRO-1 | See and change their own profile | D | A | A | A | A | A | A | A | One profile for all associations. Allowed even if an association is suspended. Not the email address. What they type: names in letters, an Australian mobile, a sensible date of birth; once given, not left blank | O R P | same | yes |
| PRO-2 | See a member's mobile and accreditation | D | D | D | D | D | D | D | Members or Allocate | The person shares. While invited: only what the association entered | O R | same | yes |
| PRO-3 | See a member's date of birth and address | D | D | D | D | D | D | D | Members | As PRO-2 | O R | same | yes |
| PRO-4 | See a member's name and email | D | D | D | C | D | D | D | any | M: names only, on published rounds | R | same | yes |
| PRO-5 | Change someone else's profile | D | D | D | D | D | D | D | C | Members may fill in blanks, once the person shares. Never what is already there | R | same | yes |
| PRO-6 | Switch sharing on | D | C | C | C | C | C | C | D | For themselves only, by accepting or pressing Share | O | same | yes |
| PRO-7 | See what an association entered about an invited person | D | D | C | C | D | D | D | Members | The person themselves | O P | same | yes |
| PRO-8 | See join answers | D | D | C | C | C | C | C | Members | Everyone reads their own | O (26 Dec 2026) P | same | yes |
| PRO-9 | Have their account and details deleted | D | C | C | C | C | C | C | D | On request to Oxley Tech, which alone can do it, in the SQL editor ([LEAVING.md](../LEAVING.md)); no time is promised. Details are deleted and the sign-in is out at once; the name stays on past games and match reports. Nobody brings a deleted account back, and a new one inherits nothing | O (26 Dec 2026, 2 Jan 2027) P | same (0087, 0088) | yes |

### Admins
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ADM-1 | See who the admins are and what they may do | D | D | D | D | D | D | D | F only | Every admin sees their own permissions | O (26 Dec 2026) | same | yes |
| ADM-2 | Add, change or remove an admin | D | D | D | D | D | D | D | F only | Never their own permissions; one Full Admin always remains | O L | same | yes |
| ADM-3 | Keep admin rights while their own membership is suspended | – | – | – | – | C | C | A | – | Paused while suspended or rejected, unless they are the only Full Admin (or every other one is stopped too). Declining an invitation pauses nothing. An admin need not be a member, so X keeps them | O (26 Dec 2026) | same | yes |
| ADM-4 | Be saved with Allocate and hold only half of it | – | – | – | – | – | – | – | – | One permission: saved as Allocate or as the old Availabilities, an admin holds both. Publish still counts only with Allocate | O (31 Dec 2026) | same | yes |

### Availability
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AVL-1 | Give and change their own answers | D | D | C | A | D | D | D | C | For a season the association has, and a day still to come. W: only where the association does not require membership. X must ask to join first. Admins must join like anyone else | O R | same | yes |
| AVL-2 | Change an answer for a day that has passed | D | D | D | D | D | D | D | D | After the day, answers are fixed for everyone. The rest of the same save goes through | O (26 Dec 2026) | same | yes |
| AVL-3 | See other people's answers | D | D | D | D | D | D | D | Allocate or Members | | R | same | yes |
| AVL-4 | Change someone else's answers | D | D | D | D | D | D | D | Allocate |  | O (26 Dec 2026) | same | yes |
| AVL-5 | Add seasons, dates and groups | D | D | D | D | D | D | D | Allocate | | O L R | same | yes |
| AVL-6 | See the season's dates | D | D | C | A | D | D | D | any | W: as AVL-1 | T | same | yes |

### Player umpires (only where the platform owner has switched it on)
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PLU-1 | Set it up for the association | D | D | D | D | D | D | D | F only | Feature on | R | same | yes, and app |
| PLU-2 | Choose a game, or add one that is missing | D | D | C | C | D | D | D | C | Feature on, group open for it, place free. W: as AVL-1. They are on the game only once an admin publishes | O (26 Dec 2026) R | app | yes, and app |

### Fixtures, grounds and teams
Grounds, teams and clubs are not lists of their own. They are part of a game, so the rules of the game apply.

| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| FIX-1 | See fixtures: grades, games, grounds, teams, times | D | D | C | A | C | D | C | any | W: only where membership is not required. S and X: games they were given | O R | same | yes |
| FIX-2 | Add or change games, rounds and grades, by hand, upload or PlayHQ | D | D | D | D | D | D | D | Allocate | A round or game never moves to another association | O R L | same | yes |
| FIX-3 | Delete a round or game | D | D | D | D | D | D | D | Allocate | A published round also needs Publish. A locked one is never deleted | T | same | yes |
| FIX-4 | See and write game notes | D | D | D | D | D | D | D | Allocate | Any admin may read them | R | same | yes |
| FIX-5 | Change the ground, date, time, teams, grade or places of a game in a locked round, add one or take one off | D | D | D | D | D | D | D | C | Only Allocate, and only while a Full Admin has opened the round. Not a postponed game: FIX-6 | O (26 Dec 2026) | same | yes |
| FIX-6 | Move a postponed game out of a locked round to its new week | D | D | D | D | D | D | D | Allocate | By itself, with a fixture update. Every day of the game is today or later, and it was not added by hand. It starts without umpires | O (26 Dec 2026) | same | yes |

### Allocations, publishing and locking
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ALC-1 | See unpublished rounds and allocations | D | D | D | D | D | D | D | Allocate or Publish |  | O (26 Dec 2026) | same | yes |
| ALC-2 | Allocate umpires | D | D | D | D | D | D | D | Allocate | The round is not locked | O L | same | yes |
| ALC-3 | Put a suspended or turned-down person on a game | D | D | D | D | D | D | D | D | Members and non-members with availability may be put on; non-members show a warning | R | app | app |
| ALC-4 | Publish, publish again or unpublish | D | D | D | D | D | D | D | Allocate and Publish | Not a locked round (ALC-6). Everyone's answer for their day is looked at again in the same step: someone who has said no stops it until the admin confirms having checked with them, for exactly those umpires, games and days. Their answer stays as it is (0081) | O (1 Jan 2027) L | same | yes |
| ALC-5 | See a published round | D | D | C | A | C | D | C | any | W: as FIX-1. S and X: only games they were given, past and to come, with nobody else's name. The admin is warned to replace them in games to come | O (26 Dec 2026) R | same | yes, and app |
| ALC-6 | Change a round a week after its last day | D | D | D | D | D | D | D | C | Only while a Full Admin has opened it. Changing its dates does not open it | O | same | yes |
| ALC-7 | Open a locked round | D | D | D | D | D | D | D | F only | For 24 hours. The platform owner may too | O | same | yes |

### Pulling out
There is no "accept": saying nothing means they are standing.

| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| WDR-1 | Pull out of their own game | D | D | D | C | C | D | C | C | A published game they were given. It stands: only an admin puts them back | R | same | yes, and app |
| WDR-2 | Pull out after the game's day | D | D | D | D | D | D | D | D |  | O (26 Dec 2026) | same | yes |
| WDR-3 | See pull-outs | D | D | D | D | D | D | D | Allocate or Members | | R L | same | yes |
| WDR-4 | Mark one as dealt with | D | D | D | D | D | D | D | Allocate | | L | same | yes |

### Match reports
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REP-1 | Send and change their own report | D | D | D | C | C | D | C | C | A published game they were on, until its due date or while reopened for them | O R | same | yes |
| REP-2 | Read reports | D | D | D | C | C | C | C | Match reports | Everyone reads their own | R L | same | yes |
| REP-3 | Write or change a report for someone else | D | D | D | D | D | D | D | D | | R | same | yes |
| REP-4 | Open a closed report for one umpire | D | D | D | D | D | D | D | Match reports | For 24 hours | O R | same | yes |
| REP-5 | Remove a report | D | D | D | D | D | D | D | F only | With a reason, kept in the change history beside a copy of the report, for 400 days | O (26 Dec 2026) | same | yes |

### Meetings
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| MTG-1 | Call, change or cancel a meeting | D | D | D | D | D | D | D | Meetings | A new or moved start cannot be in the past, on the association's own clock | O L (27 Dec 2026) | same | yes, and app |
| MTG-2 | See a meeting | D | D | D | C | C | D | C | any | M: meetings for all members, of the years they were a member; those for office bearers only if linked as one. S and X: on My profile, those held while they were members, never one to come | O (27 Dec 2026) | same | yes |
| MTG-3 | Reply or send an apology | D | D | D | C | D | D | D | C | Their own, for a meeting they can see, until it is over | O | same | yes |
| MTG-4 | Check in or join online | D | D | D | C | D | D | D | C | As MTG-3, from 30 minutes before the start until 4 hours after it (a meeting has no end time), on the association’s own clock. In person needs the code at the door | T | same | yes, and app |
| MTG-5 | See the check-in code and online link | D | D | D | D | D | D | D | Meetings | Others get the link only by joining | R | same | yes |
| MTG-6 | See or correct attendance | D | D | D | D | D | D | D | Meetings | Everyone sees their own line. Corrections are logged | L P | same | yes |
| MTG-7 | Write, correct or publish minutes, or read them before they are published | D | D | D | D | D | D | D | Meetings | Once the meeting has started. The same admin may save and publish. Saves are logged | O L (27 Dec 2026) | same | yes |
| MTG-8 | Read published minutes, with the names of who attended and who apologised | D | D | D | C | C | D | C | C | As MTG-2, as a member or past member. Office bearers' only while linked as one | O (27 Dec 2026) | same | yes |

### Notifications, feedback and usage
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| NOT-1 | Be told about new dates and groups | D | D | C | A | D | D | D | D | Who can give availability | O | app | app |
| NOT-2 | Cause an alert email to the association | D | D | D | C | C | D | C | C | Only someone who may pull out (WDR-1), by pulling out of a game they really have; one for each pull-out, with no number a day for a person, an association or everybody (sent a few at a time). The database writes and sends it, to the address of ASC-4, where the owner has switched it on | O (26 Dec 2026, 2 Jan 2027) R | same; off until the owner turns it on | yes, and app |
| NOT-3 | Email members from their own mail program | D | D | D | D | D | D | D | any | To addresses they may see | P | same | none |
| FBK-1 | Send a bug report or suggestion | D | C | C | C | C | C | C | C | At most 10 a day, in their own name | R | same | yes |
| FBK-2 | Read or answer them | D | D | D | D | D | D | D | D | Platform owner only | R | same | yes |
| USE-1 | Add to the usage counts | D | C | C | C | C | C | C | C | At most 2,000 a day, without a name. Read by the platform owner only | P | same | yes |
| USE-2 | Add their own visits, steps and faults | D | C | C | C | C | C | C | C | Only while its switch is on, from a fixed list, at most 3,000 a day. Who, when and the role are the database's. Someone known to be under 18: faults only. On a test database: its test accounts and the platform owner only (0075) | O (28 Dec 2026) | same | yes |
| USE-3 | Read the totals and the kinds of fault | D | D | D | D | D | D | D | D | Platform owner only, no reason asked: nobody can be picked out, and fewer than 5 people is not given as a number | O (28 Dec 2026) | same | yes |
| USE-4 | Read one person's visits, steps or faults | D | D | D | D | D | D | D | D | Nobody, the platform owner included, but through a report (FBK-3) | O (28 Dec 2026) | same | yes |
| FBK-3 | Open a report's technical details | D | D | D | D | D | D | D | D | Platform owner only, by its reference, with a reason that is written down first (PLT-2) | O (28 Dec 2026) | same | yes |

### Imports, exports and statistics
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| EXP-1 | Import members / availability / fixtures | D | D | D | D | D | D | D | Members / Allocate / Allocate | Shown before anything is written; doubtful rows start unticked; one at a time for each person; agreed limits (SECURITY-ARCHITECTURE.md, 2.15) | O R | same | yes, and app |
| EXP-2 | Download lists: members, attendance, reports, allocations | D | D | D | D | D | D | D | C | Only what that admin can already see. Members (Full Admin), attendance (Meetings) and allocations (Allocate) are recorded: who, which list, how many, when. So is emailing a list or copying its addresses (Full Admin). Reports have no download | O (26 Dec 2026) S | same | yes, and app |
| STA-1 | See their own statistics, across associations | D | C | C | C | C | C | C | C | Their own | O P | same | yes |
| STA-2 | See a member's statistics | D | D | D | D | D | D | D | Members or Allocate | For this association only | P | same | yes, and app |

### PlayHQ, plan and platform
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PHQ-1 | Connect PlayHQ with the association's own key | D | D | D | D | D | D | D | F only | Feature on. Nobody can read the key back | O | same | yes, and app |
| PHQ-2 | Remove the connection | D | D | D | D | D | D | D | F only | Always possible, even when suspended or switched off | S | same | yes, and app |
| PHQ-3 | Fetch fixtures | D | D | D | D | D | D | D | Allocate | Feature on. One update at a time for an association, and agreed limits (SECURITY-ARCHITECTURE.md, 2.16). Saving them is FIX-2 | R | same, once the function is deployed | yes, and app |
| SUB-1 | Change anything in a suspended association | D | D | D | D | D | D | D | D | Reading goes on as before. Own profile, feedback and PHQ-2 still work | O R | same | yes |
| SUB-2 | Use the app when a subscription is unpaid | – | – | – | – | – | – | – | C | Read-only from the day after a payment is missed, by the association's own clock, with no period of grace, never deleted for it. Only for an invoice under an agreed price, told 30 days before; without one an association is free as ever. Reading, statistics and the public page go on. Pull-outs are refused, as in a suspended association: to be confirmed by the owner. What is allowed meanwhile: [SUBSCRIPTIONS.md](../SUBSCRIPTIONS.md) | O (26 Dec 2026, 2 Jan 2027) | same (0086) | yes |
| PLT-1 | Set up associations, plans, features and first admins | D | D | D | D | D | D | D | D | Platform owner, in the SQL editor | O R | same | yes |
| PLT-2 | Look at an association's data as Oxley Tech | D | D | D | D | D | D | D | D | Platform owner, only for support, security or the law. Each time is recorded | O (26 Dec 2026) P | same with their own sign-in: nothing opens until it is recorded, for an hour. In the Supabase dashboard the record is made by hand | yes |
| AUD-1 | Read the change history | D | D | D | D | D | D | D | D | Platform owner, in the dashboard | R | same | yes |
| AUD-2 | Change or delete the change history | D | D | D | D | D | D | D | D | Only the nightly trim | O S | same | yes |

## 5. Several associations, and changes of status

| When | What must happen | Source | Now | Tests |
|---|---|---|---|---|
| TEN-1 Someone belongs to several associations | One login, one profile. Each association sees only its own data, plus MEM-13. The person sees all of their own together | O P | same | yes |
| TEN-2 They are an admin in one and a member in another | Each right counts only where it was given | S | same | yes |
| TEN-3 They switch association | Rights are worked out again for the new one. Nothing kept for the old one is shown | S | same | app |
| TEN-4 Membership is suspended | At once: no availability, fixtures or lists; own games only, and the meetings held until then (MTG-8). Admin rights pause (ADM-3). Games to come stay visible so they can pull out (ALC-5) | O | same | yes |
| TEN-5 Membership is rejected or declined | As someone without a membership. They cannot remove the decision | O T | same | yes |
| TEN-6 A new membership year starts (1 July unless set) | Members become *Renewal pending* and keep every right of a member | O R | same | yes |
| TEN-7 A whole year without renewing | They become former: *Not a member*, own past games and the meetings of their years only, may ask to join again | O R | same | yes |
| TEN-8 A suspended member at the new year | Does not carry over; stays on last year's list | O R | app | yes, and app |
| TEN-9 Admin permissions change | At once, on the next request | S | same | yes |
| TEN-10 The association is suspended | Read-only for everyone, hidden from the public page and the join list | O R | same | yes |

## 6. Where the documents disagree

Nowhere that is known. When they do, the newer decision is right and the older text needs correcting.

## 7. Decisions made

The owner decided all 18 open questions on 26 December 2026, and more that came up while building them. A new question gets the next number here and U in its row. **Built** names the migration, or why it is not.

| # | Decided | Rule | Built |
|---|---|---|---|
| 1 | A Full Admin may approve themselves. Nobody lifts their own suspension | MEM-6, MEM-7 | 0054 |
| 2 | Admin rights pause while the person's membership is suspended or rejected, unless they are the only Full Admin | ADM-3 | 0054 |
| 3 | A suspended or former member still sees the games to come they were given, and the admin is warned to replace them | ALC-5 | 0045, 0053; the warning is on the board |
| 4 | Availabilities and Allocate may change someone else's answers; Members may not | AVL-4 | 0054 |
| 5 | Join answers are for Members and Full Admins only | PRO-8 | 0054 |
| 6 | Only a Full Admin removes a match report, with a reason | REP-5 | 0054, 0055 |
| 7 | A member may leave by themselves when they have no games to come | MEM-10 | 0054 |
| 8 | People waiting, suspended, turned down or former do not read the association's settings | ASC-3 | 0054, 0055 |
| 9 | Answers and pull-outs are fixed once the day has passed; a locked round is locked in full | AVL-2, WDR-2, FIX-5 | 0050 to 0052, 0054 |
| 10 | A Members admin may change how people join, the form and the types | ASC-9 | 0038, 0054; the page is in Settings |
| 11 | Every admin sees members' names and emails. Drafts are for Allocate, Publish and Availabilities. The admin list is for Full Admins | MEM-11, ALC-1, ADM-1 | 0054 |
| 12 | Downloads of member lists are recorded; then attendance and allocations, and emailing or copying a list | EXP-2 | 0054, 0061, 0062 |
| 13 | Only someone who may pull out can set off an alert email | NOT-2 | 0054, 0083, 0084 |
| 14 | Where membership is not required, people waiting may give availability and choose games. Former members must ask to join first | AVL-1, PLU-2 | 0036, 0054 |
| 15 | When a person asks to be deleted, or an association closes, details are deleted and names stay on past games and match reports | PRO-9, ASC-7 | 0087, 0088 |
| 16 | Oxley Tech's access to an association's data is recorded | PLT-2 | 0061; by hand in the dashboard: BACKLOG 12 |
| 17 | An unpaid subscription becomes read-only the day after the payment is missed, never deleted | SUB-2 | 0086 |
| 18 | A rejection stands until an admin changes it, and the person is told whom to ask | MEM-1 | 0039; the message is on My availability |
| 19 | A Members admin may suspend or turn down anyone but a Full Admin | MEM-6, MEM-7 | 0056 |
| 20 | Declining a membership invitation leaves the person's admin rights as they are | ADM-3 | 0054 |
| 21 | Meetings are for all members or office bearers, never admins as a group | MTG-2 | 0067 (27 December 2026; replaces the admins' meeting of 0057) |
| 23 | Minutes are published to members with the names of who attended and apologised. Office bearers' stay with office bearers | MTG-7, MTG-8 | 0069 |
| 24 | Someone who left, was suspended or didn't renew still sees that association on their profile, and the full minutes of meetings held while they were a member | MEM-15, MTG-2, MTG-8 | 0069 (adds to "own past games only") |
| 22 | The Privacy policy no longer promises to delete an account within 30 days | PRO-9 | The policy of 26 December 2026, second version |

## 8. Where each rule stands

| State | Rules |
|---|---|
| Built and tested | every rule not named below; the Tests column says where |
| Built, kept by the app but not by the database | ALC-3 (the app never offers a suspended or turned-down person; the database would accept one, because someone already on a game stays on it until replaced), PLU-2 (feature, group and place are checked when the board opens), NOT-1 |
| Built in part | PLT-2 (kept by the database for the platform owner's own sign-in; the Supabase dashboard is outside the app, BACKLOG 12) |
| Built but not tested | none; the **Database security** check would fail |
| Planned, not built | none |
| Outside the app's control | NOT-3 |
| Waiting for a decision | none in these tables. Questions that came up while building are with the owner |

## 9. What this rests on

- The owner's decisions are taken from work sessions up to 26 December 2026. They were not all in the repository before; this file is now the record.
- "Today" was read from the final database rules, and the unclear cases were tried on a throwaway database. Production was not looked at.
- Rules marked *T* are known only from a test or a comment. They look intended, but the owner has not confirmed them one by one.
- The app's screens were read, not clicked through for every role.
- Paying in the app, self-renewal and a separate appointments officer role are planned, not built. They need their rows before work starts.

## 10. Which test proves which rule

Written by `node supabase/tests/coverage.mjs --write`; the **Database security** check fails when it is out of date or a rule has no test. Counted by rule, each cell of its row on its own.

| Rules | 113 |
|---|---|
| Covered: everyone the rule allows may, everyone it denies may not | 112 |
| Covered as far as it is built; the rest is agreed and *to build*, and a test fails when it is | 0 |
| Nothing that can be tested yet | 1 |
| **Missing a test** | **0** |

| File | What it proves |
|---|---|
| `permissions.sql` | each rule tried as 19 kinds of person, at least 6,775 tries, each undone; every pair of permissions; changes of status and permission taking effect at once; a new membership year; every table of a suspended association |
| `rls.sql` | the conditions inside a rule, limits and locks |
| `access.sql`, `access.txt` | every table is closed to visitors and has row-level security; nobody gains or loses a right without it showing in the commit |
| `isolation.sql` | every table: nothing for a visitor, for someone in no association or for an admin of another one |
| `tests/*.test.mjs` | *(app)* what only the app or the PlayHQ function keeps |

Not tested, and why:

| Rule | Why |
|---|---|
| NOT-3 | Outside the app: it opens the person's own mail program. The addresses in it are MEM-11 and PRO-4, which are tested |

People a rule names who are not tried for it: AUT-1 V (a visitor signs in with Supabase, which makes them N; what counts as signed in is tested). A case found not to keep its rule goes to the owner, not in this file.

<details><summary>The tests of each rule</summary>

| Rule | Tests |
|---|---|
| AUT-1 | is the person they signed in as; a password session is nobody; and reads nothing of the person's; however the method is written; an emailed code is the person; the test accounts still sign in with a password |
| AUT-2 | agrees to a later version; gives their details and agrees, the first time; under 18 registers with a parent agreeing; is told whether they have agreed; nothing is recorded the first time without their name, mobile and date of birth; agreed before a version that must be agreed: asked again; agreed to it: not asked; a made-up version is refused; nor a date no version was published on; the record cannot be written directly; someone not signed in cannot record a tick; nor register; someone who never agreed is new; register needs every detail; and a real mobile; and a name in letters; and an age from 5; and a version there is; a refusal leaves no half of it; registering saves their details and agreement; under 18 cannot register without a parent agreeing; nor by saying no; nor by agreeing without the form; the parent agreeing is written down, and only for someone under 18; names in other scripts pass, others do not; the tick is written once for the person and version |
| AUT-3 | knows which Terms apply, signed in or not; ...and writes none of it themselves |
| AUT-4 | sets a day for new Terms |
| ASC-1 | the public page; not of a suspended association; a signed-out visitor reads the public page; the About text on the public page is at most 1,000 characters; an unknown address gives nothing; the associations table stays closed to them; a linked office bearer shows the member's name as it is now; ...the typed one where their details are not shared, and never another association's member; the public page gives no member's id |
| ASC-2 | the card of an association to join; not of a suspended one; the card of an association has no office bearers; but gets its card, without addresses or answers |
| ASC-3 | the settings; ...with the association; what showing their own past games needs, and no more; the card alone, where they have asked or were turned down; ...where membership is not required, waiting is enough; nothing of an association they have no place in; a member reads their association; an outsider reads no association row |
| ASC-4 | the …; umpire cannot change settings; a Full Admin can change the contact; a Full Admin can write the About text; ...or an unlisted setting; an unknown time zone is refused; a real one is saved; huge settings are refused; a huge name is refused; a stored unknown zone reads as Sydney; a Full Admin adds a logo; not under any other kind of name; not in another association's folder; not in another store; a limited admin adds none; ...and removes none; a Full Admin removes it; the allocation settings over the size limit; ...and within it; as many as there may be; a Full Admin sets the address; not an address: ; and takes it out again; an admin who is not a Full Admin does not; nor one of another association; an odd address from before stops nothing else |
| ASC-5 | the …; the features; officer cannot change plan; officer cannot set the PlayHQ org id (platform owner only, 0006); a reserved name is refused as an address; a staging name is refused as an address; an admin cannot change their association's address; so is a feature switched on |
| ASC-6 | a new association |
| ASC-7 | ; the platform owner signed in to the app neither; a Full Admin does not close the association; ...or take the copy of everything; [SR-41] deleting an association with games; [SR-41] ...one without; [SR-41] ...or emptying the table; closed is not a word to type; ...also not for a new one; not asked for: no closing; asked by somebody who is no Full Admin; nobody confirmed it; the other Sam Lee sees games, rounds, reports and a pull-out of their own; from the request on it is read-only; asked twice; stopped: it goes on as it was; three things are in the way: the 14 days, the copy and the backup; ...so it does not close; every list is there, and counted; as many games, appointments, reports and members as there are; nothing of another association, no account number, key or sign-in, and no address of someone deleted; someone who has not shared shows only what the association typed in; ...typed in, not their own; the statistics in the copy are the record's; a copy with a line too few is not written down; ...nor one with a list missing; ...nor an empty one; that a copy went out is in the change history, with how many lines; a backup from before the request; 13 days: one too few; a published round to come: in the way; ...and the copy is out of date now; nothing in the way, and a code; the preview says what is left by hand: a logo, its web address and an open invoice; another name than its own; a code that is out of date; switched off; it stops half way; ...and nothing of it happened; [ASC-7] every past game, report, pull-out and name is there, letter by letter; its name, groups, grades and seasons stay; contact, address, About, office bearers, admins, settings, switches, years, answers, drafts, queue, key: all gone; published minutes and who came stay; the meeting without them went; every account is still there, and every other person's own record, but for someone it had typed in who never signed in; the other association of the same people is untouched; the invoice stays; one line in the change history, without a name; the line for the owner's list names the association only; [STA-1] an umpire still has all of their own past there: the same games, rounds, reports and pull-outs; ...listed as closed; ...and is read-only there; ...sees nobody else's; who was its Full Admin is nobody there now, and still is one elsewhere; nobody joins it any more; ...and it is not on the list; its public page is gone; [SR-41] deleting a closed one; it is not opened again by hand; ...or renamed by setting it up again; ...or given an admin; closing again says there is nothing to do; what is left is the logo; [SR-40] a new association of the same name has nothing of the closed one; sooner than 14 days needs a reason; an empty association closes too |
| ASC-8 | groups and how grades are grouped; a group; ...onto the settings as they were read; a Match reports admin cannot change the groups; ...or how grades are grouped; a Members admin cannot change the groups; an Allocate admin changes the groups; ...and so does an Availabilities admin; too many groups; settings as they were read are saved; the same copy again is not; ...nor another association's |
| ASC-9 | how people join, the form and the types; not when the membership year starts; a bad joining setting breaks no read; ...but still how people join; joining settings of the wrong shape are refused; good ones are saved |
| ASC-10 | the report questions and due days; ...but still the report questions; too many questions on a report |
| MEM-1 | asks to join; an admin asks like anyone else; asks again, waiting to be approved; not already approved; umpire cannot join as active; someone turned down cannot delete the rejection and ask again; nobody joins as a former member; a plain request goes in; no request while joining is closed |
| MEM-2 | takes back their own request; a former member does not delete their line, even when they were never on a game; a waiting request can be taken back; a membership over the size limit |
| MEM-3 | a person by hand; ...with a type: Availabilities adds a name and nothing more; sends an invitation; officer can create a person record, and sees them on their list; admin adds a new person, then sees them as a member; a member who is not an admin cannot add people; an added person is invited; Availabilities cannot make a member; ...and adds no person directly |
| MEM-4 | a member straight away, from a list; a bulk member is invited and on the list |
| MEM-5 | accepts their own invitation; declines it; an admin cannot answer for them; nor call the answer for someone else; their own row cannot just drop the invitation; nor approve themselves; accepting makes them a member who shares; an answered invitation cannot be answered again; declining ends the membership; and gives no access; adding them again invites them again; making a sheet non-member a member invites them |
| MEM-6 | approves; rejects; an approved person is a member at once; a Full Admin may approve themselves; an admin without Members does not; not themselves, with Members or without; not by taking the request back and adding themselves as a member; nor turns one down; umpire cannot approve themselves; officer can deactivate a member; a limited admin cannot change their own membership |
| MEM-7 | suspends; lifts a suspension; a Members admin does not suspend a Full Admin; a Full Admin suspends another Full Admin; a Members admin does not lift a Full Admin's suspension; ...or remove the membership that carries it; another Full Admin lifts it; a suspended admin without Members does not lift their own suspension; not their own: not with Members, nor a Full Admin; a suspended admin cannot delete that decision |
| MEM-8 | the type; renewed; umpire cannot change membership type; nobody gives themselves a membership type; nobody gives themselves a membership year |
| MEM-9 | removes a member; not one who is on a game; admin deleted an approved member; a member on a game cannot be deleted (their appointments stay); an admin of another association cannot delete |
| MEM-10 | leaves the association; a member with no games to come may, and becomes a former member; a published round with no copy of what was sent counts the board; not while the published copy still has them on a game to come; the past ones hold nobody, and stay; nobody who is waiting, suspended or former has a membership to leave; as MEM-2 |
| MEM-11 | a member's line; their own line; umpire sees only own membership lines; officer reads no other association's membership row |
| MEM-12 | a past year's list; their own years; ...no past member lists |
| MEM-13 | where else a member belongs; not where they are only suspended; officer sees which other associations a member belongs to; ...and so do their other memberships; nobody else learns where someone belongs |
| MEM-15 | an association they are no longer in; someone who left: the day, and what was held until then; suspended, and taken off the list; a suspension lifted: all of it again, and not a past association; deleting a person still works, and takes these with it |
| MEM-14 | moves a membership to another …; a member cannot move their membership; an admin cannot move one either; a member id cannot be a reserved word |
| PRO-1 | their own profile; reads their own profile; not the email address; umpire may set own wish; umpire edits own details; not a mobile that is not Australian; nor a name with digits; nor a date of birth in the future; nor a mobile taken off once given; a new name reaches appointments in every association; ...and what was published; a profile has a size; a changed name still reaches a locked round (0035) |
| PRO-2 | a member's mobile and accreditation; not of a member who does not share; while invited, only what the association entered; officer sees members profiles; an added person's private details stay hidden; ...in the people table too; a made-up membership gives nothing; a made-up sharing flag is not believed; once they share, their association sees them; Availabilities sees a mobile, not a date of birth or address; Allocate sees a mobile, not a date of birth or address; nothing of their own shows while invited; what was uploaded shows while invited; the association then sees their latest details |
| PRO-3 | a member's date of birth and address; ...or straight from the profile; Members sees everything |
| PRO-4 | a member's name; members read no profile of another; names only, on a published round; umpire cannot see another umpire profile; Match reports sees a name and email only |
| PRO-5 | never what is already there; straight on the profile; a blank; officer edit of person changed nothing; adding never changes an existing person; blank mobile filled in, name kept; an admin elsewhere cannot fill in a non-member; a new person an admin adds shows by name, and what the admin typed is not put on the person (0035); Availabilities fills nothing on a profile |
| PRO-6 | switches sharing on for themselves; not for someone else; an admin cannot switch sharing on for them; ...nor by saving the member again |
| PRO-7 | what was entered about them; they can read what was uploaded about them |
| PRO-8 | a member's join answers; ...nor beside the member's line; their own; another association's answers are not readable; ...and their join answers are put away in member_answers (0044); join answers have a size; answers leave the membership row; Match Reports reads no join answers; Members reads them |
| PRO-9 |  an account…; the made-up record is what the tests say: 350 games and 120 reports; a Full Admin does not delete an account; ...or look at the preview; the lines of deletions are not theirs to read; ...or to write; nor the platform owner in the app: only the SQL editor; nor the app's server key; switched off until the owner opens it; ...and closed again a day later; a session that is signed in as somebody is not the SQL editor; the preview only reads, names the other person of that name, and every association; ...that a name is in text others wrote, to be looked at by hand; the only Full Admin: in the way, and no code; one of two Full Admins: not in the way; the platform owner: in the way; under 18: it says who has to ask, and that the parent's agreement stays; nobody of that address: nothing; a published game to come: in the way; ...and refused; the only Full Admin: refused; a code of somebody else; a preview that is out of date; a request without a number, or with an address in it; two accounts with one address: which is it?; it stops half way; ...and nothing of it happened: everything is as it was, and no line is left; the address is nowhere but in the change history from before; the deletion copied nothing into the change history: one line for each association, without a name; no mobile, birth date, address or accreditation is left; [PRO-9] 350 games and 120 reports are there, name and words the same; the published copy is as it was; the other Sam Lee, and everyone else, are untouched; two people of one name are still two; pull-outs stay, the reasons are gone; so is the one that was on its way to somebody; what is not yet published, admin rights, answers, usage and limits are gone; of their availability only the games pulled out of, which are counted; the office bearer is off the public page, the other one stays; another's address that ends the same is left alone; the sign-in, its sessions and Supabase's own log of it are gone, and only theirs; published minutes keep who came; a meeting without them does not; the line for the owner's list has numbers only; [SR-39] the pass still on their phone is nobody's; [SR-39] ...and makes no new record with it; [SR-39] ...nor registers; [SR-40] the same address and name, registered anew, has none of the history and no rights; [SR-40] ...and can't take what stands in the deleted one's place; an admin does not bring the deleted one back; ...or take the name away; ...or make it an admin; an admin still sees the name on past games, and no address; a second run does nothing to the new account and changes nothing; a line copied badly; ; [PRO-9] after ten deletions every game, report and pull-out is counted as before, under the same name; someone without any game, report or pull-out is gone, name and all, also from a note on a game; that a parent agreed stays, with no address and no name beside it; deleting again says there is nothing; the last Full Admin of two, once the other is gone; usage counts go after 13 months, not before, and an account that is gone leaves no number; after 40 days the account's number goes from its line, not before |
| ADM-1 | their own permissions; who the other admins are |
| ADM-2 | adds an admin; changes what an admin may do; removes an admin; never their own permissions; ...nor adds themselves; the last Full Admin is not made less; ...or removed; umpire cannot add an officer; officer still present; ...and no new admin; taking an admin off keeps what they could do |
| ADM-3 | an admin need not be a member; the only Full Admin keeps their rights while suspended; ...but not when there is another Full Admin; no admin right is left while suspended: ; ...nor while rejected; a former member who is an admin keeps their rights; an admin who declined to be a member keeps their rights |
| ADM-4 | saved with Allocate or Availabilities alone, an admin holds both; an admin saved with Availabilities may allocate; not held by an admin saved with neither name |
| AVL-1 | their own answers; ...where membership is not required; a former member asks to join first; a former member who has asked again, where membership is not required; not for a season that is not there; umpire cannot write availability for someone else; own availability saved; a request waiting for approval cannot give availability; with membership not required, a request can give availability; someone turned down cannot change their availability; a member saves availability for the season; not for a made-up season; nor a huge row |
| AVL-2 | ...for a day that has passed; someone else's, for a day that has passed; the days to come in the same save go through; a sheet cleared of its days to come is left as it was sent |
| AVL-3 | someone else's answers; a Match reports admin reads no availability |
| AVL-4 | someone else's answers; ...or gives them for someone |
| AVL-5 | seasons and dates; ...changing them; ...onto the season as it was read; Availabilities saves dates and answers; a first season, when there was none; the season as it was read is saved; the same copy again is not; ...nor a new one, by someone who has not seen the one in use; dates that are not dates;  |
| AVL-6 | the season's dates; ...where membership is not required; no season calendar; a member reads the groups and grades; ...and when the fixtures were uploaded, not the address of who did it; someone waiting reads no groups, grades or dates; ...nor does someone suspended |
| PLU-1 | sets it up; switches the feature on; (app) player umpiring is off unless the platform owner has switched it on for the association |
| PLU-2 | puts nobody on a game themselves; (app) a chosen game goes on the board with the name filled in and the grade turned on; (app) a game a regular umpire already holds is not given a player umpire as another; they are put in if the place is ever emptied; (app) a choice naming an open group cannot put them on a game of another group |
| FIX-1 | a game they are not on; ...its ground and time; a game they were given; the fixture list; ...where membership is not required; umpire sees both games (fixtures); two-day game has two day rows; u2 sees nothing in an association they have not joined; other association officer sees no pdca games; anon cannot read; waiting for approval: no games; a member sees every game; the fixture list has every round, without who is on it; ...and no fixture list |
| FIX-2 | a round; a game, saved with its days; ...onto the game as it was read; ...a round's own details; a grade; a game's teams; never to another association; save_games saves a two-day game with an appointment; umpire cannot save games; Match reports cannot change allocations; ...or add a round; a round cannot be moved to another association; ...or renamed; an admin of two associations changes a round in its own; ...but does not move it to the other; ...or give it another id; an update saves the new ground and teams; ...and the ground is there; a game new to a round starts with no one, as before; ...so a game moved to another week is allocated again; a game as it was read: saved, with its umpires and days; the copy read before that save: nothing is saved, and it says which; the fixtures fetched again, or the round published, is no change to a game; a day, an umpire or anything else on it changed is a change; one of two changed: neither is saved; a game that is gone is not put in again; more than 500 at once; a round's own details: only what is sent changes; ...and a round that is not there is said to be not there;  |
| FIX-3 | deletes a round not published; deletes a published round; deletes a published game; never a locked round; deleting a game still takes its appointments with it; ...or delete games or rounds; Members cannot delete a game; Allocate cannot delete a published round; no Publish: a published round keeps its games |
| FIX-4 | reads game notes; writes them; the notes are not kept on the game; an admin reads them beside it; a note can be cleared, and what is not sent stays; a member still reads the game; but none of its notes; nor writes one; the notes go with the game |
| FIX-5 | a locked game's …; the ground once a Full Admin has opened it; a locked round keeps its dates; ...its grounds; ...and its times; no day is added to a game in it; ...or moved to it; a locked round keeps its teams; ...its places; ...and its games: none is hidden; ...none added; ...none moved in; and saving it from the board is refused; ...who changes no ground either; ...and a save with new grounds and teams goes through; opened by a Full Admin, its ground and teams change; the round is locked; a locked round's game is not changed this way either |
| FIX-6 | a postponed game to its new week; a played game does not leave its locked round; the rest of the update is saved; ...nor one without a date; ...nor one added by hand; ...nor to a round that is not there; ...nor within its own locked round; ...and they keep their round, date and umpire; an admin without Allocate moves no game; nor does an umpire; nor another association's admin; a postponed game is saved in its new week; ...with its new date and nobody on it; ...where umpires are allocated as usual; the round it left is still locked |
| ALC-1 | a draft round; who is on a draft; ...or that there is one; umpire cannot see draft appointment; officer sees draft appointment; draft round appointments are draft; waiting for approval: no rounds, days or appointments; a member sees published rounds only; a member sees published appointments only; a member does not read the working board of a published round |
| ALC-2 | allocates an umpire; changes one; takes one off; ...and remembers how many umpires a grade gets; not someone of another association; umpire cannot add an appointment; Allocate changes an allocation; a season's settings within the limit; ...over it; a round over the size limit; a title over the size limit; a game over the size limit; a ground over the size limit; game notes over the size limit; the umpire on it stays, whatever the update thought; ...and how many it needs, and its other details; ...and who allocated it; two umpires swap places; ...one comes off, a ground changes and a day is added; ...and only those are in the history; the first settings, when there were none; another part beside it: the first stays; a part that is not what was read any more: changed, and nothing is saved, the other part neither; as it is now: saved; what is not settings;  |
| ALC-3 | (app) someone waiting can be allocated only where membership is not required; (app) a member, and a non-member who gave availability, are offered for a game; (app) someone suspended or turned down is not, whatever they answered |
| ALC-4 | publishes; publishes again; publishes with the last look at the answers; ...never through the details of a round; unpublishes; publishing a round publishes its appointments; a round to come is published; ...and unpublished; Allocate alone does not publish; Publish without Allocate publishes nothing; someone has said no to the second day: nothing is published, and it says who and where. Another group's answer, an older season's and a player umpire's own game do not count; someone else's mark, or one made up, is no confirmation; confirmed, and then another day is a no as well: asked again; someone else put on a game meanwhile: not published, whatever was confirmed; an umpire left out of the check: nothing is published; ...or checked for another day; what cannot be read is not published; ...and none of that published anything; confirmed, and still the same: published, and their answer stays as it was; again, with a yes now: no question, and nothing is left of the last one; no answer is not a no; a phone whose clock is ahead does not leave it looking changed; Allocate alone does not publish this way either; ...nor through a round's details;  |
| ALC-5 | a published round; their own game only, with nobody else's name; who else is on the games; not the working board, which can be ahead of what was published; ...where membership is not required; umpire sees published appointment; someone suspended keeps the game they were given; ...with its round and appointment, and no others; a round with no published copy still shows; a suspended member reads no whole round; only their own name in their past round; and no working board rows of others; (app) the admin is warned, in words, about someone suspended or former who is still on a game |
| ALC-6 | a locked round's umpires; what was published of it; its umpires once a Full Admin has opened it; publishing it once opened; a round can be changed up to a week after its last day; a locked round cannot get new umpires; a locked round's umpires cannot be changed; a locked round's umpires cannot be taken off; an opened round can be changed; closed again, it is locked; nobody moves an umpire out of a locked round; a new date does not open a locked round; ...nor does removing the date; a game stays in its locked round; and Allocate alone does not delete it; nor a Full Admin while it is locked; rewriting a future date locks nothing; a reopened round's games are deleted; ...and the round; no record is left behind; an open round still changes; a locked round is not unpublished; ...nor its published copy changed; ...or removed; ...or its time; ...not even with a new date in the same save; a locked round is not published for the first time; nor by saving it as if it were new; its other notes still save; nor does a Full Admin while it is locked; opened by a Full Admin, it is published again; closed again, what umpires see is locked |
| ALC-7 | opens a locked round; not for longer than a day; an opening cannot run longer than a day; an umpire cannot open a round; an umpire cannot see openings; another association's admin cannot see them |
| WDR-1 | pulls out of their own game; not for someone else; it stands: they cannot take it back; cannot withdraw as someone else; someone only waiting cannot file a pull-out; a pull-out must have games as a list; ...of games; a genuine pull-out is kept; (app) a pull-out stands: saying Available again or choosing the game again never puts them back; (app) a pull-out cannot name someone else or say for itself that a place was freed |
| WDR-2 | ...once the day has passed; ...nor hidden among days to come |
| WDR-3 | pull-outs; umpire cannot read withdrawals |
| WDR-4 | marks one as dealt with; ...or pull-outs |
| REP-1 | sends their own report; not after the due date; not for a round not published; changes it while it is open for them; an umpire sends a report for their game; an umpire changes their own report; when a report was sent, and for which game day and round, are the database's to say; ...and its questions are worded as the association asked them; a report with answers of the wrong shape is refused; or with questions that are not a list of questions; an umpire cannot report as someone else; an umpire cannot report on a game they were not on; nor on a round not yet published; a report cannot be sent after its due date; a reopened report can be sent; once the 24 hours are up it is locked again; with no due date a report is never locked; ...or its match reports |
| REP-2 | a report; their own, turned down or not; an umpire cannot read another umpire's report; the admin reads every report; an admin of another association reads none |
| REP-3 | someone else's report; ...or writes it for them; an umpire cannot change another umpire's report; an admin cannot write a report for an umpire; Match reports cannot change an answer |
| REP-4 | opens a closed report; not for longer than a day; a reopening cannot run longer than a day; an umpire sees their own reopening; an umpire cannot reopen their own report; another umpire cannot see it |
| REP-5 | removes a report and says why; not without a reason; not straight from the table |
| MTG-1 | calls a meeting; changes one; calls one that has already started; moves one into the past; renames one already held; cancels one; a meeting id over the size limit; (app) a new or moved meeting cannot start in the past |
| MTG-2 | a meeting for all members; a meeting for office bearers; one held in another year they were a member; their association's past meetings; the agenda of one, minutes or not; a member sees what was held in their own years, and nothing to come; ...nor in the table itself; held after the day it stopped: not theirs; the year's start is moved: what they may see stays |
| MTG-3 | replies for themselves; to a meeting for office bearers; not once it is over; not for someone else; ...but still changes their reply; what they still read, they can no longer answer |
| MTG-4 | checks in with the code; joins online and gets the link; to a meeting for office bearers; joins an office bearers' meeting online; not …; not by writing it down themselves; no zone chosen: Sydney; an empty one: Sydney; an unknown one: Sydney, and nothing breaks; no such association or meeting: no window; a second before it opens: not yet; the moment it opens; 4 hours after it starts; a second after that: over; the zone cannot be asked from the app; (app) the page opens and closes check-in on the association’s clock, whatever the phone’s |
| MTG-5 | the check-in code; the online link; the link is put away and nobody is named; ...nor the meeting link |
| MTG-6 | who attended; corrects it; a member's own reply is not logged; an admin's correction and removal are logged; a member cannot move their line to another association; ...or to another meeting; nor does an admin move it; ...and the admin's correction is still there |
| MTG-7 | saves minutes for review; publishes them; reads minutes not published; not straight into the table; not before the meeting; saved for review, with the name of who saved them; nothing written: not published; odd or oversized items are refused; another admin publishes them; one without a name is An admin; a save over someone else's is refused, and says whose; corrected, they stay published; each save is in the history, without what they say; deleting an association takes them all |
| MTG-8 | published minutes, and who came; an office bearers' meeting; not before they are published; no names and no minutes before they are published; a member reads them, with who came and who apologised, by name; no address anywhere in it; ...nor opened by its id |
| NOT-1 | (app) someone who can give availability is told about a date they have not answered; (app) someone the season is closed to (AVL-6) is told nothing |
| NOT-2 | an alert email to the association, by pulling out; without pulling out; after pulling out; ...without knowing the address; to no other address; a mail message has a size; and fifty a day is the most; what was waiting before this is marked old; off by default: the pull-out is saved, and no email written; it is off for everyone until the owner turns it on; one email, for that association, to its address; not where it is off, nor where there is no address; the queue holds no name, address or words of the app; the same pull-out sent twice is refused, so it is one email; no second email for the same game and day, none for a game or day that is not theirs, or no game at all; the pull-outs are saved; another day of it is another pull-out, and another email; given the game again and out again: told again, once; what an app adds by itself is old, whatever it says; nobody reads the queue; nor changes it; or sends it; ...or reads what it says; when the email can't be written, the pull-out still stands; it names the umpire, the game, the day, the time and the ground, and says it is soon; and no email address, phone number, or anything the app said; names are only text; without the owner's word in the Vault nothing leaves, and both are put away; the key alone is not that word; switched on: nothing from before goes; sent once, to the address set now, with a key that makes Resend take it once; a passing fault: tried again in 5 minutes, not at once; ...with the same key; no answer at all: tried again too, 15 minutes on; too many: an hour at least; and nothing else goes for that hour either: sign-in codes come first; taken by Resend: accepted, never called delivered, and not sent again; ...not again; "taken before" is taken; refused for good: given up at once, with why; the owner is told among the reports, without anyone's name; ...once a day; and the pull-out itself is still there; a long outage: still waiting after six tries, six hours on, while the game is ahead; ...and tried again after a day: nothing is given up for its age; switched off for the association: what was waiting does not go; no address any more: nor then; the game is gone: nor then; what is done with goes after 30 days; what is old is the owner's to remove; the database says when a round was published; all 120 pull-outs saved and each has its email, 70 of one association and 60 of one person; when a pull-out was made is the database's to say, not the app's; a back-dated repeat makes no second email; ...nor after the first pull-out was removed; five at a time, and no association waits behind another; all 120 accepted, each asked once with a key of its own; each to its own association's address; a run that is cut off leaves nothing asked and nothing half done; the day's quota used up: nothing more is asked, and all 30 still wait; waiting an hour is seen among the reports, once; after an hour one is asked to see, not all; capacity is back: the rest go; the month's quota: looked at again in six hours; too many a second: two minutes, with a new key as it was turned away unread; no answer: asked again with the same key; after a day without an answer it is given up, not risked twice; the first answer was lost, the next try was planned for hour 22 and comes up at hour 28: it does not go; ...and the owner is told to look; within the day it goes, with the same key; no key for hours: it waits; ...and when the key is back days later, what is in doubt still does not go; in doubt, and the address has changed: the new one is not told what the old one may know; never tried yet: it goes to the address there is now; in doubt, then too many a second: still the same key, as another could make it go twice; ...and "that key was used for other words" then proves nothing: for the owner to look up, not called accepted; a 500 may have sent it: tried again, and in doubt; a 503 did not take it: tried again, without doubt; Resend away for three days: what it never took is still tried while the game is ahead; a request the database never sent is taken back, so it can't go by itself hours later; it is not in doubt and is tried again; in doubt when sending is switched off: written down as that, not as never sent; ...and the same when the association switches it off; switched off and on again between two runs: it does not go; address taken out and another put in: it does not go to the new one; ASC-6 suspended: what waits is stopped; switched off while a try was on its way: no second try; what waited from before sending was last switched on is never sent; a game that is gone or over: expired, not sent, and one that was delayed is reported; on the day, three hours after the start, there is nothing left to say; ...and just started, there is; (app) both ways of pulling out end in one saved pull-out, and the app writes no email itself; (app) the umpire is never told that somebody has been told or emailed; a game within two days: speak to somebody too |
| FBK-1 | a suggestion in their own name; not in someone else's; one bulk insert cannot pass the feedback limit; nor an eleventh report; a report gets a reference nobody can guess; the same press again is the same report; the sender is their sign-in, and an association they are not in is left off; details that make no sense never stop a report; reports work with that switch off, and no details are kept |
| FBK-2 | reads feedback; answers it; the feedback email shows the address beside a typed name |
| USE-1 | adds a count; reads them; at most 2,000 usage counts a day; a usage count cannot be given an old date; nor one request go past the limit; ...nor counted the old way, and nothing says no; ...and is not counted the old way |
| USE-2 | their own visit and a step; not in someone else's visit; not straight into the tables; nothing is kept while the switches are off, as they are to begin with; with only errors on, a screen is not kept, a failed save and a fault are; the same record sent again, in one request or the next, is kept once; a name that is not on the list is left out, and counted; the role is the database's own answer; an association they are not in is not kept; the time is the database's, less how long the app held it; no name, address, link, message or stray text gets into any column; ...though the records themselves are there; more than 50 records at once; nor without a visit of a proper kind; past the day's limit it is told to stop, without an error; nor more than 60 visits a day; on a test database someone real is not recorded; a test account is, and never counts as a customer; ...18 today is 18; ...tomorrow is not; a member known to be under 18: a fault is kept, a screen is not, and the app is told; an age that is not known is not guessed |
| USE-3 | the totals; which days are missing; who came back to a feature, in numbers; the kinds of fault; one fault is one group: how often, since when and in which versions; a fault after a release, in a visit from before it, is the new version's (0074); one person on two devices is one person; an internal visit is nobody; how people move, and what they finish of what they start; an association's day is its own; done twice, the totals are the same; a raw day goes after 30 days, once added up; yesterday stays; how long screens take is added up too (0073: a digit in the name once stopped the whole night); the night touches no count from before, and nothing of an association; who used what in the month stays, for coming back to it; fewer than 5 people are not given as a number, nor what would give them away; a day with almost nobody says nothing at all; not more than three years at a time; a day that fails is noted, kept a week for another try, and stops nothing else; mended, the next night catches up; a day let go without a total stays noted; a night that runs out of time keeps what it did, the oldest day first; and the nights after do the rest; dev, staging and production are told apart by the address; a test database never holds production; no app can call its use made-up; each day says what its figures are worth; a week with a missing day has gaps, one that is not over is so far, a whole one is ok; an association with too few people is kept back, and the next smallest with it; a part that would give away the rest is kept back with it, and so is one of something in one association; one environment is never in another's figures; weeks, months and seasons end where they should |
| USE-4 | reads …; runs the nightly job or its parts; a deleted account's records go that night, everyone else's stay; a deleted association's people go too; its totals stay; and what was kept before we knew goes the next night |
| FBK-3 | with a reason, which is written down; not without one; the details are built again from what is allowed; a member opens no details, their own report's neither; the owner sees that report's visit and its faults, once it is written down; ...and it is written down; a reference that is not one; what a report's saves changed: how many rows of what, by the sender, there; never the values |
| EXP-1 | starts an import of members; starts an import of availability; starts an import of fixtures; what an import of members saves; what an import of availability saves; what an import of fixtures saves; old answers are removed, fingerprints kept; a turn is taken; ...and renewed by the same import; a second import of the same person waits; ...in another association too; ending someone else's token ends nothing; ...so the first still runs; another admin is not held up; a kind that does not exist; no token; a finished one makes room; one that was never finished lapses; the turns cannot be read, nor the daily counts; too many games at once; ...the most there may be; ...and all are there; a game with too many days; not a list; signed out, no turn; nothing is said while an import runs; an import that ends is written down, its people counted once each; ending it again says nothing more; availability is not copied to the history, so not counted; an unknown ending is a plain one; one never ended is written as not finished, where it was; (app) a pasted sheet is planned before anything is written; (app) importing writes availability and can add the people it does not know; (app) doubtful answers are held back until the admin accepts them |
| EXP-2 | downloads the members list, which is written down; downloads a meeting's attendance, which is written down; downloads the allocations of a round, which is written down; downloads the members list, the new way; emails a list of members, or copies their addresses, which is written down; ...the umpires of a round; ...who has not answered, or not sent a report; a download is written down once, however often the same press asks; ...another press is another download; it says who, as what, which, how many and how; not of a meeting of another association; not a round that is not there; an unknown list; a made-up number; an address does not get in; the way the app did it until now is the same thing; an email to a list: started, by whom and for how many, once, and nothing about who or what; addresses copied; the addresses themselves do not get in; nor for another association's round; there is no download of availability; nor an email to who attended; Meetings is not Members; a limited admin's role is written; a member, or a visitor's try, leaves no record; two hundred downloads in a day is the most; ...nor a download allowed; (app) a page, and the lists downloaded from it, opens for the permission it needs and for a Full Admin; (app) ...and for no other: one permission at a time, all the others together, none, or a member |
| STA-1 | their own games, in every association together; their own games |
| STA-2 | a member's pull-outs and answers; not from the member's other association; (app) a page, and the lists downloaded from it, opens for the permission it needs and for a Full Admin; (app) ...and for no other: one permission at a time, all the others together, none, or a member |
| PHQ-1 | the stored connection, or its key; not while the feature is off; is let through to connect it; not in a suspended association; whether it is connected is for its admins; the server reads what Settings shows of a connection; ...not where the key is, and writes it only through its functions; ...which are the server's alone; who connected it is written down, and nothing of the key; (app) a Full Admin reaches the check of what they typed; and removes the connection; (app) removing works while suspended or switched off; connecting does not; (app) other admins, members, visitors and admins of another association change nothing; (app) nobody reads the key back: only its last characters are shown |
| PHQ-2 | removes it only through the server; is let through to remove it; ...in a suspended association too; ...but the connection can be removed, and an update ended; so is who asked to remove it; (app) a Full Admin reaches the check of what they typed; and removes the connection; (app) removing works while suspended or switched off; connecting does not; (app) other admins, members, visitors and admins of another association change nothing |
| PHQ-3 | not while the feature is off; is let through to the seasons; is let through to the games; takes the turn to update them; not in a suspended association; cannot change how often; a trial or active association may; each refusal says which; an unknown request is refused; no switch of its own and off for everyone: off; on for everyone, and off where it was switched off; a turn is taken, and renewed; a second tab waits; the one with the turn goes on; another association is not held up; another admin waits too, even with the same token; ...and cannot end it; looking at the grades goes on meanwhile; one never finished lapses; a finished one makes room; ...for anyone; a turn needs a real token; signed out, no question; the feature is not asked from the app; an update that found nothing new is not written; one that failed is, with how many games it had saved; (app) an admin who allocates gets past the door; nobody else does, nor anyone while it is off or suspended; (app) one request, in order: size, who, a known action, the database, and only then a key; (app) the app asks for nothing that would be refused; (app) PlayHQ is refused when the feature is off or the association is suspended |
| SUB-1 | adds …; adds no person in a suspended association; fills in no blank of a member of a suspended association; reading goes on; every table was tried; suspended association is read-only; suspended: settings stay; suspended: no logo is added; ...or removed; no import starts in a suspended association; ...but one under way can be ended; suspended: nothing is fetched or connected, and no update starts; no update is saved in a suspended association; a suspended association is read-only for games; ...dates; ...and publishing; ...and the allocation settings; ...and a round's details; every table: nothing is changed or deleted |
| SUB-2 | an invoice is past its due day: nobody …; ...nobody pulls out either (WDR-1 waits for the association to be told directly); ...reading goes on; a Full Admin does not mark an invoice as paid; ...or read the table; an association without an invoice is as it was; a trial that is over charges nobody and closes nothing; no invoice without an agreed price; less than 30 days' notice; it starts before they agreed; nobody agreed; agreed: still open, and nothing is due; nothing is charged for the time before it; seven days before: a reminder to send, and it is open; an invoice does not change; ...or go; on the day itself: open; the day after: read-only, by itself; nothing is deleted for it; another association of other people goes on; its Full Admin signs in, reads everything, and is told which invoice; ...and saves nothing; ...no season; ...no round; ...no meeting; ...no import; ...but their own profile is theirs; a member elsewhere learns nothing of it; ...and can't join now; whether someone paid is not theirs to ask; the public page stays, and says joining is closed; paid: open again at once; a paid invoice is not cancelled; a payment written down by mistake is taken back; paying does not lift a suspension; ...and lifting it is enough once paid; lifting a suspension does not pay; a cancelled invoice holds nothing back; an invoice twice; nothing is charged for after the end; cancelling closes nothing; money is in the change history; paying does nothing for a closed one; read-only from midnight after the due day:  |
| PLT-1 | a first admin for a new association; a feature for everyone; the new helpers cannot be called from the app; who the platform owner is, is in the history |
| PLT-2 | opens an association's settings, which is written down; says they looked; signed in is not enough to read an association; not without a reason; ...or a kind that is not agreed; ...or with someone's address in it; ...or an association that is not there; none of which is written as access; with a reason it opens for an hour; ...and is written down; ...then the settings, dates and grades can be read; ...of that association only, and never its members; the same reason again is the same visit; ...written once; another reason is another; ...written too; after an hour it is closed again; what one of us opened, another has not; a record alone opens nothing; a Full Admin cannot say they are Oxley Tech; the SQL editor writes its own down, as itself; the server's own functions do not |
| AUD-1 | the change history; umpire cannot read audit log; an admin cannot read the audit log; other officer cannot see audit rows of pdca |
| AUD-2 |  the change history…; writes in the change history; audit log records changes; a change in the SQL editor says so; who, which association, what and when are the database's own; only what changed is kept, before and after, with which row it is; a setting inside the settings: only that one; a save that changes nothing is not a change; a board saved again writes nothing; every change of one save carries its number, and which request it was; ...beside who, when and which association, which stay the database's own; a number that is not one is left out, and the save goes through; someone else's number opens nothing and changes nothing |
| TEN-1 | a member sees their own lines in every association together; one association never sees the other's games of the same person; officer cannot write another association; outsiders cannot ask who is on a game; ...or whether a round is published |
| TEN-2 | an admin in one association has what they were given there; ...and only a member's rights in the other; every pair of permissions adds up, and gives nothing more |
| TEN-3 | (app) after switching association everything is asked for the new one, and nothing of the old one is answered from memory; (app) switched to another association meanwhile: it stops, and nothing is saved there |
| TEN-4 | a suspended member loses …; ...but keeps the games they were given; a lifted suspension gives it back |
| TEN-5 | a rejected member loses the games they were given; a rejected member loses the fixtures; and cannot remove the decision |
| TEN-6 | someone who has not renewed is on the list with last year's date; a type that renews by itself is renewed; nobody else is renewed, and they stay members; the nightly jobs renew and drop as usual beside an unknown time zone |
| TEN-7 | before the nightly job they are still a member; a whole year without renewing makes them former; ...without the fixtures; ...who may ask to join again |
| TEN-8 | someone suspended is not carried over, and stays suspended; (app) someone suspended does not carry over to the next year; lifting it leaves them to renew |
| TEN-9 | a permission taken away ends at once: …; an admin who is removed has nothing left; a permission given counts at once |
| TEN-10 | as SUB-1; as ASC-1; as ASC-2 |

</details>
