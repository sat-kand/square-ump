# Permission matrix

Who may do what in Square Ump. This is the agreed business rule book: code follows it, not the other way round. How the rules are enforced is in [SECURITY-STANDARDS.md](SECURITY-STANDARDS.md); missing safeguards are in [SECURITY-BACKLOG.md](SECURITY-BACKLOG.md).

**Changing it.** Only the product owner changes a business rule. A new role, permission, status or feature adds its rows here first. Anything UNDEFINED is refused in new work until the owner decides. What already works today stays as it is until then.

**This file is public.** It says what the rules are. A place where the app does not keep a rule and someone could use it goes to the owner directly, not here.

First written 26 December 2026, from the owner's decisions, the README, the Privacy Policy, the permission labels in the app, the final database rules (migrations 0001 to 0048) and the tests.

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

- **Admin permissions** (`js/perms.js`): **Allocate**, **Publish** (counts only with Allocate), **Availabilities**, **Members**, **Match reports**, **Meetings**. Several ticked add together; none takes anything away.
- **Admin and member are separate.** An admin is not a member until they join like anyone else. Someone who is both has both sets of rights.
- **Player umpire** is not a role. It is a way for a member to choose games, where the platform owner has switched the feature on.
- **Each association is judged on its own.** Every code above means "in this association".

## 2. How to read the tables

**A** ALLOW · **D** DENY · **C** CONDITIONAL (the condition is in the row) · **U** UNDEFINED (the number is the decision in section 7)

- **Admin** names the permission that is needed. Limited admins without it are denied. A Full Admin has every permission, so F is shown only when it differs. "any" means every admin.
- **Source**: *O* the owner's decision, *R* README, *P* Privacy Policy, *L* the label in the app, *S* security standards, *T* only a test or a comment in a migration.
- **Now**: what is built. *same* as the rule; *app* the app keeps the rule but the database does not; *differs*; *none* not built; *open* waits for a decision, and says what happens today.
- **Tests**: *yes* the database tests cover it; *part*; *app* unit or staging tests only; *no*.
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
| Global platform records | plans, feature flags, feedback, usage counts, change history, Terms ticks | the platform owner |

Appointments, match reports, memberships and statistics are kept for good (O). Only the change history is trimmed, after 400 days.

## 4. The matrix

### Signing in
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AUT-1 | Sign in with an emailed code or Google | A | A | A | A | A | A | A | A | Never with a password, except the `.test` accounts on staging | R | same | yes |
| AUT-2 | Record their Terms tick | D | C | C | C | C | C | C | C | Their own, for a published version | O R | same | yes |

### Association and settings
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ASC-1 | See the public page | C | C | C | C | C | C | C | C | The association has an address and is not suspended | O R | same | yes |
| ASC-2 | See the list of associations to join | D | A | A | A | A | A | A | A | Name and joining settings only; suspended ones are left out | O | same | yes |
| ASC-3 | Read the association's settings | D | D | U8 | A | U8 | U8 | U8 | any | | T | open: anyone with a membership, whatever its status | part |
| ASC-4 | Change name, logo, time zone, alerts address, About, contact, office bearers | D | D | D | D | D | D | D | F only | Any setting not named elsewhere is F only | O R S | same | yes |
| ASC-5 | Change plan, address or features | D | D | D | D | D | D | D | D | Platform owner only | O R | same | yes |
| ASC-6 | Create an association | D | D | D | D | D | D | D | D | Platform owner only | O | same | part |
| ASC-7 | Close an association and remove its data | D | D | D | D | D | D | D | D | Platform owner; how is U15 | none | none | no |
| ASC-8 | Change groups and how grades are grouped | D | D | D | D | D | D | D | Allocate or Availabilities | | R L | same | yes |
| ASC-9 | Change how people join, the membership form and types | D | D | D | D | D | D | D | U10 | F is allowed; Members is the question | R, and the app disagrees | open: Members may in the database, the app shows it to F only | yes |
| ASC-10 | Change match report questions and due days | D | D | D | D | D | D | D | Match reports | | R L | same | yes |

