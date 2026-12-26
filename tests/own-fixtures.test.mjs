// Fixtures an association brings in itself: PlayHQ's fixture report uploaded on Allocate, and games added manually.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gamesFromReport, fixtureSource, syncsFromPlayhq, playhqOn, mergeFixtures } from '../js/fixtures.js';
import { planUpload, uploadSeason, seasonIdOf, gamesFromSections, roundName } from '../js/own-fixtures.js';
import { seasonGames } from '../js/rounds.js';

// The columns of PlayHQ's Advanced Fixture Report, with made-up clubs.
const HEAD = '"Game Date","Game Type","Grade","Round","Game Status","Venue","Playing Surface","Time","Toss Winner","Elected To","Home Team","Home Team Score","Away Team","Away Team Score","Bye","Competition","Season","Game Code","Game ID"';
const row = (date, type, grade, round, status, venue, surface, time, home, away, bye, comp, id) =>
  [date, type, grade, round, status, venue, surface, time, '', '', home, '', away, '', bye, comp, 'Summer 2026/27', '', id].map(x => `"${x}"`).join(',');
const ID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REPORT = [HEAD,
  row('19/09/2026, 26/09/2026', 'Two Day', 'Senior B01', 'Round 1', 'Final', 'Redgum Oval', 'Redgum Oval - Field 2', '13:30', 'Redgum', 'Stonebridge', '', 'Riverside Senior Competition', ID(1)),
  row('09/01/2027', 'One Day', 'Senior B01', 'Round 8', 'Upcoming', 'Cedar Vale Reserve', 'Cedar Vale Reserve', '13:30', 'Cedar Vale', 'Wattle Park', '', 'Riverside Senior Competition', ID(2)),
  row('09/01/2027', 'One Day', 'Senior B03', 'Round 8', 'Upcoming', 'Harbour Park', 'Oval 1', '13:30', 'Harbour West', 'Millbrook Rovers', '', 'Riverside Senior Competition', ID(3)),
  row('16/01/2027', '', 'Senior B03', 'Round 9', '', '', '', '', '', '', 'Redgum', 'Riverside Senior Competition', ''),
  row('30/01/2027', 'T20', 'Sunday  T20 Spring', 'Round 2', 'Upcoming', 'Millbrook Oval', '', '07:45', 'Millbrook Rovers', 'Redgum', '', 'Riverside Sunday T20', ID(4)),
].join('\r\n');

test('PlayHQ report: two-day games, byes, PlayHQ game IDs and grounds', () => {
  const r = gamesFromReport(REPORT);
  assert.equal(r.games.length, 4);
  assert.equal(r.season, 'Summer 2026/27');
  assert.deepEqual(r.comps, [{ name: 'Riverside Senior Competition', n: 3 }, { name: 'Riverside Sunday T20', n: 1 }]);
  const [two, , other, t20] = r.games;
  assert.equal(two.id, ID(1));
  assert.deepEqual(two.days, [{ day: 1, date: '2026-09-19', time: '13:30' }, { day: 2, date: '2026-09-26', time: '13:30' }]);
  assert.equal(two.matchType, 'Two Day');
  assert.equal(two.status, 'COMPLETED');                  // PlayHQ's "Final", as its connection says it
  assert.equal(two.ground, 'Redgum Oval - Field 2');      // the playing surface already names the venue
  assert.equal(other.ground, 'Harbour Park – Oval 1');    // as PlayHQ's connection writes it
  assert.equal(t20.grade, 'Sunday  T20 Spring');          // kept exactly as PlayHQ writes it
  assert.equal(t20.ground, 'Millbrook Oval');
});

test('PlayHQ report: a different file is refused clearly, a bad date is reported by row', () => {
  assert.throws(() => gamesFromReport('Grade,Home,Away\nA,B,C\n'), /Advanced Fixture Report/);
  const r = gamesFromReport([HEAD, row('TBC', 'One Day', 'B1', 'Round 3', 'Upcoming', 'X', '', '', 'A', 'B', '', 'C', ID(9))].join('\n'));
  assert.equal(r.games.length, 0);
  assert.match(r.errors[0], /Row 2/);
});

test('where fixtures come from', () => {
  const on = { playhq: true };                                                           // the 'playhq' flag
  assert.equal(fixtureSource({ flags: on, playhqOrgId: 'x' }), 'manual');                // an organisation ID alone is not a connection
  assert.equal(fixtureSource({ flags: on, playhqLinked: true }), 'playhq');
  assert.equal(fixtureSource({ flags: on }), 'manual');
  assert.equal(fixtureSource({ flags: on, playhqLinked: true, fixtureSource: 'manual' }), 'manual');
  const playhq = async () => ({});
  assert.equal(syncsFromPlayhq({ playhq, org: { flags: on, playhqLinked: true } }), true);
  assert.equal(syncsFromPlayhq({ playhq, org: { flags: on, playhqLinked: true, fixtureSource: 'manual' } }), false);
  assert.equal(syncsFromPlayhq({ playhq, org: { flags: on, fixtureSource: 'playhq' } }), false);   // chosen, but not connected yet
  assert.equal(syncsFromPlayhq({ org: { flags: on, playhqLinked: true } }), false);                 // the demo has no PlayHQ
});

