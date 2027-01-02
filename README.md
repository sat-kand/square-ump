# Square Ump

A small web app for cricket associations to collect umpire availability and allocate umpires. Any association can have its own separate account; it was first set up with the Parramatta District Cricket Association (PDCA).

- **Umpires** sign in, tell us which days they can umpire, and later see their own appointments.
- **The appointments officer** gets each competition's next round from PlayHQ automatically, picks the grades that need umpires, sees who is available for each game, allocates umpires (one or two per game, per day for two-day games), gets warnings for clashes, and publishes a report that matches the one emailed today.

It is a static site (no build step). The data lives in **Supabase** (Postgres with row-level security, email sign-in, and one Edge Function that reads PlayHQ). Staging and production each have their own Supabase project; dev (dev.squareump.com.au) shares staging's.

> **Try it first, no setup.** With the default config the app runs in *demo mode*: data stays in your own browser, "sign in" just asks for an email address, and *Load sample data* adds made-up fixtures and ten sample umpires with made-up availability. Open `index.html` through any web server (e.g. `python3 -m http.server`) and use `admin@demo.test`.

## Design system

`css/ds.css` holds the design tokens (colours, type, spacing, radius, shadows, motion), the app shell (brand-blue sidebar on desktop, white top bar, association switcher, menu drawer) and shared components (photo banner `pageBanner()` in `js/ui.js`, buttons, status chips, section heads, empty states). Pages move onto it one at a time; a redesigned page uses the `su-` classes. Banner photos are in `img/banners/<page>-<800|1400|2000>.webp` (4:1). Font: Inter, self-hosted in `fonts/`.

## How a round works

1. **Open Allocate.** There is nothing to set up: the app reads the PlayHQ fixture list by itself (when it is missing or older than 12 hours) and shows **one tile per competition – Senior, T20 and Junior – for that competition's next round.** Each tile shows the dates, the match types PlayHQ gives its games (`Two Day`, `One Day`, `T20`), how many grades are picked and `filled/needed` umpire slots. If a competition has a two-day round, the one-day games that start on that round's second Saturday get **their own extra tile** (own date, own grades in the popup) so both weeks can be done together. Tiles are grouped into **sets** (the appointment work for one stretch of play) with a line between sets, and **Load more**, centred below, adds the next set.
2. **Click the tile**, then **Select grades** → a popup lists that competition's grades playing the round with a tick box and a game count. The committee usually asks for only some grades, so tick those (use *1 umpire / 2 umpires* per grade when needed). The tile's slot total follows the ticks: 5 grades × 3 one-day games = 0/15. A two-day game counts one slot per day. Your choice is remembered for the next round.
3. **Click the tile** → the **Assign** board for that competition only, listing only the ticked grades (the *Select grades* button is there too). For a two-day game the drop-down lists *Available both days* first, and picking someone for Day 1 also fills Day 2 when they are free. Drop-downs are sorted: available umpires first, then no reply, then unavailable/already busy. ⚠ appears for anything questionable (unavailable, double-booked that day in the same competition). **Suggest allocations** fills only empty slots using umpires who said *Available*: the most reliable first (the share of their published appointments this season they kept rather than pulled out of; pull-outs they took back do not count, and someone with no record counts as fully reliable), then those with fewer games, so the work is shared. The drop-downs themselves list names in last-name order.
4. **Availability tab** shows everyone's answers for the round and who hasn't replied yet. The **Availability** page in the top bar is the whole season at a glance: a tab per competition, a row per umpire, a column per upcoming playing date (past dates are hidden unless you tick *Show past dates*), with a count of available umpires under each date. Click a cell to override an umpire's answer (✓ → ✗ → blank; a dot marks cells the officer set), click a date to list only the umpires free that day, or type a name to find someone.
5. **Publish** → umpires see their appointments. One button carries the state: **Publish**, then **Published ‹time›** (greyed out) while nothing has changed, then **Re-publish** after any later change (an allocation, the grades picked, a fixture update, or an umpire pulling out), with **Unpublish** beside it. The tile on the Allocate page shows the same status as a tag. Finished rounds move to **Past allocations** at the bottom of the Allocate page; click one to open its board, where its umpires can still be changed and the round saved and published again. **Report & email** → **Download PDF** (made by the app itself, nothing to print); until the round has been played, also copy the BCC list, or open an email draft.

**Umpire availability** is asked once for the whole season and is **separate per competition**, so an umpire can be available for Senior and not for Junior on the same date, and can be appointed to more than one competition on the same day without a warning. If every game in a competition is the same length (all two-day, or all one-day) umpires answer **by round** (Round 2 → Day 1 / Day 2); if lengths are mixed, as in Juniors, they answer from a **plain list of dates**.

## Members

The **Members** page is the association's list of people. Each person has a **Membership**, set by the officer: **Waiting for approval** (applied through the join link in Settings; they give availability before approval only where membership is not required), **Member**, **Suspended** (on the profile only; a suspended member is not appointed or asked for availability) or **Rejected**. *Not a member* is someone whose availability came in with a spreadsheet only.

The list shows each member's **Membership Type**, with search and a filter: the type for a member, else Waiting for Approval, Suspended and so on. The types (Life Member, Principal Member...) are the association's own, set in Settings → Membership Form; everyone approved starts on the default (Member, which can be renamed) and an admin changes it on their profile. People waiting for approval are always at the top, then everyone by last name. Anyone who has given availability can be picked on the Assign board; people who are not members (yet) are listed under *Available Non-Member*, and suspended or rejected people are never offered. Click **Approve** to make an applicant a Member; tick rows to approve or reject several at once. Approving, rejecting and suspending are also on the member's profile, with member since. Members keep their own details (name, date of birth, address, mobile, accreditation); officers set membership.