### Joining and membership
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| MEM-1 | Ask to join | D | C | D | D | D | D | C | C | Joining is open. Nobody arrives approved. R: an admin must change the decision (U18); someone who *Declined* may still accept | O R T | same | yes |
| MEM-2 | Take back their own request | D | D | A | D | D | D | D | D | | T | same | yes |
| MEM-3 | Add a person by hand | D | D | D | D | D | D | D | Members | They are Invited, not a member. Availabilities may add a non-member found in a sheet, nothing more | O R | same | yes |
| MEM-4 | Upload a member list | D | D | D | D | D | D | D | Members | They are members at once and are asked to confirm | O | same | yes |
| MEM-5 | Accept or decline an invitation | D | D | C | C | D | C | D | D | The person themselves only. R: only who *Declined* | O | same | yes |
| MEM-6 | Approve or reject | D | D | D | D | D | D | D | Members | Never themselves without Members. With it: U1 | O R L | open: a Members or Full Admin may approve themselves | part |
| MEM-7 | Suspend or lift a suspension | D | D | D | D | D | D | D | Members | On themselves: U1 | O R | open: as MEM-6 | part |
| MEM-8 | Change type, or mark as renewed | D | D | D | D | D | D | D | Members | Members renewing themselves is planned, not built | O R | same | yes |
| MEM-9 | Remove a member | D | D | D | D | D | D | D | Members | Not someone who is on a game | R L | same | yes |
| MEM-10 | Leave the association | D | D | A | U7 | D | D | D | U7 | | none | open: a member cannot; a member who is also an admin can | no |
| MEM-11 | See the members list: name, email, status, type | D | D | D | D | D | D | D | any | Everyone sees their own line. U11 | R P | same | yes |
| MEM-12 | See past years' lists | D | D | D | D | D | D | D | Members, Allocate or Availabilities | Everyone sees their own years | R | same | yes |
| MEM-13 | See which other associations a member belongs to | D | D | D | D | D | D | D | Members | The person shares, and is a current member there. Nothing else from there | O P | same | yes |
| MEM-14 | Move a membership to another person or association | D | D | D | D | D | D | D | D | | S | same | yes |

### Personal profile and information
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PRO-1 | See and change their own profile | D | A | A | A | A | A | A | A | One profile for all associations. Allowed even if an association is suspended. Not the email address | O R P | same | yes |
| PRO-2 | See a member's mobile and accreditation | D | D | D | D | D | D | D | Members, Allocate or Availabilities | The person shares. While invited: only what the association entered | O R | same | yes |
| PRO-3 | See a member's date of birth and address | D | D | D | D | D | D | D | Members | As PRO-2 | O R | same | yes |
| PRO-4 | See a member's name and email | D | D | D | C | D | D | D | any | M: names only, on published rounds | R | same | yes |
| PRO-5 | Change someone else's profile | D | D | D | D | D | D | D | C | Members may fill in blanks, once the person shares. Never what is already there | R | same | yes |
| PRO-6 | Switch sharing on | D | C | C | C | C | C | C | D | For themselves only, by accepting or pressing Share | O | same | yes |
| PRO-7 | See what an association entered about an invited person | D | D | C | C | D | D | D | Members | The person themselves | O P | same | yes |
| PRO-8 | See join answers | D | D | C | C | C | C | C | U5 | Their own. F and Members are allowed; Allocate and Availabilities are the question | P, and S disagrees with a comment in 0043 | open: all four see them | yes |
| PRO-9 | Have their account and details deleted | D | C | C | C | C | C | C | D | On request to Oxley Tech. Match and appointment history: U15 | P | none in the app | no |

### Admins
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ADM-1 | See who the admins are and what they may do | D | D | D | D | D | D | D | U11 | F is allowed | none for L | open: any admin | no |
| ADM-2 | Add, change or remove an admin | D | D | D | D | D | D | D | F only | Never their own permissions; one Full Admin always remains | O L | same | part |
| ADM-3 | Keep admin rights while their own membership is suspended | – | – | – | – | U2 | U2 | U2 | – | – | none | open: they keep them | no |

