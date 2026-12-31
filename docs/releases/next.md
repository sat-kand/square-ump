# Agree to the Terms once, and register with name, date of birth and mobile

<!-- The next release, in the owner's language. Public: no security findings, no names of people. Every part is asked for in a significant release (docs/RELEASE-RUNBOOK.md). -->

## What changes for people
- **Sign-in**: no tick box. Links to the Terms of use and Privacy policy sit under the buttons.
- **First time**: after signing in, a new person gives first name, last name, date of birth and mobile, and presses *Agree and register*. With Google, the name is filled in from Google and can be changed.
- **Existing users**: asked once to agree to the updated Terms, on a screen titled *Our Terms have been updated*. After that, only when a later version needs it.
- **Checks on what people type about themselves**: names in letters of any language, an Australian mobile, a date of birth between 5 and 100 years ago. Once given, they cannot be left blank.
- **Under 18**: registering needs a tick that a parent or guardian agrees; it follows the date of birth and is recorded. The Terms now let a young person register before joining an association.
- **Joining forms**: mobile and date of birth are always required.
- A form with several empty fields says so once, not once for each field.
- The registering and updated Terms screens use the joining page's photo layout.
- Terms of use and Privacy policy open inside the app from sign-in and registering; what is typed stays.
- In the installed app, someone in no association yet now has a menu: *Join* and *Profile* (with Sign out).

## What was asked, and how we know it works
Asked for and agreed by the owner from mockups. Database checks cover who may register, what is refused, and that an admin's import is unchanged (AUT-2, PRO-1). Browser tests cover both new screens on a computer and a phone.

## Agreed rules that change, and what was assumed
AUT-2: agreeing the first time needs name, date of birth and mobile on the record, and under 18 a parent's or guardian's agreement; asked again only for a version marked as needing it. PRO-1: own details are checked. Assumed: imports, admin entries and existing records stay as they are.

## Privacy and customer data
Date of birth and mobile are now asked of everyone who registers, whether or not they join an association. The Terms and Privacy policy are version 31 December 2026 and say so.

## Speed and running cost
One small request the first time each device opens a new version of the app's Terms; nothing after that. No new service or cost.

## Known limits and open risks
- A mobile number is checked for its shape only; no SMS is sent.
- The parent's tick cannot be checked: a young person could tick it, or give an older date. People under 18 who already agreed are not asked.
- With no signal the app opens without asking, and asks next time.
- Existing members with no date of birth or mobile are not asked for them.

## Try by hand
On staging: sign in with an account that used the app before (expect *Our Terms have been updated*), then with a new email address (expect *Your details*). Try a name with a digit and a landline number.

## Settings to change by hand
None. Migrations 0077 and then 0078 are run on production before the merge: the app that is live today keeps working with it, apart from refusing own details that break the checks above. Between the two, someone new still gets in, but their agreement is not written down; the new app asks them for their details and agreement.

## Way back
Revert the app. Migrations 0077 and 0078 can stay: the older app still lets everyone in, and records agreement as before for people who agreed earlier. For someone who never agreed and has no name, date of birth and mobile on their record, nothing is recorded until a short new migration lifts that rule or the new app is back.