test('with the PlayHQ flag off, PlayHQ is never used, whatever an association has', () => {
  const playhq = async () => ({});
  for (const flags of [undefined, {}, { playhq: false }]) {
    assert.equal(playhqOn({ flags }), false);
    assert.equal(fixtureSource({ flags, playhqLinked: true, fixtureSource: 'playhq' }), 'manual');
    assert.equal(syncsFromPlayhq({ playhq, org: { flags, playhqLinked: true, fixtureSource: 'playhq' } }), false);
  }
  assert.equal(playhqOn({ flags: { playhq: true } }), true);
});

test('an upload goes into the season PlayHQ named the same way', () => {
  assert.equal(seasonIdOf('Summer 2026/27'), 'summer-2026-27');
  assert.deepEqual(uploadSeason({ id: 'summer-2026-27', name: 'Summer 2026/27' }, 'Summer 2026/27'), { id: 'summer-2026-27', name: 'Summer 2026/27', same: true });
  assert.equal(uploadSeason({ id: 'own-x', name: 'Next', manual: true }, 'Summer 2026/27').id, 'own-x');   // started in Add dates
  assert.deepEqual(uploadSeason({ id: 'winter-2026', name: 'Winter 2026' }, 'Summer 2026/27'), { id: 'summer-2026-27', name: 'Summer 2026/27', same: false });
  assert.equal(uploadSeason({ id: 'demo-1', name: 'Summer 2026/27' }, 'Summer 2026/27').id, 'demo-1');            // the same name
  assert.equal(uploadSeason(null, 'Summer 2026/27').same, false);
});

test('an upload: new, changed, missing, replaced and played games, counting upcoming games only', () => {
  const report = gamesFromReport(REPORT);
  const today = '2026-12-18';
  const [, cv, hw] = report.games;
  const existing = [
    { ...cv, ground: 'Old Ground', roundId: 'senior-2027-01-04', slots: 2, alloc: { '2027-01-09': [{ p: '7', n: 'Ann' }] } },
    { ...hw, id: ID(50), roundId: 'senior-2027-01-04' },                                                           // not in the file
    { id: 'hand-1', manual: true, roundId: 't20-2027-01-25', grade: 'Sunday  T20 Spring', comp: 'T20', roundName: 'Round 2', matchType: 'T20',
      days: [{ day: 1, date: '2027-01-30', time: '07:45' }], home: { name: 'millbrook rovers' }, away: { name: 'Redgum ' }, ground: '', slots: 1,
      alloc: { '2027-01-30': [{ p: '9', n: 'Bo' }] } },
    { id: 'hand-2', manual: true, roundId: 'senior-2027-01-04', grade: 'Senior B05', comp: 'x', roundName: 'Round 8', matchType: 'One Day',
      days: [{ day: 1, date: '2027-01-09', time: '13:30' }], home: { name: 'A' }, away: { name: 'B' }, ground: '' },
    { id: ID(60), roundId: 'senior-2026-10-12', grade: 'Senior B01', comp: 'x', roundName: 'Round 3', matchType: 'One Day',
      days: [{ day: 1, date: '2026-10-17', time: '13:30' }], home: { name: 'A' }, away: { name: 'B' }, ground: '' },                // played
  ];
  const plan = planUpload(report, existing, today, { keepMissing: true });
  assert.equal(plan.upcoming, 3);                                                      // the September game is played; the bye is no game
  assert.deepEqual(plan.upcomingByComp, { 'Riverside Senior Competition': 2, 'Riverside Sunday T20': 1 });
  assert.deepEqual(plan.added.map(g => g.id), [ID(3)]);
  assert.equal(plan.changed.length, 1);
  assert.match(plan.changed[0].notes[0], /Ground: Old Ground/);
  assert.deepEqual(plan.missing.map(g => g.id), [ID(50)]);
  assert.equal(plan.replaced.length, 1);
  assert.equal(plan.replaced[0].was.id, 'hand-1');
  const t20 = plan.games.find(g => g.id === ID(4));
  assert.deepEqual(t20.alloc, { '2027-01-30': [{ p: '9', n: 'Bo' }] });             // the umpire stays on
  const ids = plan.games.map(g => g.id);
  assert.ok(ids.includes(ID(50)) && ids.includes('hand-2') && ids.includes(ID(60)));  // kept: missing, by hand, played
  assert.ok(!ids.includes('hand-1'));
  const grouped = plan.groupGames.map(g => g.id);
  assert.ok(grouped.includes('hand-2') && grouped.includes(ID(50)) && !grouped.includes(ID(60)), 'an earlier game no longer in any fixture makes no group');
  assert.ok(plan.games.every(g => !('roundId' in g)));
  const flag = planUpload(report, existing, today, { keepMissing: false });
  assert.ok(!flag.games.some(g => g.id === ID(50)));                                 // left out, so it is flagged
  assert.ok(flag.games.some(g => g.id === 'hand-2'));                               // games added manually never are
});