### Availability
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AVL-1 | Give and change their own answers | D | D | C | A | D | D | U14 | C | For a season the association has. W: only where the association does not require membership (U14). Admins must join like anyone else | O R | same for W; the README is out of date | yes |
| AVL-2 | Change an answer for a day that has passed | D | D | D | U9 | D | D | D | Availabilities | | none | open: they may | no |
| AVL-3 | See other people's answers | D | D | D | D | D | D | D | Availabilities, Allocate or Members | | R | same | yes |
| AVL-4 | Change someone else's answers | D | D | D | D | D | D | D | U4 | Availabilities is allowed (O); Allocate and Members are the question | O for Availabilities | open: all three may | part |
| AVL-5 | Add seasons, dates and groups | D | D | D | D | D | D | D | Availabilities or Allocate | | O L R | same | yes |
| AVL-6 | See the season's dates | D | D | C | A | D | D | D | any | W: as AVL-1 | T | same | yes |

### Player umpires (only where the platform owner has switched it on)
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PLU-1 | Set it up for the association | D | D | D | D | D | D | D | F only | Feature on | R | same | part |
| PLU-2 | Choose a game, or add one that is missing | D | D | U14 | C | D | D | D | C | Feature on, group open for it, place free. They are on the game only once an admin publishes | O R | app | app |

### Fixtures, grounds and teams
Grounds, teams and clubs are not lists of their own. They are part of a game, so the rules of the game apply.

| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| FIX-1 | See fixtures: grades, games, grounds, teams, times | D | D | C | A | C | D | C | any | W: only where membership is not required. S and X: games they were given | O R | same | yes |
| FIX-2 | Add or change games, rounds and grades, by hand, upload or PlayHQ | D | D | D | D | D | D | D | Allocate | A round or game never moves to another association | O R L | same | yes |
| FIX-3 | Delete a round or game | D | D | D | D | D | D | D | Allocate | A published round also needs Publish. A locked one is never deleted | T | same | yes |
| FIX-4 | See and write game notes | D | D | D | D | D | D | D | Allocate | Any admin may read them | R | same | yes |
| FIX-5 | Change the ground, time or teams of a game in a locked round | D | D | D | D | D | D | D | U9 | | none | open: Allocate may | part |

### Allocations, publishing and locking
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ALC-1 | See unpublished rounds and allocations | D | D | D | D | D | D | D | any | U11 asks whether every admin needs this | R | same | yes |
| ALC-2 | Allocate umpires | D | D | D | D | D | D | D | Allocate | The round is not locked | O L | same | yes |
| ALC-3 | Put a suspended or turned-down person on a game | D | D | D | D | D | D | D | D | Members and non-members with availability may be put on; non-members show a warning | R | app | app |
| ALC-4 | Publish, publish again or unpublish | D | D | D | D | D | D | D | Allocate and Publish | | O L | same | part |
| ALC-5 | See a published round | D | D | C | A | C | D | C | any | W: as FIX-1. S and X: only their own past games, with nobody else's name. Their games still to come: U3 | O R | same for past; open for upcoming: they see them | yes |
| ALC-6 | Change a round a week after its last day | D | D | D | D | D | D | D | C | Only while a Full Admin has opened it. Changing its dates does not open it | O | same for allocations | part |
| ALC-7 | Open a locked round | D | D | D | D | D | D | D | F only | For 24 hours. The platform owner may too | O | same | yes |

### Pulling out
There is no "accept": saying nothing means they are standing.

| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| WDR-1 | Pull out of their own game | D | D | D | C | C | D | C | C | A published game they were given. It stands: only an admin puts them back | R | same | yes |
| WDR-2 | Pull out after the game's day | D | D | D | U9 | U9 | D | U9 | U9 | | none | open: the database accepts it | no |
| WDR-3 | See pull-outs | D | D | D | D | D | D | D | Allocate, Availabilities or Members | | R L | same | yes |
| WDR-4 | Mark one as dealt with | D | D | D | D | D | D | D | Allocate | | L | same | yes |

### Match reports
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| REP-1 | Send and change their own report | D | D | D | C | C | D | C | C | A published game they were on, until its due date or while reopened for them | O R | same | yes |
| REP-2 | Read reports | D | D | D | C | C | C | C | Match reports | Everyone reads their own | R L | same | yes |
| REP-3 | Write or change a report for someone else | D | D | D | D | D | D | D | D | | R | same | yes |
| REP-4 | Open a closed report for one umpire | D | D | D | D | D | D | D | Match reports | For 24 hours | O R | same | yes |
| REP-5 | Remove a report | D | D | D | D | D | D | D | U6 | "Kept for good" and the Remove report button disagree | O, and the app disagrees | open: Match reports may | no |

