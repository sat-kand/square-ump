# End-to-end tests (Playwright + TypeScript)

Tests of the deployed **staging** site with real Supabase data. They run in GitHub Actions after every push to `staging`
(`.github/workflows/staging-e2e.yml`), except pushes that only change documentation, or only wording: put `[text only]` in the message of every commit for those.

The run signs each account in once, then clears and fills two staging-only test associations: both get coming rounds synced from a
faked PlayHQ with their grades chosen, and the first also three played rounds (One Day, Two Day, T20, some with two umpires) with
match reports. Three groups of tests then run side by side: Parramatta (`smoke`), and one in each test association. Inside a group they
run one at a time, so they never step on each other. The `outside` tests run in a job of their own, with no passwords.

**Where a new test runs:** in the first test association, unless `COMING` in `playwright.config.ts` names it for the second. Read `TEST_ORG` inside
the test, never into a constant at the top of the file. Anything that signs in as the test applicant stays in the first.

## Folders

| Folder | What is in it |
|---|---|
| `playwright.config.ts` | Site address, projects (`setup`, `phone`, `desktop`), screenshots, traces, reports |
| `fixtures/auth.setup.ts` | Signs each test account in once per run and keeps the session in `.auth/` |
| `fixtures/test-association.setup.ts` | Clears and fills each test association before its tests |
| `fixtures/test.ts` | Our `test`: `officerPage` (desktop), `umpirePage`, `applicantPage` (phone), and `testOfficerPage`, `testUmpirePage` opened in the test association; each signed in, in its own browser; a script error on a page fails the test |
| `pages/` | Page objects: what a person can do on each screen, and how to find things on it |
| `support/` | Helpers: `env` (accounts, site), `api` (Supabase with the user's own session), `app` (moving between pages), `dates`, `fake-playhq`, `mobile` (change a mobile number and prove it was kept), `seed` (test association data), `snap` (named screenshots), `test-data` |
| `tests/<area>/*.spec.ts` | The tests, one file per scenario |
| `scripts/single-file-report.mjs` | Turns Playwright's report into one `playwright-report.html` with the screenshots inside |

## Reports

Kept only while the repo is private, because the pictures show staging's real members. In the Actions run, under **Artifacts**:
- `playwright-report.html`: click it to open the report in the browser, with every test's steps and screenshots.
- `playwright-report-full` (zip): the same report with traces and videos of failures. Unzip, then `npx playwright show-report playwright-report`.

## Running on your own computer

```sh
cd e2e
npm install
npx playwright install chromium
TEST_OFFICER_PASSWORD=... TEST_UMPIRE_PASSWORD=... TEST_APPLICANT_PASSWORD=... npx playwright test
npx playwright show-report playwright-report
```

`STAGING_URL` changes the site (default https://staging.squareump.com.au).

## On a copy of your own

The same journeys on a throwaway copy, without passwords and without staging: a blank Postgres with every migration, the real database server (PostgREST), the built app, and made-up people.
It needs Docker, or `PG_BIN` naming a folder with Postgres 17's programs. Without them it says **NOT RUN** and fails; it never turns to staging instead, and its browser can reach nothing but this computer.

```sh
npm run test:local                          # every journey, about 7 minutes; add -- -g "words" for some, -- --look to open the copy yourself
BROWSER=firefox npm run test:local          # the first pages, no signal, two tabs and blockers, in another engine (firefox or webkit)
npm run test:budget                         # how much each page asks for with five seasons of data, how far it moves while it opens, older weeks
npm run test:fit                            # main's app and this one, with main's database and this one, in every order; or name two commits
```

Only on staging: real sign-in, file storage, the network between, an association's own address, the headers over https, and the deployed fixture service. The command lists the tests it leaves out.
They run on GitHub after every push to dev or staging that is not only documents (`.github/workflows/local-journeys.yml`).

## Tests

| File | What it checks |
|---|---|
| `tests/smoke/officer.spec.ts` | Parramatta officer: menu, Staging header, Allocate, installable app, Settings grades, Members |
| `tests/smoke/umpire.spec.ts` | Parramatta umpire on a phone: landing page, My availability, profile, editing their mobile |
| `tests/allocation/allocate-publish-pull-out.spec.ts` | Given/When/Then scenario: the officer publishes an umpire, the umpire sees the card and pulls out, the officer is told and the board goes back to Save for review, another umpire is published and sees the card |
| `tests/allocation/two-day-pull-out.spec.ts` | The same, for a Two Day game: the umpire pulls out of day 2 only, stays on day 1, and another umpire takes day 2 |
| `tests/reports/match-reports.spec.ts` | Match reports: the officer previews the form and edits the questions; a closed report is opened for 24 hours and closed again; an umpire sends and edits a report and the officer sees it (list, Filter, Detailed View); reports turned off keep the past ones |
| `tests/availability/availability-and-assign.spec.ts` | An umpire's answers show on Availabilities and on the Assign board under Available / Unavailable |
| `tests/membership/apply-approve-member.spec.ts` | A new person asks to join, the officer approves, they get the availability form |
| `tests/past-rounds/past-rounds.spec.ts` | Past Allocations, Match Reports, Active status from played games, the umpire's Statistics |
| `tests/security/database-rules.spec.ts` | Straight at the database with their own session: a member reads only their own associations and their own private lines, and cannot make themselves an admin or change others' data; a Members-only admin cannot use other permissions; members cannot read meeting check-in codes or mark themselves present |
| `tests/browsers/telemetry.spec.ts` | In Chromium, Firefox and WebKit (Safari's engine, not Safari or an iPhone): what the app records of its own use waits, goes when the app is put away or signed out of, under the right name; two tabs, no signal, a blocker, no session storage; the installed app says it is one, and opens without signal (Chromium only: the tool can't show it in the others). Firefox and WebKit run `smoke` as well |
| `tests/outside/signed-out.spec.ts` | Signed out, with only the public key: every table and database function (read from `supabase/migrations`, so new ones are covered) is refused; sign-up needs an email check; no anonymous or phone sign-in |
| `tests/outside/alive.spec.ts` | Up and answering, for a visitor: home page, sign-in, an association's own address from the database, the fixture service; no script errors |
| `tests/outside/site.spec.ts` | Security headers on every page, only the site's own code, http goes to https; staging hidden from search engines, production listed on www and the bare address redirected |

The `outside` tests are read-only. Besides running here, they check **production** (`.github/workflows/production-checks.yml`:
after each merge to main, every morning, and on demand), with `SITE_URL=https://www.squareump.com.au npx playwright test --project outside`.
Nothing else ever runs against production. `.github/workflows/security-scan.yml` also searches every push for secrets and checks the
bundled libraries (`vendor/package.json`) for known security holes.

Every test is a BDD scenario: a `Feature:` (`test.describe`) with `Scenario:` tests, written with `Given` / `When` / `Then` / `And` / `But` from `support/bdd.ts`. Each is a named step, so the report reads as the scenario. The setup (`fixtures/*.setup.ts`) is written as `Background:` scenarios the same way.

## Tests that change data

A test that saves something follows these, so it can only pass when the save really happened:

1. **Its own data.** A made-up account or record that no test running beside it changes. Made-up mobile numbers come from
   [ACMA's numbers for fiction](https://www.acma.gov.au/phone-numbers-use-tv-shows-films-and-creative-works).
2. **A real change.** Set a known starting value first, then save a different one.
3. **Proof it was kept.** Wait for the app to finish saving, check the stored line with the person's own session, then load
   the app afresh and check the screen.
4. **Cleanup that always runs.** Put the starting value back in `afterEach` (not `finally`, whose error replaces the test's
   own), without depending on the screen under test, and read it back. A cleanup failure is then reported beside the test's.

`support/mobile.ts` does this for the mobile number.

## Visual checks

`visual/` holds a second set of tests that never touch staging or Supabase. They build the demo copy of the site (data in the
browser) with `scripts/demo-site.mjs`, sign in to it, load the sample data and fix the date to Wednesday 16 Dec 2026, so every
run sees exactly the same screens.

| File | What it checks |
|---|---|
| `visual/screens.spec.ts` | A picture of each key screen (Allocate, Past Allocations, a round's Assign / Availability / Report, Availabilities, Reports, Members, a member, Meetings, Settings, the umpire's pages, the home page and sign-in) on a computer, a phone and in the installed app, compared with the saved one in `visual/screens/` |
| `visual/accessibility.spec.ts` | An axe scan of the same screens for WCAG 2.2 AA problems (contrast, names of buttons and links, labels, structure), on a computer and a phone |

They run on GitHub after every push to dev or staging (`.github/workflows/visual-checks.yml`). When a picture differs, the
report (artifact `visual-report-1`, `-2` or `-3`, for the part that failed) shows the saved picture, the new one and the difference.

**After a change to the look that was meant:** run *Visual checks* by hand on dev (Actions → Visual checks → Run workflow)
with *Update pictures* ticked. It makes new pictures in three parts and then commits them to dev itself (never to main); pull them before pushing
again. The saved pictures are always made on GitHub, never on your own computer, because each computer draws fonts slightly
differently.

Running them on your own computer (any differences in fonts make the picture checks fail there; the accessibility scan is the same):

```sh
cd e2e
npx playwright test -c visual.config.ts accessibility       # just the accessibility scan
npx playwright test -c visual.config.ts                     # everything
```