### Moving an association to Square Ump

*Bring in your existing lists* on the Members page, in this order:

1. **Membership file** — the association's own list, pasted from Excel or Google Sheets or chosen as a CSV file, with a heading row. Columns are found by name, in any order: First name, Last name (or Name), Email, Mobile, Date of birth, Address, Accreditation. Everyone in the file becomes a member. *Check it* shows who is new and who is already on the list before anything is saved. Members already on the list keep their own details; the file only fills in blanks (a suspension stays). The old one-line format (`First name, Last name, email, mobile, accreditation no.`) still works.
2. **Availability files** — one per group (each competition's own form): pick the group, then paste or choose its file (see below).

After that, new members apply through the join link and give their availability in the app.

## Player umpires

Player umpiring is a feature the platform owner switches on for each association that asks for it (`platform_set_flag`, below). Once it is on, the appointments officer sets it up in **Settings → Availability Sheet**, which also holds what it is called (empty = “Player umpire”) and the line members are shown about it (empty = nothing shown). When it is off, members only give their availability; games already chosen stay on the boards. When it is on, a member can umpire in two ways, and can do both:

- **Availability** (everyone, unless they only choose games as a player umpire) — tick the association's groups they umpire (any mix), answer each date for those, and the appointments officer gives them games. The groups and the player-umpire option sit together in a card headed with the association's name; the date form comes next, then the games chosen as a player umpire. Player umpiring is never ticked for them. The tick boxes only show or hide parts of the page. Every ticked competition is sent with Save, whether it is a first submit or an edit, so every one of its dates must be answered Available or Not available — a blank date stops the save and is highlighted. Unticked competitions are not checked. Senior, Junior, T20 and Player umpire each show their own status at all times, ticked or not (*Not submitted*, *Unsaved changes*, *✓ Submitted*); Save is greyed out until a ticked part changes and sends only the ticked parts — an unticked competition, Full umpire or Player umpire keeps what was last saved. A game is given back by removing it and saving. Competitions they don't tick are hidden from the form and are left exactly as last saved, and the officer's Availability page doesn't count them as missing.
- **Choose my own games (player umpire)** — Senior games only, as PDCA allows player umpires in the Senior competition alone: pick a round, narrow it to a grade if they like, then choose any game in it (Day 1, Day 2 or both days of a two-day game). Choosing a game does not touch their date answers, so the officer's Availability sheet only ever shows regular availability. One game per competition per day.

Once a member has submitted, the form folds into a short **My availability** summary (each competition with how many dates are available and not available, and any games chosen), leaving room for their appointments; **Edit availability** opens the form again and **Cancel** puts back what was saved. **Umpires only ever get games the officer has published.** Publishing stores a copy of the allocation on the round, and members see that copy; anything the officer changes afterwards (including player umpires added to the board) reaches them only when the officer presses **Re-publish**. A pull-out stands: an umpire who says Available again, or chooses the game again as a player umpire, is never put back automatically — the officer decides and publishes. The game's *no longer available* note and the Allocate banner go once the officer puts someone new in that game. A game a player umpire chose stays on when its grade is ticked and unticked again. **Suggest allocations** puts a player umpire back in their own game first when its place is empty, then fills any other empty places with full umpires; it never puts them in any other game. *You said you can't do this* shows on an appointment until the officer publishes that round again; if they are still on the game after that, the appointment stands. Both are saved with the one **Save** button. When the appointments officer next opens **Allocate** or an **Assign** board, each new choice is put on the board: the game is turned on (so its grade shows as selected for that round) and the member's name is filled in with a **Player umpire** tag. The report and PDF show them as `NAME (PLAYER UMPIRE)`. If the game already has an umpire, a second place is opened; if both places are taken, the game is flagged instead. If a member gives a game back, their name comes off again — unless the officer has already put someone else there, in which case the officer's choice stands. A player umpire's choice comes before their date answers, within that competition only: on a day they chose a Senior game, they are listed first (*Player umpire (chose this game)*) in that game and are kept out of every other Senior game that day (*player umpire elsewhere*). In Junior and T20 they are a full umpire as usual, going by the availability they gave, and Auto-fill never uses them. The officer can still swap them for a full umpire; the **Player umpire** tag follows the person, so putting them back brings the tag back. If the chosen game's grade is not selected, only that one game is turned on; the grade stays unticked in **Select grades** (marked *1 player umpire game*) until the officer ticks it, which turns on the rest of the grade. A game an umpire says they can't do is no longer listed under their **My appointments**. If a player umpire presses *I can't do this* on a published game they chose, the game is given back, they are marked Not available that day, the officer is told and the place is freed; a game that was on the board only for them goes off it and is no longer marked as a player umpire game in **Select grades**. The round's **Availability** tab shows each choice as a *Player umpire* cell (the season Availability sheet still does not). Members choose from a list of each upcoming round's games (the round's fixture list), which never shows who has been allocated.

## Bringing a season's availability in from a spreadsheet

**Availability → Import from a spreadsheet** takes the sheet an association already keeps (the Google Form responses), so umpires do not answer everything again. Copy the rows out of the sheet, including the heading row, and paste them in, or choose a CSV file.

- **Columns** are matched to the season calendar by round name (`Round 1 - 20th & 27th Sep`) or by the dates written in the heading. A column whose dates are not in this season is reported and skipped.
- **Cells** read `Day 1, Day 2`, `Day 2`, `Not Available`, `Yes`, `No` or blank. Anything else is counted as "not understood" and left alone.
- **Rows** are matched to members by email (if the sheet has an email column) or by name. Tick the box to add the people it does not know as **non-members**, which needs an email for them.
- **Check it** shows what would happen before anything is written. Importing replaces that competition's answers for the dates in the sheet and leaves every other date and competition alone.

### Members and non-members

Only an active member can be appointed, so the availability grid marks anyone else **Non-member** and the count under each date is members only. On the Assign board a non-member who is available appears in their own **Available Non-Member** group at the bottom of the dropdown, and choosing one raises the warning "Not an active member", the same as any other warning.

## Membership and alerts (Settings)

- **Email when an umpire pulls out** (Settings, Association; Full Admins; only where the owner has switched it on): the one address it goes to. Empty: no emails.

### Turning down an appointment

A published appointment on the umpire's page carries an **I can't do this** button. Doing nothing means they are standing: there is no "accept". Pressing it marks them **Not available** for that day in the same competition, which runs the withdrawal below, and the appointment is then marked "You said you can't do this".

### When an umpire pulls out after a round is published

If an umpire turns down an appointment, or changes an answer to *Not available* for a date they have already been given a game on, the app takes them off those games (the slots go back to empty and the game is flagged on the board), tells the umpire what happened, and shows the officer a banner on the Allocate page until they dismiss it. The umpire is told where the association will see it, and, when the game is within two days, to contact their Appointments Officer as well.

An email to the association can go with it. It is built and switched off: [docs/PULL-OUT-EMAIL.md](docs/PULL-OUT-EMAIL.md).

## Associations (accounts)

The app holds many associations, each completely separate: its own officers, umpires, PlayHQ organisation, fixtures, availability and allocations.

- **Starting one (platform owner):** in the Supabase **SQL Editor** of the project, run
  ```sql
  select platform_setup_association('pdca', 'Parramatta District Cricket Association', '<PlayHQ organisation ID>', 'officer@example.com');
  ```
  This creates the association (or updates its name and PlayHQ ID if it exists) and makes that email its appointments officer. More officers: `select platform_add_officer('pdca', 'someone@example.com');` and to remove one, `select platform_remove_officer('pdca', 'someone@example.com');`. One email can be an officer of several associations. Nobody can create an association or change its PlayHQ ID from inside the app; the PlayHQ ID is never stored in the repo.
- **Features (platform owner):** switch a feature on or off for one association with `select platform_set_flag('pdca', 'player_umpire', true);` (or `false`). The app reads the flags each time the association is opened.
- **Who sees what:** someone who signs in with an officer's email sees the officer pages (Allocate, Availability, My Organisation); everyone else sees the umpire pages.
- **My Organisation → Settings** (officers only): rename the association, add or remove officers, set up groups, membership and (if switched on) player umpires, and copy the **link for umpires** (in Settings → Membership form) (Settings → Membership form). Umpires open that link, sign in, add their name and wait for approval.
- **Switching:** anyone in more than one association (an officer of several, say) switches from the menu at any time: **My Organisation → Switch association** for officers, the account menu for umpires. **Your associations** lists them all too.
- **Read-only:** an association can be set to `plan = 'suspended'` by hand, which makes it read-only. The tool is free and says nothing about plans or payment.

## One-time setup for the product owner

Do this once for staging and once for production, each with its own Supabase project (dev uses staging's).

1. **Create the project** in Supabase (Sydney region). (How migrations are recorded and checked since: `docs/DATABASE-MIGRATIONS.md`.) In the SQL Editor run `supabase/migrations/0001_schema.sql` to `0006_platform_setup.sql` in order.
2. **Put the project's URL and publishable key** (both public by design) in [`js/config.js`](js/config.js). Leave them blank for demo mode.
3. **Authentication → URL Configuration:** set the Site URL and add the app's address (for local work `http://localhost:8000/**`) to Redirect URLs.
4. **Email:** Supabase's built-in sender allows only 2 emails an hour per project. Set up custom SMTP (for example Resend) under Authentication → Emails → SMTP Settings, then raise the hourly email limit under Authentication → Rate Limits. Google sign-in is optional (Authentication → Sign In / Providers).
5. **Fixtures:** deploy `supabase/functions/playhq` (see its README), after migration 0060. Each association adds its own PlayHQ key in Settings › Fixtures; there is no shared one. The key is never put in the repo or in chat.
6. **Make yourself the product owner:** add your email to `platform_admins`. Then create the first association as described above, open the site, sign in, and send umpires the link from Settings.

## Match reports

After each game, every umpire on a published round fills in a short **match report**. Admins turn this on and set the questions under **Settings → Match Reports**.

- **Questions:** a new form has PDCA's eight: Attended the Game, Start and End Time, Play Status, Scores, Match Result, Who Won, Any Incidents to Report? and General Comments. More wait in the **Question Bank** (pitch, outfield, spirit of cricket, captains, lost time, scorer provided). Admins add or remove bank questions, change their wording, reorder them, and write their own. Answer types: yes or no, a list, start and end time, score, a team, a number, a rating from 1 to 5, and short or long text. A question can be **asked for each day** (two-day games ask Day 1 and Day 2, one-day games once) or **for each team**. A yes/no question can ask for details when the answer is Yes. Each choice in a list can be offered for all games, two-day games only or one-day games only (Match Result: *Outright win* and *First innings win* for two-day games, *Win* for one-day games). Grade, game, venue, date, player umpire and partner come from the appointment and are never asked.
- **Umpires** see *Match Reports* at the top of My Appointments from the start time of the game's last day (a two-day game opens when Day 2 starts; with no start time, from midnight): *Fill in report*, due a set number of days after the game (2 by default), or with no due date at all. Answers are kept on the device until sent. A report can be sent and edited until its **due date** (set by the admin: the game's last day plus 0 to 7 days, or no due date), then it **locks**: umpires can read what they sent but not change it. From the Reports page an admin opens one report again for **24 hours** (*Allow edit for 24 hours*, or *Close editing now*), even one that was never sent. A sent report's card leaves the top of My Appointments 4 days after the game; every game is under **Past Appointments** on My Profile with its report status (Report Due, Submitted, Open for Edit, Report Closed) and a button to fill it in, change it or read it. A sent report can be cleared with *Clear all*; two-day games ask each team's 2nd innings too. **Questions follow the answers:** an umpire who wasn't there skips everything else for that day (for a one-day game, the whole form); a day abandoned with no play skips that day's questions, and if every day had no play (a day they missed may still have had play, so it does not count) only Match Result, Incidents and General Comments are asked (any question can be ticked *Still ask when play was abandoned*). Admins can also make any question depend on an earlier answer (*asked when* / *not asked when* it is one of chosen answers): Who Won is not asked after a Draw, Tie, No result or Abandoned. A question that isn't asked is never required, and its answers are not saved. Admins can **preview** the form as an umpire sees it, for a one-day or a two-day game.
- **Admins** open **Reports** (still there, with the reports already sent, when match reports are turned off): a week at a time (Monday to Sunday; a two-day game counts in the week it finishes), every competition together with a competition filter, and *Submitted / Not Submitted / Needs Attention* (an incident reported). The list shows each umpire (tap for their answers); the **Detailed View** switch turns it into one table with one row per umpire: the appointment, then a column per question. One **Filter** button holds the competition and status filters, each with its count; pick several at once (statuses do not overlap, so they add together; nothing picked shows everyone). *Email … not submitted* (BCC) and the Detailed View switch sit above the list.
- Start-up asks one question, not eight: `0014_start_context.sql` adds `start_context()`, which returns the signed-in person's memberships, officer roles, associations and features in one request (it runs as that person, so the same row-level rules apply). Without it the app starts the slower way, so run it on each project (staging, then live).
- Reports are kept in the `match_reports` table (migration `0011_match_reports.sql`): an umpire can write only their own report, only for a published game they were on, and (migration `0012_report_lock.sql`) only until the due date unless an admin reopened it (`report_reopens`; the association's time zone, set under Settings → Association (`config.timezone`; Sydney for one that has not set it), decides when a day ends); admins read every report in their association. The questions are kept on the association (`config.reportForm`).

## Membership years

Each association's members list runs for a year, from 1 July unless **Settings → Membership Form → Membership Year** says another month (`config.membership.yearStart`).

- **A new year starts by itself.** Nothing is moved: a member whose `memberships.renewed_year` is an earlier year shows as **Renewal Pending**, and can still give availability and be appointed (the Assign board offers them under Available Non-Member). Someone **suspended does not carry over**: they stay on the list of the last year they were a member, and are opened from there to lift the suspension. Joining or being approved counts as renewed for the year in progress.
- **Renewing:** an admin presses **Mark as renewed** on the member's profile, and can change their type there. Members cannot renew themselves yet (it comes with payments); the database refuses it.
- **A whole year without renewing** takes a member off the list when the next year starts (the same nightly job). They become Not a Member with their games and past years kept; they see Join again, and an admin approves them as usual.
- **New** beside a member (and the New Umpire filter) means they joined for the first time this year: approved after asking to join, or added by hand (`memberships.joined_year`). A bulk upload does not count, as it usually brings in members an association already has.
- **A type can renew by itself** (Life Member): tick it on the type. The app shows them as renewed at once, and a small nightly job puts them on the new year's list.
- **Meetings, minutes and past associations** (migration `0069_meeting_minutes.sql`): admins with Meetings write minutes in a meeting's Minutes tab, save them for review and publish. My profile lists each association a person is or was in; its page has the meetings held while they were a member, and each one its agenda, who came and the minutes. `meeting_for_me` decides which; `membership_ends` keeps the day someone left or was suspended.
- **Past years** are kept in `membership_years` (migration `0028_membership_years.sql`): one row per member per year with the type they had, written only by the database and only for the year in progress, so a past list never changes. The year button on Members shows them, read only when picked; **Download** saves the list shown. Someone who has left stays on the lists of the years they were a member.
- Staging has made-up past years for PDCA: `supabase/staging-only/membership_years.sql`.

## Releases never mix old and new files

`_headers` marks the code files `private, no-cache`: without `private`, Cloudflare keeps them and tells browsers to for 4 hours. The service worker saves a new version only when every code file matches this build's fingerprint (`scripts/build.mjs` writes them into `sw.js`), and `js/boot.js` starts the app again with fresh files if they do not fit together. A commit with `[skip ci]` in its message is not deployed by Cloudflare Pages either.

At build time the security header in `_headers` is narrowed to the deployment's own Supabase project, and the build stops if `SUPABASE_ANON_KEY` is anything but the publishable key or the old anon key (`scripts/config-check.mjs`). The service worker saves each offline copy of a database read under the person who asked for it, so on a shared phone nobody is shown someone else's data, and signing out waits for those copies to be removed.

## Association addresses

An association can have an address of its own, such as `pdcua.squareump.com.au`. It is this same app and the same deployment, opened on that association (`js/sites.js`).

- **The public page** (`js/views-site.js`): one scrolling page. The hero (logo, name, Sign in) with the main landing page's curved foot and mint line; About, Office bearers and Contact side by side (each only when filled in; the email is plain text, not a link, so bots that collect email links pass it by); Want to umpire in the district and nearby? (the courses link, Become a member while joining is open, and a match photo); Made for umpires on the go (a picture of the app); and Square Ump in the blue bar at the foot (the logo opens the landing page at `home.squareump.com.au`, staging `home-staging`: an address the installed app does not claim, so it stays in the browser). It names no other association and shows no rounds. Its details come from `association_site()` (migrations `0029_association_address.sql` and `0032_association_about.sql`, which added About), the only thing in the database a signed-out visitor can read. A Full Admin writes the About text in Settings › Public page; the page shows at most 1,000 characters.
- **`/join`** there is the short invitation link. The older `www.squareump.com.au/join/<id>` keeps working.
- **Umpires** are sent on to the main address after signing in, where every association they are in shows together, this one first. **Admins** stay, on `/allocate`; their own appointments and availability open on the main address.
- **One login for every address** (`js/shared-login.js`): the sign-in is also kept in a cookie for `.squareump.com.au`, separate for production, staging and dev. So nothing but Square Ump may ever run on an address under squareump.com.au.
- **The app** is always installed from the main address: the card on My Appointments, or Install App in the account menu. On an association's address that menu item leads to My Appointments on the main one.

**The landing page without www** (once): `squareump.com.au` must show the app's own deployment, not forward to `www` (Cloudflare → Workers & Pages → the production project → Custom domains has both, and no redirect rule sends one to the other). There it is always the landing page (`js/pre.js`), and every other page goes on to `www`. The installed Android app claims only `www`, so the logo at the bottom of an association's page opens it in the browser. Staging has no such address: its logo opens the main one.

**Giving an association an address** (platform owner):

1. Cloudflare → Workers & Pages → the production project → **Custom domains** → add `<name>.squareump.com.au`. (The free plan allows 100 for each project.) On staging: the staging project, `<name>-staging.squareump.com.au`. Dev has none.
2. SQL Editor: `update associations set site = '<name>' where id = '<association id>';`
3. Once for each Supabase project, not for each association: Authentication → URL Configuration → Redirect URLs → add `https://*.squareump.com.au/**` (staging: `https://*-staging.squareump.com.au/**`), which Google sign-in needs.

The admin then adds the contact under **Settings → Association → Public Page**.

## Signing in and joining

- **One page** (`js/auth-page.js`, styles under "Signing in and becoming a member" in `css/ds.css`): the umpires' photo beside the form on a computer, and behind it on a phone and in the installed app. `viewLogin` (`js/views-umpire.js`) and the join form (`viewJoin`, `js/views-join.js`) both use it, on every address.
- **The photo** is `img/signin-umpires.webp`, one file for every size and for the installed app's launch screen. `js/pre.js` asks for it early only where it shows. To change it, save the new one under a new name (saved copies never expire).
- **Tests:** `e2e/visual/sign-in.spec.ts` goes through the code steps with a stand-in sign-in service, and checks that both umpires and the button show on nine screen sizes.

## Association logos

A Full Admin adds one in **Settings → Association**. The app trims the blank edges and makes it at most 192 px on the admin's own device (about 5 to 20 KB), and saves it in the `association-logos` file storage bucket (migration `0024_association_logos.sql`) under a new name each time, kept on the association as `config.logo`. The name comes with the association at start-up, so showing logos asks the database nothing extra, and each phone downloads a picture once. Without one, the association's initials show (`js/org-logo.js`).

## Bug reports and suggestions

- **The landing page** (`#landing` in `index.html`, styles under "The public landing page" in `css/style.css`): plain HTML for search engines, shown only at / to someone signed out in a browser (`js/pre.js`); the installed app and anyone signed in go straight to the app. Its photos (`img/site/`, WebP with JPEG for older browsers, in four widths) are CSS backgrounds or lazy pictures, so the app never downloads them, and a phone gets a phone-sized one. The app previews on it are drawn in HTML with made-up names.
- **Who sees a member's details** (migration `0033_tighter_access.sql`, `member_card`): Full Admins and admins with Members see everything; Allocate also sees the mobile and accreditation, never the date of birth or address; Match reports and Meetings see the name and email. Someone who already used Square Ump when an admin added them shows as a name and email until they press Share my details (on My appointments or their profile). The same migration lets only Allocate change rounds, games and allocations, and only current members read fixtures (anyone else keeps the games they were given).
- **Security fixes** (migration `0034_security_fixes.sql`): a membership cannot be moved to another association; a profile gets a person's other memberships from `membership_lines()` (never another association's join answers); a pull-out comes only from someone who reads the fixtures or was given a game; the 10-a-day feedback limit counts bulk inserts too.
- **The sign-in tick** (`termsTick` in `js/legal.js`, migration `0031_terms_acceptance.sql`): the email and Google sign-in both need the "I agree to the Terms of use and Privacy policy" box ticked; pressed without it, the box turns red and nothing is sent. The tick is kept on the device until the person is in (Google leaves the page and comes back), then written once by `accept_terms(version)` into `terms_acceptances` (person, version of the text, time). Nobody reads that table through the app; the platform owner reads it in the SQL editor. When the Terms or Privacy policy change in a way that matters, change `LEGAL_VERSION` and `LEGAL_DATE` in `js/legal.js` and add the version to `terms_versions`. Nobody is asked again because of it: people who are signed in stay signed in, and the tick at their next sign-in is recorded with the new version.

Anyone signed in can use **Report a Bug or Suggestion** (account menu; Profile or More in the installed app). It goes to the `feedback` table (migration `0025_feedback.sql`) with the page, association, device and app version, at most 10 a day per person. Only the platform owner (an email in `platform_admins`) can read them, on `/feedback`, and set a status and private notes. Whether someone is the owner, and how many new reports wait, comes with the start-up answer, so it costs no extra request.

**The daily email** (migration `0026_feedback_email.sql`) is sent by the database itself at 7 am Sydney time, only when there is something new, through Resend. It needs three Vault secrets: `resend_api_key`, `feedback_from` and `feedback_site`. To try it: `select send_feedback_email(true);`, then a minute later `select check_feedback_email();`. Reports Resend did not take go into the next day's email.

Adding someone invites them (migration 0035). Added by hand, they show as Invited and join when they accept; from a file they are members at once and are asked to confirm. The invitation shows on their My appointments, with an Invited button under Other associations on My availability. Until they accept, admins see only what the association entered. A new name shows everywhere it was copied.

An emailed code or Google is the only way in (migration 0036): the database treats a session made with a password as nobody, except the `@thirdumpire.test` test accounts. What only admins see about a game (who last saved it, who added it, its change note) is kept in `game_notes`, not on the game row members read. Run 0036 before the app that reads `game_notes`.

One person cannot fill the shared database (migration 0037): single entries have a size limit, a non-admin makes at most 200 changes a day to each thing kept in the change history, 50 queued emails a day, and availability only for a stored season. There is no cap on an association's total. Settings and reports of the wrong shape, unknown time zones, very large settings and odd logo names are refused (migration 0045). Usage counts and Terms ticks cannot be used to fill it either (migration 0046).

A limited admin changes only the settings their permission covers (migration 0038): groups need Allocate, and a setting not named in the guard is Full Admin only. Availability, pull-outs and past member lists are read by admins with Members, Allocate or Availabilities (migration 0039). A past round or overdue report stays locked even if its dates are then changed (migration 0040). Members see a published round as it was published, and people outside an association see only its name and joining settings (0041; run 0042 once the app using 0041 is live). Join answers and online meeting links are kept apart for the admins who need them, and former members see only their own past games (0043; run 0044 once the app using it is live). Admin rights pause while the person's own membership there is suspended or rejected; drafts are for Allocate, Publish and Availabilities, and the list of admins for Full Admins; answers and pull-outs are fixed once the day has passed; a member leaves from My profile when they have no games to come; a Full Admin removes a match report with a reason, and downloading the members list is written down (0054; run 0055 once the app using it is live). Who may do what is in docs/security/PERMISSION-MATRIX.md.

## Backups

Every night at about 2 am Sydney time `.github/workflows/backup.yml` copies the production database (`scripts/backup/backup.sh`): every table, rule and function, the sign-in accounts and the association logos. It restores the copy into a temporary database there and compares every row, rule and permission with the live one, locks it with [age](https://age-encryption.org), stores it in a private Cloudflare R2 bucket (`production/2026-12-22-0223.tar.age`), checks what was stored, and only then removes copies older than 30 days (the Privacy Policy promises 35). If it fails, GitHub emails the owner. The runs are public, so the scripts never print anything from inside the database.

GitHub holds only the key that locks. The key that opens is the owner's alone: **without it no backup can be opened.** Both directions check the server's certificate. The database is read as `backup_reader` (migration `0027_backup_reader.sql`), which can change nothing and cannot read the Vault. Not in a backup: the Vault's secrets (Resend, associations' PlayHQ keys), and anything saved since that night.

`.github/workflows/backup-test.yml` tries all of it on made-up data whenever the backup or a migration changes, including the two recoveries below.

**Where the keys are.** Production's backup password and storage keys (`BACKUP_PROD_DB_PASSWORD`, `BACKUP_PROD_R2_KEY_ID`, `BACKUP_PROD_R2_SECRET`) are secrets of the GitHub environment `production-backup` (Settings, Environments), which is limited to `main` and has no reviewer, as the backup runs at night. The repository's own secrets hold only `BACKUP_DB_PASSWORD_STAGING` for the backup. A change to the backup pushed to `staging` is tried on staging's data, restored and compared, and not stored: that job has no storage key and no production password, and locks with a key made for that one run.

**After changing the backup's keys or workflow:** run Actions, Backup, Run workflow (branch `main`, database `production`). The `production` job must pass with a line `Stored production/<date>-<time>.tar.age`. Then download that file from R2 and open it with your own key (`open.sh`, below, then `open.sh --close`).

**Only to the owner's key and storage.** `scripts/backup/approved-config.sha256` holds one SHA-256 of the public key, the Cloudflare account and the bucket together. It is on `main`, behind the owner's review. While it is there, the job takes those three from the environment `production-backup` only, checks them before any step is given a password, and makes no backup when one is missing, malformed or different. It never falls back to the repository's variables. **Until the file is there, everything runs as before**, with a warning in the run.

**Monitor.** After a copy is stored, read back and compared, a job of its own calls [Healthchecks.io](https://healthchecks.io) (free), sending no data. Hearing nothing for a day and 12 hours, it emails the owner, also when GitHub never started the run (one started 4½ hours late on 28 December 2026). If only the call fails, the job *Tell the monitor* is red and the backup is still good.

**Switching both on** (the owner; the backup keeps running throughout):
1. Healthchecks.io: sign up, Add Check, name `Square Ump backup`, period 1 day, grace 12 hours. Copy its address (`https://hc-ping.com/…`). To see an email once, use a second check with 1 minute each, open its address once, wait, and delete it.
2. GitHub, Settings, Environments, `production-backup`, add four secrets: `BACKUP_PROD_PUBLIC_KEY`, `BACKUP_PROD_R2_ACCOUNT` and `BACKUP_PROD_BUCKET`, with the values of the three `BACKUP_…` variables under Secrets and variables, Actions, Variables; and `BACKUP_PROD_MONITOR_URL`.
3. On your computer: `scripts/backup/config.sh calculate <your key file>`. It works the public key out of your own key, asks for the account and the bucket without showing them, and prints the fingerprint. Only that line is given to Claude, who puts it in the file for the next release.
4. After that release: Actions, Backup, Run workflow (`main`, `production`). *Is this the configuration the owner approved?*, `Stored production/…` and *Tell the monitor* must all pass. Open that backup once with your key. Then delete the three variables.

*To undo:* a release without the file, with the three variables still there (or added again), is how it was before. A changed key or bucket is a new fingerprint, in a release.

**Getting something back** (needs `age` 1.3 or newer and Docker Desktop; the live database is not touched):
1. Cloudflare, R2, the bucket: download the night you want.
2. `scripts/backup/open.sh <the file> <your key file>` opens it as a temporary database on your computer and prints its address, with a password made for that opening. The unlocked files go into `~/.square-ump-restore`, which only you can read (`OPENED=<a new folder>` chooses another, never inside a Git folder). If an opening fails or you press Ctrl-C, it cleans up; if it was cut off some other way, `open.sh --close` does.
3. Copy the missing rows across, but never of somebody on your list of deletions ([docs/LEAVING.md](docs/LEAVING.md), section 6). As in `scripts/backup/test.sh`, the table's own guards must be off while rows go back (`alter table appointments disable trigger user`, then `enable`).
4. `scripts/backup/open.sh --close` removes the database and the unlocked files. It removes only what `open.sh` made; with `OPENED`, give the same one. An opening made by the older script is pointed out and left for you to remove.

**Everything is lost:**
1. Make a new Supabase project, and open the backup as above.
2. `TARGET_URL="postgresql://postgres.<ref>:<password>@<session pooler host>:5432/postgres" scripts/backup/restore.sh ~/.square-ump-restore` (refused unless the project is empty, and unless the server proves it is Supabase's, against `scripts/backup/supabase-ca.crt`; if Supabase changes its certificate, download the new one from Database settings).
3. Run `supabase/after-restore.sql` in the SQL editor (nightly jobs, logo storage, backup account). Do not run old migrations again: they would bring old rules back.
4. Before anybody signs in: your **whole** list of deletions and closings, once more, whatever the day of the backup (`platform_repeat_list`, [docs/LEAVING.md](docs/LEAVING.md), section 6).
5. Upload the folders in `~/.square-ump-restore/logos` to the `association-logos` bucket.
6. Set again: the Vault secrets, sign-in settings (Google, email through Resend, addresses), the `playhq` function, `SUPABASE_URL` and `SUPABASE_ANON_KEY` in Cloudflare Pages, and the new project's reference in `backup.yml`. Everyone signs in again.

## Notes

- **Fixtures** come from the PlayHQ API, through the `playhq` Edge Function: it asks the database whether the caller may, uses the association's own key and organisation ID, and answers in the shape the app reads. Limits and times: `docs/security/SECURITY-ARCHITECTURE.md`, 2.16. The browser never sees the key. The app asks for all of an association's grades in one request, and the PlayHQ seasons and grades are cached for five minutes.
- **Privacy:** other umpires see names on a published round (as on the emailed report) but never email addresses or mobiles. Unpublished allocations are only visible to officers. Umpires cannot approve themselves.
- **Sending allocation emails automatically** is not built yet. For now the app prepares the report, the BCC list and a draft; you send it.
- Published rounds update live: if you change an allocation after publishing, umpires see the change.

## Development

```
npm test                   # unit tests for the allocation logic, fixture import, PlayHQ function and Supabase mapping (Node 20+, no dependencies)
python3 tests/mobile_check.py   # every page at phone size (390px): saves screenshots and reports anything cut off or off screen
supabase/tests/run-rls.sh  # database security tests, in a throwaway Postgres (needs Docker; docs/security/SECURITY-STANDARDS.md, section 19)
```

`js/logic.js` holds all the allocation rules, `js/fixtures.js` the import, `js/store-*.js` the two back-ends (Supabase and demo), `js/views-*.js` the screens.

## Member profiles

The **Members** list shows only name and membership, with a button to draft an email (addresses in BCC) to everyone shown. Personal details — email, mobile, date of birth, address, accreditation number and **accreditation provider** (filled in by the member) — are on each profile.

Signing up asks only for a first and last name; everything else (mobile, date of birth, address, accreditation) is added later with **Edit my details**.

Members open **their own profile** by tapping their name at the top: their personal details once (with **Edit my details**), then a card for **each association they belong to** — status, games umpired, pull-outs, fulfilment rate and past appointments there. **Member since** is editable by the member for each association (lists loaded from a file may not have it); left alone, it stays the date the association approved them. Availability and upcoming games stay on their home page.

**Past allocations:** a round opens on its Assign board and can still be changed, and published again, for a week after its last game (an umpire replaced on the morning, say). After that it is locked: its umpires, its games (teams, grounds, dates and times) and what was published stay as they are until a Full Admin opens it, for 24 hours. The one exception is a postponed game: when a fixture update gives it a new date, it moves to that week by itself, without umpires, and the rest of the round stays locked. The database enforces this (0030, 0040, 0050 to 0052).

Officers click any member's name (Members page, the season Availability sheet, or a round's Availability tab) to open their profile: membership details (status, **Member since**, which is set when a member is added or approved and can be changed there), this season's availability (click a date to change it, as on the Availability sheet), status (approve or reject a new registration; suspend a member), upcoming and past appointments in this association, games umpired here, pull-outs and fulfilment rate (the share of their published games they kept).

The profile also lists the member's memberships with **other associations** — association, type, active or past, since when — and nothing else from them. An officer sees a member's lines in other associations (membership only, nothing else) when the member belongs to their association; the database rules enforce that.

## What the database rules enforce

- An association's rounds, fixtures, season calendar and published games can be read only by its officers and people with a member record there, not by anyone who happens to be signed in.
- A pull-out ("I can't do this" / Not available after publishing) can only be recorded for yourself: both the email and the umpire id must match your own member record.
- Officers can change only what the association decides about a member: their membership (and the member's availability). A member's own details (name, date of birth, address, mobile, accreditation) are changed only by the member. Officers can delete a record only to turn down a registration that is still waiting for approval.
- Alert emails can only be queued by an association's officers and members, and only to the address set in its Settings.

The rules are in `supabase/migrations/0002_rls.sql` and tested by `supabase/tests/rls.sql`. A new table needs a grant as well as a policy (see `0005_grants.sql`).

## Groups and weeks (for any association)

**Groups** are sets of grades an association allocates together (Settings → *Groups and grades*). Each group has its own tile on Allocate, its own availability for members, and its own report section. Nothing is built in: the first time an association's fixtures load, its groups are suggested from its own competition names (Sydney Shires → *Shires*, Frank Gray Shield → *Frank Gray*), in the order PlayHQ lists them, with keys made from the names. The officer renames, adds and removes groups, moves grades between them. Every grade of a group is listed in *Select grades* on Allocate, unticked until the officer ticks the grades that need umpires that round. Player umpires choose games only in the groups ticked under Settings → *Player umpires* (none until the officer ticks some). A group added after members have answered shows to them as *Newly Added* until they tick it (then *Not submitted*). The *My availability* summary is headed with the association's name, and a member of several associations sees a summary card for each, with *Open* to switch to it.

**Allocate works by calendar week** (Monday to Sunday, `org.weekStart` to change it). Each week lists one tile per group with only that week's games: Friday night, Saturday and Sunday together. A two-day game belongs to the week it starts in, where both days are allocated; its second day is shown under the next week as *continuing*. Tiles show the week's day(s), the match types, "continues …" for second days, and either *x / y filled* and the publish state, or *Choose grades* when none are selected yet. *Load next week* adds the following week.

Changing groups rebuilds the weeks the next time Allocate opens; games keep their allocations.

## Branding

The approved artwork is in `brand/`, exactly as supplied (see `brand/README.md`); it is kept in the repo but not deployed. Don't redraw or recolour it. `python3 scripts/make-brand-assets.py` makes everything the site serves into `img/brand/`, from the pack's own pixels: the blue app icon (`app-icon-blue.png`) for the browser tab (cropped close), iOS and the installed app; the colour logo (`logo-symbol.png` and `wordmark.png` laid out as in the banner, with its larger wordmark); the stacked logo with its stray banner strip cleared; and the dark-background logo lifted off `banner-dark.png`. A changed image always gets a new file name, as phones keep images by name. Pages draw the logo with `logo()` from `js/brand.js`: `'horizontal-dark'` on dark backgrounds (the blue top bar, the phone sign-in photo), `'horizontal'` on white (the desktop sign-in card), `'stacked'`, and `'icon'` where space is tight. Brand colours: blue `#1638A8`, mint `#3EE6B0`.

## Hosting (Cloudflare Pages)

One Pages project per environment, each watching one branch: `square-ump-dev` (`dev`, dev.squareump.com.au: unfinished work, shares the staging database, no variables needed since `js/config.js` already points at staging), `square-ump-staging` (`staging`) and `square-ump` (`main`). Work goes to `dev` first, then `staging` (where the tests run), then `main`. The build command is `npm run build` and the output folder is `dist`. The build points the site at that environment's Supabase project from two environment variables (both public values): `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Each deployed address must also be added to that Supabase project's Authentication → URL Configuration. Secrets (the PlayHQ key) never go in Pages; they stay in Supabase.

**No preview sites.** In each project, Settings → Preview → Branch control has **Preview branch: None**, so a push builds only the site of its own branch. In `square-ump`, General → Preview access is **restricted**: its older previews use the production database, so only people on the Cloudflare account can open them. A new Pages project needs both.

## Staging tests (real data, after every deploy)

The same journeys also run on a throwaway copy, on your own computer or on GitHub before staging: `npm run test:local` (`e2e/README.md`, "On a copy of your own").

Every push to `staging` runs `.github/workflows/staging-e2e.yml`: it waits until Cloudflare Pages is serving that commit
(`/version.json` carries the commit), then signs in to the real staging site as three test accounts and checks it with real data. The tests are Playwright + TypeScript,
in `e2e/` (see `e2e/README.md` for the folders and how to run them on your own computer): the officer and an umpire in Parramatta,
and, in two staging-only test associations (`supabase/staging-only/test_association.sql`; made-up fixtures from a faked PlayHQ, dated from today), availability and the Assign
board, a new person joining and being approved, and past rounds, match reports and statistics. Every test leaves the data as it found it.

One-time setup (staging only):
1. **Cloudflare Pages -> `square-ump-staging` -> Settings -> Variables and secrets (the Production environment: that project's production branch is `staging`):** add `PASSWORD_LOGIN` = `1`, then redeploy.
   This shows a "Test accounts" password sign-in. It only accepts addresses ending `@thirdumpire.test`. Never set it on production.
2. **Supabase (staging) -> Authentication -> Users -> Add user** (tick Auto Confirm User): `test-officer@thirdumpire.test`,
   `test-umpire@thirdumpire.test`, `test-applicant@thirdumpire.test`, each with its own long random password.
3. **Supabase SQL editor:** run `supabase/staging/test-users.sql` (makes them officer / member / not-yet-member of `pdca`). Safe to re-run.
   Migrations `0006` and `0007` must already be run (the test takes the applicant's request back under the 0007 rule).
4. **GitHub -> Settings -> Secrets and variables -> Actions:** add `TEST_OFFICER_PASSWORD`, `TEST_UMPIRE_PASSWORD`, `TEST_APPLICANT_PASSWORD`.

Run it by hand any time from the Actions tab (Run workflow). Under the run's Artifacts, click `playwright-report.html` to open the report
(every test's steps and screenshots); `playwright-report-full` (zip) adds traces and videos of failures.