### Meetings
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| MTG-1 | Call, change or cancel a meeting | D | D | D | D | D | D | D | Meetings | | O L | same | part |
| MTG-2 | See a meeting | D | D | D | C | D | D | D | any | M: meetings for all members, not those for admins | O | same | part |
| MTG-3 | Reply or send an apology | D | D | D | C | D | D | D | C | Their own, for a meeting they can see, until it is over | O | same | app |
| MTG-4 | Check in or join online | D | D | D | C | D | D | D | C | As MTG-3, from 30 minutes before until 30 minutes after. In person needs the code at the door | T | same | app |
| MTG-5 | See the check-in code and online link | D | D | D | D | D | D | D | Meetings | Others get the link only by joining | R | same | yes |
| MTG-6 | See or correct attendance | D | D | D | D | D | D | D | Meetings | Everyone sees their own line. Corrections are logged | L P | same | yes |

### Notifications, feedback and usage
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| NOT-1 | Be told about new dates and groups | D | D | C | A | D | D | D | D | Who can give availability | O | app | app |
| NOT-2 | Cause an alert email to the association | D | D | U13 | C | U13 | U13 | U13 | C | By pulling out; at most 50 a day. Sending is not built yet | R | open: anyone with a membership may queue one | part |
| NOT-3 | Email members from their own mail program | D | D | D | D | D | D | D | any | To addresses they may see | P | same | no |
| FBK-1 | Send a bug report or suggestion | D | C | C | C | C | C | C | C | At most 10 a day, in their own name | R | same | yes |
| FBK-2 | Read or answer them | D | D | D | D | D | D | D | D | Platform owner only | R | same | yes |
| USE-1 | Add to the usage counts | D | C | C | C | C | C | C | C | At most 2,000 a day, without a name. Read by the platform owner only | P | same | yes |

### Imports, exports and statistics
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| EXP-1 | Import members / availability / fixtures | D | D | D | D | D | D | D | Members / Availabilities / Allocate | Shown before anything is written; doubtful rows start unticked | O R | same | app |
| EXP-2 | Download lists: members, attendance, reports, allocations | D | D | D | D | D | D | D | C | Only what that admin can already see. Whether it is recorded: U12 | S | open: not recorded | app |
| STA-1 | See their own statistics, across associations | D | C | C | C | C | C | C | C | Their own | O P | same | no |
| STA-2 | See a member's statistics | D | D | D | D | D | D | D | Members, Allocate or Availabilities | For this association only | P | same | no |

### PlayHQ, plan and platform
| Id | May they… | V | N | W | M | S | R | X | Admin | Condition | Source | Now | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PHQ-1 | Connect PlayHQ with the association's own key | D | D | D | D | D | D | D | F only | Feature on. Nobody can read the key back | O | same | app |
| PHQ-2 | Remove the connection | D | D | D | D | D | D | D | F only | Always possible, even when suspended or switched off | S | same | app |
| PHQ-3 | Fetch fixtures | D | D | D | D | D | D | D | Allocate | Feature on. Saving them is FIX-2 | R | the server answers any admin; saving needs Allocate | app |
| SUB-1 | Change anything in a suspended association | D | D | D | D | D | D | D | D | Reading goes on as before. Own profile, feedback and PHQ-2 still work | O R | same, but NOT-2 | part |
| SUB-2 | Use the app when a subscription is unpaid | – | – | – | – | – | – | – | U17 | No payments exist yet | none | none | no |
| PLT-1 | Set up associations, plans, features and first admins | D | D | D | D | D | D | D | D | Platform owner, in the SQL editor | O R | same | yes |
| PLT-2 | Look at an association's data as Oxley Tech | D | D | D | D | D | D | D | D | Platform owner, only for support, security or the law. Whether it is recorded: U16 | P | possible, not recorded | no |
| AUD-1 | Read the change history | D | D | D | D | D | D | D | D | Platform owner, in the dashboard | R | same | yes |
| AUD-2 | Change or delete the change history | D | D | D | D | D | D | D | D | Only the nightly trim | O S | same | yes |

