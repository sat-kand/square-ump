# Building Square Ump

## Speed, fresh data, low cost

The goal for every page, old or new: it opens as fast as it can, shows the latest data, and costs no more to run.

1. **Read only what the page shows.** Never read a whole association's games, appointments or reports to show one person, one round or a list of names.
   - One person's games: `gamesOfMember` (js/logic.js)
   - Every game that has an umpire (reports): `appointedGames` (js/logic.js)
   - Some rounds' games: `store.gamesByRound(roundIds)`, always with ids
   - Fixtures still to come: `store.listFixtureLists(today)`
   - Names of groups and grades: already on `store.org`, nothing to read
2. **Ask for things together.** Reads that do not need each other's answer go in one `Promise.all`. Wait for one before another only when the second needs something from the first. Several associations are read at the same time, never in a loop with `await`.
3. **Fresh data.** Reads named in `CACHED` (js/store-supabase.js) are kept in memory until anything is saved, a pull to refresh, or the app opening again. A new read that several pages share goes in that list. One that other people change while the page is open (who has checked in to a meeting) does not.
4. **Warm up shared reads only.** `WARM` in js/app.js starts a page's reads when its link is pointed at or touched. It may read what every page of that kind shares, not each row of a list.
5. **No extra cost.** No polling and no reading again "just in case". Speed comes from reading less, not from reading more often.
6. **Measure.** Before saying a page is fast, time it on staging with real data and count its database requests, before and after, and check that it shows the same content.

`tests/read-less.test.mjs` fails when a page breaks rule 1.
