// Games a player umpire added themselves (see player-umpire.js): what the officer can do with one on the board.
// Edit it, or map it to a game already on the board (uploaded, from PlayHQ or added manually), which moves the
// player umpire onto that game and takes the added copy off.

import { seasonGames, roundName } from './own-fixtures.js';
import { saveSeasonAndRounds } from './rounds.js';

// How alike two games are, for listing the likely one first: same grade, then team names that share words.
const words = s => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !['cc', 'cricket', 'club', 'v'].includes(w)));
const overlap = (a, b) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n; };
export function matchScore(added, g) {
  const grade = String(added.grade || '').toLowerCase() === String(g.grade || '').toLowerCase() ? 4 : 0;
  return grade + overlap(added.home.name, g.home.name) + overlap(added.away.name, g.away.name)
    + overlap(added.home.name, g.away.name) + overlap(added.away.name, g.home.name);
}

// The member's choice for the added game, rewritten by `fn` (their availability is saved again; officers may write it).
async function rewritePick(store, seasonId, email, gameId, fn) {
  const a = store.getAvailability ? await store.getAvailability(seasonId, email) : null;
  if (!a || !(a.picks || []).some(p => p.gameId === gameId)) return;
  await store.saveAvailability({ ...a, picks: a.picks.map(p => (p.gameId === gameId ? fn(p) : p)), officerAt: new Date().toISOString() });
}

// Map the added game to `target` (a game on the board of round `rid`): the choice moves to it and the copy is taken off.
export async function mapAddedGame(store, { game, target, rid, seasonId }) {
  const settings = (await store.getSettings()) || {};
  await store.saveSettings({ puMap: { ...(settings.puMap || {}), [game.id]: { gameId: target.id, roundId: rid } } });
  if (game.addedBy && game.addedBy.email) {
    await rewritePick(store, seasonId, game.addedBy.email, game.id, p => {
      const { custom, ...rest } = p;
      const days = target.days.map(d => d.date);
      // The days they chose, on the target's days in the same order (Day 1 stays Day 1).
      const dates = (custom && custom.days ? custom.days.map(d => d.date) : p.dates).map((d, i) => (p.dates.includes(d) ? days[i] : null)).filter(Boolean);
      return { ...rest, gameId: target.id, roundId: rid, grade: target.grade, label: `${target.home.name} v ${target.away.name}`, ground: target.ground || '', dates: dates.length ? dates : [days[0]] };
    });
  }
  await store.saveGame(rid, { ...game, removed: true, alloc: {}, changeNote: '' });
}

// Edit the added game: its grade, teams, ground, start time and dates. Saved with the season's games, so a new date moves it
// to that week's board; the player umpire's choice follows the new dates. Returns the round it is in now.
export async function editAddedGame(store, { game, next, season, today }) {
  const all = (await seasonGames(store, season.id)).filter(g => !g.removed);
  const before = game.days.map(d => d.date);
  const days = next.days.map((d, i) => ({ day: i + 1, date: d, time: next.time }));
  const alloc = {};                                                        // the umpires stay on, day by day
  before.forEach((d, i) => { if (days[i] && game.alloc && game.alloc[d]) alloc[days[i].date] = game.alloc[d]; });
  const edited = { ...game, grade: next.grade, roundName: roundName(next.round || game.roundName || ''), home: { ...game.home, name: next.home }, away: { ...game.away, name: next.away }, ground: next.ground,
    matchType: next.matchType, days, alloc };
  delete edited.roundId;
  const games = all.map(({ roundId, ...g }) => (g.id === game.id ? edited : g));
  if (!games.some(g => g.id === game.id)) games.push(edited);
  await saveSeasonAndRounds(store, { season: { id: season.id, name: season.name, ...(season.playhqId ? { playhqId: season.playhqId } : {}) },
    games, groupGames: [], today, source: { type: 'manual' } });
  const rid = ((await seasonGames(store, season.id)).find(g => g.id === game.id) || {}).roundId || null;
  // The officer made the change: no "Ground: … → …" note for it on the board.
  if (rid) { const now = (await store.listGames(rid)).find(g => g.id === game.id); if (now && now.changeNote) await store.saveGame(rid, { ...now, changeNote: '' }); }
  const settings = (await store.getSettings()) || {};
  if (rid) await store.saveSettings({ puGames: { ...(settings.puGames || {}), [game.id]: rid } });
  if (game.addedBy && game.addedBy.email) {
    await rewritePick(store, season.id, game.addedBy.email, game.id, p => {
      const map = Object.fromEntries(before.map((d, i) => [d, (days[i] || days[0]).date]));
      return { ...p, roundId: rid || p.roundId, grade: next.grade, label: `${next.home} v ${next.away}`, ground: next.ground,
        dates: [...new Set(p.dates.map(d => map[d] || d))], custom: p.custom ? { ...p.custom, grade: next.grade, round: roundName(next.round || p.custom.round || ''), home: next.home, away: next.away, ground: next.ground, matchType: next.matchType,
          days: days.map(d => ({ day: d.day, date: d.date, time: d.time })) } : p.custom };
    });
  }
  return rid;
}