## 5. Several associations, and changes of status

| When | What must happen | Source | Now | Tests |
|---|---|---|---|---|
| TEN-1 Someone belongs to several associations | One login, one profile. Each association sees only its own data, plus MEM-13. The person sees all of their own together | O P | same | yes |
| TEN-2 They are an admin in one and a member in another | Each right counts only where it was given | S | same | yes |
| TEN-3 They switch association | Rights are worked out again for the new one. Nothing kept for the old one is shown | S | same | app |
| TEN-4 Membership is suspended | At once: no availability, fixtures or lists; own past games only. An admin's rights: U2. Games to come: U3 | O | same, open where marked | yes |
| TEN-5 Membership is rejected or declined | As someone without a membership. They cannot remove the decision | O T | same | yes |
| TEN-6 A new membership year starts (1 July unless set) | Members become *Renewal pending* and keep every right of a member | O R | same | part |
| TEN-7 A whole year without renewing | They become former: *Not a member*, own past games only, may ask to join again | O R | same | part |
| TEN-8 A suspended member at the new year | Does not carry over; stays on last year's list | O R | app | app |
| TEN-9 Admin permissions change | At once, on the next request | S | same | part |
| TEN-10 The association is suspended | Read-only for everyone, hidden from the public page and the join list | O R | same | yes |

## 6. Where the documents disagree

Not business decisions: the newer one is right, and the older text needs correcting.

1. README, "Past allocations: a finished round never locks". The owner decided on 23 December 2026 that rounds lock after a week (ALC-6).
2. README, "Waiting for approval … can already give availability". That is true only where membership is not required (AVL-1).
3. README, "it always opens … Publish or Re-publish it again", same as 1.

## 7. Decisions for the product owner

Until decided, new work treats each as refused. **Today** is what the app does now. The recommendation is only that.

| # | Question | Today | Recommended | Why it matters |
|---|---|---|---|---|
| 1 | May an admin approve themselves, or lift their own suspension? | Yes, with Members or as Full Admin | A Full Admin may approve themselves (small associations have one). Nobody lifts their own suspension; another Full Admin or Oxley Tech does | A suspension means little if the person can undo it |
| 2 | Does an admin whose own membership is suspended or rejected keep their admin rights? | Yes | Pause them while suspended, unless they are the only Full Admin | Someone suspended for conduct can still see members' details and publish |
| 3 | Does a suspended or former member still see games to come that they were given? | Yes, only their own | Keep it, so they can pull out, and warn the admin to replace them | Hiding them could leave a game without an umpire |
| 4 | Who may change someone else's availability? | Availabilities, Allocate and Members | Availabilities and Allocate, not Members | Fewer people able to change what an umpire said |
| 5 | Who may read join answers? | Members, Allocate and Availabilities | Members only (and Full Admins) | Answers can be personal, and allocating does not need them |
| 6 | May a sent match report be removed? | Yes, by Match reports | Full Admin only, with a reason; the change history keeps a copy for 400 days | You decided reports are kept for good, and one can hold an incident |
| 7 | May a member leave an association themselves? | No; they must ask an admin | Yes, if they have no games to come. Past games stay | People expect it, and it saves admins work |
| 8 | May people who are waiting, suspended, turned down or former read the association's settings? | Yes | Only the public card, plus what their own past games need | Settings include the address alerts go to |
| 9 | After the day has passed, may people still change availability, pull out, or (a week later) change a game's ground and time? | Yes | No. After the day answers are fixed; once locked, the whole round is locked | Statistics and fulfilment rates depend on them |
| 10 | May a Members admin change how people join, the form and the types? | The database says yes, the app shows it to Full Admins only | Yes, and show them that page | The person who looks after members usually looks after the form |
| 11 | Should every admin see draft rounds, all members' names and emails, and the list of admins? | Yes | Names and emails: yes. Drafts: Allocate, Publish and Availabilities. Admin list: Full Admins | A Meetings admin does not need draft allocations |
| 12 | Should downloads of member lists be recorded? | No | Yes: who, which list, when | It is the easiest way for personal details to leave the app |
| 13 | Who may set off an alert email to the association? | Anyone with a membership | Only someone who may pull out | Settle it before sending is built |
| 14 | Where membership is not required, who may give availability and choose games? | People waiting and former members | People waiting, yes. Former members must ask to join first | Former members cannot see the dates, so today it half works |
| 15 | What happens to the data when an association closes, or a person asks to be deleted? | Nothing is written down beyond the Privacy Policy's times | Association: a copy, then deleted. Person: details removed, past games keep a name-less entry | "Kept for good" and "deleted on request" pull against each other |
| 16 | Should Oxley Tech's access to an association's data be recorded? | No | Yes, a short note each time | Associations will ask, and the Privacy Policy limits it to support, security and the law |
| 17 | What happens when a subscription is not paid? | Not built | Read-only after a period of grace, never deleted | Decide before payments are built |
| 18 | Is a rejection final until an admin changes it? | Yes | Keep it, and tell the person whom to ask | Otherwise someone can ask again and again |