test('a game taken off the board earlier and in the file again is new: it goes back on the board', () => {
  const report = gamesFromReport(REPORT);
  const [, cv] = report.games;
  const plan = planUpload(report, [{ ...cv, roundId: 'senior-2027-01-04', removed: true, slots: 1, alloc: {} }], '2026-12-18');
  assert.ok(plan.added.some(g => g.id === cv.id));
  assert.equal(plan.changed.length, 0);
  assert.ok(!plan.games.find(g => g.id === cv.id).removed);
});

test('a game replacing one added manually brings its umpires when it is merged in', () => {
  const r = mergeFixtures([], [{ id: 'x', slots: 1, alloc: { d: [{ p: '1' }] }, days: [] }], () => 0);
  assert.deepEqual(r.games[0].alloc, { d: [{ p: '1' }] });
  assert.equal(r.games[0].slots, 1);
  assert.equal(mergeFixtures([], [{ id: 'y', days: [] }], () => 2).games[0].slots, 2);
});

test('games added manually: several grades, each with its own details', () => {
  const games = gamesFromSections([
    { group: 'senior', grade: 'Senior B01', round: 'Round 8', twoDay: true, day1: '2027-01-02', day2: '2027-01-09', time: '12:30',
      games: [{ home: 'Cedar Vale', away: 'Wattle Park', ground: 'Cedar Vale Reserve' }, { home: 'Redgum', away: 'Stonebridge', ground: '' }] },
    { group: 'junior', grade: 'U14 Division 1', round: 'Round 4', twoDay: false, day1: '2027-01-02', day2: '2027-01-09', time: '08:15',
      games: [{ home: 'Stonebridge', away: 'Cedar Vale', ground: 'Stonebridge Park' }] },
  ], { gradeComps: { 'Senior B01': 'Riverside Senior Competition' } });
  assert.equal(games.length, 3);
  assert.ok(games.every(g => g.manual && g.id.startsWith('hand-')));
  assert.equal(new Set(games.map(g => g.id)).size, 3);
  assert.equal(games[0].comp, 'Riverside Senior Competition');      // with the grade's other games
  assert.equal(games[0].matchType, 'Two Day');
  assert.deepEqual(games[0].days.map(d => d.date), ['2027-01-02', '2027-01-09']);
  assert.equal(games[2].matchType, 'One Day');
  assert.deepEqual(games[2].days, [{ day: 1, date: '2027-01-02', time: '08:15' }]);   // day 2 ignored for a one-day game
});

test("the season's stored games are read by round id, as the real store reads them", async () => {
  const rounds = [{ id: 'senior-2026-12-19', season: { id: 's1' } }, { id: 'junior-2026-12-19', season: { id: 's1' } }, { id: 'old', season: { id: 's0' } }];
  const games = { 'senior-2026-12-19': [{ id: 'g1' }, { id: 'g2' }], 'junior-2026-12-19': [{ id: 'g3' }], old: [{ id: 'g9' }] };
  const store = {                                          // like store-supabase: a list of round ids, anything else finds nothing
    listRounds: async () => rounds,
    gamesByRound: async ids => new Map(ids.filter(id => typeof id === 'string' && games[id]).map(id => [id, games[id]])),
  };
  const got = await seasonGames(store, 's1');
  assert.deepEqual(got.map(g => [g.id, g.roundId]), [['g1', 'senior-2026-12-19'], ['g2', 'senior-2026-12-19'], ['g3', 'junior-2026-12-19']]);
});

test('a game added manually with another grade or round name meets the file’s copy once the officer accepts the file’s names', () => {
  const report = gamesFromReport(REPORT);
  const hand = (grade, round) => ({ ...gamesFromSections([{ group: 'senior', grade, round, twoDay: false, day1: '2027-01-09', day2: '', time: '13:30', games: [{ home: 'Cedar Vale', away: 'Wattle Park', ground: '' }] }], {})[0], id: 'hand-1', roundId: 'r1' });
  const mine = hand('Senior B-01', 'R8');
  assert.deepEqual(['8', 'Round-8', 'R8', 'r 8', 'rd8', 'Round 8', ' round  08 '].map(roundName), Array(7).fill('Round 8'));
  assert.deepEqual(['Semi Finals', 'Grand Final'].map(roundName), ['Semi Finals', 'Grand Final']);
  assert.equal(hand('X', 'R8').roundName, 'Round 8');
  const plain = planUpload(report, [mine], '2026-12-19');
  assert.equal(plain.replaced.length, 1, 'the same teams on the same day are the same game');
  assert.deepEqual(plain.nameMatches.map(m => [m.kind, m.from, m.to]), [['grade', 'Senior B-01', 'Senior B01']]);
  const kept = planUpload(report, [hand('Under 14', 'Round 8')], '2026-12-19', { skipNames: new Set(['g:under 14']) });
  assert.equal(kept.replaced.length, 0, 'kept as typed: the hand game stays beside the file’s');
  assert.equal(kept.nameMatches[0].skipped, true);
  const same = planUpload(report, [hand('Senior B01', 'Round 8')], '2026-12-19');
  assert.equal(same.replaced.length, 1);
  assert.equal(same.nameMatches.length, 0, 'nothing to match when the names already agree');
});
