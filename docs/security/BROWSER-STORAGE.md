# What the app keeps in the browser

Every key, cache and cookie, whose it is and when it goes. `tests/browser-storage.test.mjs` reads the code and fails when this list and the code differ, so a new one gets its row in the same change. It cannot see what the sign-in library keeps (`sb-…`): after updating that library, compare this list with a real browser. The rules are in [SECURITY-STANDARDS.md](SECURITY-STANDARDS.md), section 11.

**Adding one.** Prefer not to: a database read needs nothing here, the service worker already saves it under its reader. Otherwise start the key with `su-`, write it as a text or a constant in the same file, wrap it in `try`, and add its row. If it is about a person, clear it in `clearOfflineData` (`js/install.js`). Leaving it after sign-out needs the owner's yes and a line in the Privacy Policy.

- **Where:** *local* stays until cleared; *session* goes when the tab closes; *cache* is the service worker's; *cookie*. IndexedDB is not used.
- **Data:** *None* a mark or a number · *Choice* a setting or a path · *Personal* names or shows something of a person · *Sign-in* lets someone in · *Made up* the demo.
- Each address (www, an association's own) has its own copy of everything but the cookie.
- **Agreed: Privacy Policy** means section 7 of it: "Your last email address, your choices and unsent drafts stay on it until you clear the browser's or app's data."

| Key | Where | Purpose | Used by | Data | Whose | Kept | Goes |
|---|---|---|---|---|---|---|---|
| `tu-data-v2` | cache | Database reads, for use with no signal or while the server is in trouble, each with the time the server last gave it. Of the start-up answer: the associations, membership and name, no date of birth, phone or address | sw.js, js/install.js | Personal | The person who asked (`su-person` in the address) | Until read again, and 14 days at most: an older one is never shown and goes at the next opening | Sign-out, or someone else signing in. Earlier when their membership or rights in an association change, or the database refuses them |
| `tu-app-*` | cache | This build's code and styles | sw.js, js/boot.js | None | Everyone | Until the next build | The next build replaces it |
| `tu-static-v1` | cache | Pictures, fonts, association logos | sw.js | None | Everyone | Until the browser clears it | Never needs to: public files |
| `sb-*-auth-token` | local | The sign-in, main address only. Set by the sign-in library | js/shared-login.js, js/pre.js, js/store-supabase.js | Sign-in | The person | While signed in | Sign-out |
| `sb-*-auth-token-*code-verifier` | local | One half of a sign-in under way; no use without the other half. Set by the sign-in library | js/store-supabase.js | Sign-in | The browser | Until that sign-in ends; one left half way stays | Sign-out |
| `__Secure-su-login*` | cookie | The same sign-in for every squareump.com.au address | js/shared-login.js, js/pre.js | Sign-in | The person; one for each environment | 400 days at most | Sign-out |
| `tu-person` | local | Who the offline copy belongs to | js/install.js | Personal | The person | While signed in | Sign-out |
| `tu-member-filters:*` | local | Filters on Members | js/views-admin.js | Choice | Association | Until changed | Sign-out |
| `pdca-last-email` | local | Fills in the address at the next sign-in | js/store-supabase.js, js/views-umpire.js | Personal | The last person | Until replaced | Agreed: Privacy Policy |
| `pdca-avail-draft:*:*:*` | local | Availability not saved yet | js/views-umpire.js | Personal | Association, season and person | Until saved | Agreed: Privacy Policy |
| `tu-report-draft:*:*:*` | local | A match report not sent yet | js/views-reports.js | Personal | Association, game and person | Until sent or cleared | Agreed: Privacy Policy |
| `tu-new-dates-dismissed:*:*` | local | New dates they closed the notice for | js/notify.js | Personal | Person and association | Until there are newer dates | Agreed: Privacy Policy |
| `tu-new-dates-viewed:*` | local | New dates they have seen | js/notify.js | Personal | Person | The last 500 | Agreed: Privacy Policy |
| `pdca-org` | local | The association last open | js/app.js | Choice | The browser | Until another is opened | Stays: an id, checked against their memberships |
| `pdca-org-picked` | local | The one they chose themselves | js/app.js | Choice | The browser | Until another is chosen | Stays: as above |
| `pdca-join-next` | local | A join link opened before signing in | js/app.js | Choice | The browser | Until signed in | Used once |
| `su-checkin-next` | local | A meeting check-in opened before signing in | js/app.js | Personal | The browser | Until signed in | Used once |
| `su-legal-seen` | local | Which coming version of the Terms the person has read about or put away | js/legal.js | Choice | The browser | Until cleared | Kept: a version number, nothing about anyone |
| `su-terms-ok` | local | Who has agreed to the current version of the Terms, so it is not asked again | js/legal.js | Personal | The browser | Until sign-out or a new version | Sign-out: clearOfflineData |
| `su-side` | local | Side menu folded or open | js/app.js, js/pre.js | Choice | The browser | Until changed | Stays: nothing about anyone |
| `su-side-on` | local | Whether the side menu showed last time (`yes` or `no`), so its place is kept free while the app opens | js/app.js, js/pre.js | Choice | The browser | Until changed | Stays: nothing about anyone |
| `su-app-on-phone` | local | The app is installed here | js/install.js | None | The browser | Until removed | Stays: nothing about anyone |
| `tu-install-hidden-until` | local | When to offer installing again | js/install.js | None | The browser | 30 days | Ignored after its date |
| `demo-codes` | local | Shows the code screen in tests | js/store-demo.js | Made up | The browser | Until removed | Demo only |
| `pdca-umpires-demo-v2` | local | The whole demo | js/store-demo.js, js/pre.js | Made up | The browser | Until erased | Demo only: "Erase all demo data" |
| `tu-code` | session | The address a sign-in code was sent to | js/views-umpire.js | Personal | This tab | Until signed in | Closing the tab |
| `su-org-visit` | session | The association open in this run of the app | js/app.js | Choice | This tab | Until the tab or app closes | Closing it |
| `su-site-after` | session | Where to go after signing in with Google | js/app.js | Choice | This tab | Until signed in | Used once |
| `tu-reports-ui` | session | The week and filters on Match Reports | js/views-reports.js | Choice | This tab | Until the tab closes | Closing the tab |
| `tu-grades-*` | session | Which grades PlayHQ gave last time | js/views-org.js | None | Association, this tab | Until the tab closes | Closing the tab |
| `tu-app-preview` | session | Shows the page as the installed app | js/app-shell.js, js/boot.js, js/pre.js | None | This tab | Until the tab closes | Closing the tab |
| `su-visit` | session | This tab's visit: a random number and the time | js/telemetry.js | None | This tab | 30 minutes without anything | Sign-out, or closing the tab |
| `su-early` | session | What went wrong before anyone was signed in, five lines without anything typed | js/telemetry.js, js/boot.js | None | This tab | Until someone signs in | Used once |
| `su-start-again` | session | How often a failed start was tried | js/boot.js | None | This tab | Until it starts | Closing the tab |

The open page also keeps this visit's reads in memory (`CACHED`, `js/store-supabase.js`). They go with any save, on switching person or association, and when the page closes.