## 8. Rules that need more work

The rule is clear; the enforcement or the tests are not complete. Nothing is fixed in this step.

| Rule | What is missing |
|---|---|
| ALC-3 | The app never offers a suspended or turned-down person. The database would accept one |
| PLU-2 | Feature, group and place are checked by the app when the board opens, not by the database |
| ALC-4, ALC-6 | More tests around publishing and locked rounds |
| MTG-1 to MTG-4 | Hardly any database tests: who may call, see, reply, check in, and when. Covered on staging only |
| ADM-2 | No test that an admin cannot change their own permissions, or remove the last Full Admin |
| MEM-6, MEM-7 | Tests follow once decision 1 is made |
| SUB-1 | Checked for settings, admins, members and one write. Not for every table |
| TEN-6, TEN-7, TEN-9 | No test of a year rolling over, or of rights ending when a permission is taken away |
| STA-1, STA-2 | No tests of who sees whose statistics |
| Combined permissions | Tested one at a time. No test of two ticked together, or of Publish without Allocate |

## 9. What this rests on

- The owner's decisions are taken from work sessions up to 26 December 2026. They were not all in the repository before; this file is now the record.
- "Today" was read from the final database rules, and the unclear cases were tried on a throwaway database. Production was not looked at.
- Rules marked *T* are known only from a test or a comment. They look intended, but the owner has not confirmed them one by one.
- The app's screens were read, not clicked through for every role.
- Payments, self-renewal, alert emails and a separate appointments officer role are planned, not built. They need their rows before work starts.

## 10. Which test proves which rule

The database tests make 896 distinct checks (854 before migration 0048). They run on every push (*Database security*).

| Checks | File | What they prove |
|---|---|---|
| 250 | `rls.sql` | one rule at a time; listed below |
| 271 | `access.sql` | every table has row-level security, on and forced, and is closed to visitors (section 3; V in every row); a row stays in its association (TEN-1, MEM-14); only ASC-1 is open to a visitor; PLT-1 and PHQ-1 cannot be called from the app |
| 108 | `access.txt` | nobody gains or loses a right on a table, view or function without it showing in the commit |
| 267 | `isolation.sql` | every table: V sees nothing, N sees and deletes nothing, and an admin of another association sees, changes and removes nothing (TEN-1, TEN-2) |

**Rules by coverage** (section 4): 55 covered, 14 in part, 10 by app or staging tests only, 13 not at all.

Staging tests (`e2e/tests`) and unit tests (`tests/`) add the *app* rows: meetings and check-in, player umpires, PlayHQ, imports, sign-out.

<details><summary>The rule tests in rls.sql, by rule</summary>

| Rule | Tests |
|---|---|
| AUT-1 | a password session is nobody; and reads nothing of the person's; however the method is written; an emailed code is the person; the test accounts still sign in with a password |
| AUT-2 | a made-up version is refused; nor a date no version was published on; the record cannot be written directly; someone not signed in cannot record a tick; the tick is written once for the person and version |
| ASC-1 | a signed-out visitor reads the public page; the About text on the public page is at most 1,000 characters; an unknown address gives nothing; the associations table stays closed to them |
| ASC-2 | but gets its card, without addresses or answers |
| ASC-3 | a member reads their association; an outsider reads no association row |
| ASC-4 | umpire cannot change settings; a Full Admin can change the contact; a Full Admin can write the About text; ...or an unlisted setting; an unknown time zone is refused; a real one is saved; huge settings are refused; a huge name is refused; a stored unknown zone reads as Sydney |
| ASC-5 | officer cannot change plan; officer cannot set the PlayHQ org id (platform owner only, 0006); a reserved name is refused as an address; a staging name is refused as an address; an admin cannot change their association's address |
| ASC-8 | a Match reports admin cannot change the groups; ...or how grades are grouped; a Members admin cannot change the groups; an Allocate admin changes the groups; ...and so does an Availabilities admin |
| ASC-9 | a bad joining setting breaks no read; ...but still how people join; joining settings of the wrong shape are refused; good ones are saved |
| ASC-10 | ...but still the report questions |
| MEM-1 | umpire cannot join as active; someone turned down cannot delete the rejection and ask again; nobody joins as a former member; a plain request goes in; no request while joining is closed |
| MEM-2 | a waiting request can be taken back |
| MEM-3 | officer can create a person record, and sees them on their list; admin adds a new person, then sees them as a member; a member who is not an admin cannot add people; an added person is invited; Availabilities cannot make a member; ...and adds no person directly |
| MEM-4 | a bulk member is invited and on the list |
| MEM-5 | an admin cannot answer for them; nor call the answer for someone else; their own row cannot just drop the invitation; nor approve themselves; accepting makes them a member who shares; an answered invitation cannot be answered again; declining ends the membership; and gives no access; adding them again invites them again; making a sheet non-member a member invites them |
| MEM-6 | umpire cannot approve themselves; officer can deactivate a member; a limited admin cannot change their own membership |
| MEM-7 | a suspended admin cannot delete that decision |
| MEM-8 | umpire cannot change membership type; nobody gives themselves a membership type; nobody gives themselves a membership year |
| MEM-9 | admin deleted an approved member; a member on a game cannot be deleted (their appointments stay); an admin of another association cannot delete |
| MEM-11 | umpire sees only own membership lines; officer reads no other association's membership row |
| MEM-12 | ...no past member lists |
| MEM-13 | officer sees which other associations a member belongs to; ...and so do their other memberships; nobody else learns where someone belongs |
| MEM-14 | a member cannot move their membership; an admin cannot move one either; a member id cannot be a reserved word |
| PRO-1 | umpire may set own wish; umpire edits own details; a new name reaches appointments in every association; ...and what was published; a profile has a size |
| PRO-2 | officer sees members profiles; an added person's private details stay hidden; ...in the people table too; a made-up membership gives nothing; a made-up sharing flag is not believed; once they share, their association sees them; Availabilities sees a mobile, not a date of birth or address; Allocate sees a mobile, not a date of birth or address; nothing of their own shows while invited; what was uploaded shows while invited; the association then sees their latest details |
| PRO-3 | Members sees everything |
| PRO-4 | umpire cannot see another umpire profile; Match reports sees a name and email only |
| PRO-5 | officer edit of person changed nothing; adding never changes an existing person; blank mobile filled in, name kept; an admin elsewhere cannot fill in a non-member; a new person an admin adds shows by name, and what the admin typed is not put on the person (0035); Availabilities fills nothing on a profile |
| PRO-6 | an admin cannot switch sharing on for them; ...nor by saving the member again |
| PRO-7 | they can read what was uploaded about them |
| PRO-8 | another association's answers are not readable; ...and their join answers are put away in member_answers (0044); join answers have a size; answers leave the membership row; Match Reports reads no join answers; Members reads them |
| ADM-2 | umpire cannot add an officer; officer still present; ...and no new admin |
| AVL-1 | umpire cannot write availability for someone else; own availability saved; a request waiting for approval cannot give availability; with membership not required, a request can give availability; someone turned down cannot change their availability; a member saves availability for the season; not for a made-up season; nor a huge row |
| AVL-3 | a Match reports admin reads no availability |
| AVL-5 | Availabilities saves dates and answers |
| AVL-6 | no season calendar |
| FIX-1 | umpire sees both games (fixtures); two-day game has two day rows; u2 sees nothing in an association they have not joined; other association officer sees no pdca games; anon cannot read; waiting for approval: no games; a member sees every game; the fixture list has every round, without who is on it; ...and no fixture list |
| FIX-2 | save_games saves a two-day game with an appointment; umpire cannot save games; Availabilities cannot change allocations; ...or add a round; a round cannot be moved to another association; ...or renamed |
| FIX-3 | deleting a game still takes its appointments with it; ...or delete games or rounds; Members cannot delete a game; Allocate cannot delete a published round; no Publish: a published round keeps its games |
| FIX-4 | the notes are not kept on the game; an admin reads them beside it; a note can be cleared, and what is not sent stays; a member still reads the game; but none of its notes; nor writes one; the notes go with the game |
| ALC-1 | umpire cannot see draft appointment; officer sees draft appointment; draft round appointments are draft; waiting for approval: no rounds, days or appointments; a member sees published rounds only; a member sees published appointments only; a member does not read the working board of a published round |
| ALC-2 | umpire cannot add an appointment; Allocate changes an allocation |
| ALC-4 | publishing a round publishes its appointments |
| ALC-5 | umpire sees published appointment; someone suspended keeps the game they were given; ...with its round and appointment, and no others; a round with no published copy still shows; a suspended member reads no whole round; only their own name in their past round; and no working board rows of others |
| ALC-6 | a round can be changed up to a week after its last day; a locked round cannot get new umpires; a locked round's umpires cannot be changed; a locked round's umpires cannot be taken off; an opened round can be changed; closed again, it is locked; nobody moves an umpire out of a locked round; a new date does not open a locked round; ...nor does removing the date; a game stays in its locked round; and Allocate alone does not delete it; nor a Full Admin while it is locked; rewriting a future date locks nothing; a reopened round's games are deleted; ...and the round; no record is left behind; an open round still changes |
| ALC-7 | an opening cannot run longer than a day; an umpire cannot open a round; an umpire cannot see openings; another association's admin cannot see them |
| WDR-1 | cannot withdraw as someone else; someone only waiting cannot file a pull-out; a pull-out must have games as a list; ...of games; a genuine pull-out is kept |
| WDR-3 | umpire cannot read withdrawals |
| WDR-4 | ...or pull-outs |
| REP-1 | an umpire sends a report for their game; an umpire changes their own report; a report with answers of the wrong shape is refused; or with questions that are not a list of questions; an umpire cannot report as someone else; an umpire cannot report on a game they were not on; nor on a round not yet published; a report cannot be sent after its due date; a reopened report can be sent; once the 24 hours are up it is locked again; with no due date a report is never locked; ...or its match reports |
| REP-2 | an umpire cannot read another umpire's report; the admin reads every report; an admin of another association reads none |
| REP-3 | an umpire cannot change another umpire's report; an admin cannot write a report for an umpire; Match reports cannot change an answer |
| REP-4 | a reopening cannot run longer than a day; an umpire sees their own reopening; an umpire cannot reopen their own report; another umpire cannot see it |
| MTG-5 | the link is put away and nobody is named; ...nor the meeting link |
| MTG-6 | a member's own reply is not logged; an admin's correction and removal are logged |
| NOT-2 | a mail message has a size; and fifty a day is the most |
| FBK-1 | one bulk insert cannot pass the feedback limit; nor an eleventh report |
| FBK-2 | the feedback email shows the address beside a typed name |
| USE-1 | at most 2,000 usage counts a day; a usage count cannot be given an old date; nor one request go past the limit |
| EXP-1 | old answers are removed, fingerprints kept |
| SUB-1 | suspended association is read-only; suspended: settings stay |
| PLT-1 | the new helpers cannot be called from the app |
| AUD-1 | umpire cannot read audit log; an admin cannot read the audit log; other officer cannot see audit rows of pdca |
| AUD-2 | audit log records changes |
| TEN-1 | officer cannot write another association; outsiders cannot ask who is on a game; ...or whether a round is published |
| Limits | a person's changes in a day are counted; an admin is not counted |

</details>
