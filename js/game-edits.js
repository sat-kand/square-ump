// The officer's own changes to games already on the boards (Edit games, and a game a player umpire added):
// a game's date, start time, teams or ground, or taking it off. Not for PlayHQ fixtures, which are changed in PlayHQ.
// Umpires stay on an edited game, day by day. The change is the officer's, so no "Ground: … → …" note is left for it.

import { seasonGames } from './own-fixtures.js';
import { saveSeasonAndRounds, recountRound } from './rounds.js';

// The game with `next` applied: { grade, roundName, home, away, ground, time, matchType, dates: [Day 1, Day 2…] }, any left out unchanged.
export function editedGame(g, next) {
  const dates = next.dates || g.days.map(d => d.date);
  const days = dates.map((date, i) => ({ ...(g.days[i] || {}), day: i + 1, date, time: next.time != null ? next.time : (g.days[i] || g.days[0]).time }));
  const alloc = {};                                                  // the umpires stay on: Day 1's on the new Day 1, and so on
  g.days.forEach((d, i) => { if (days[i] && g.alloc && g.alloc[d.date]) alloc[days[i].date] = g.alloc[d.date]; });
  return { ...g, ...(next.grade != null ? { grade: next.grade } : {}), ...(next.roundName != null ? { roundName: next.roundName } : {}),
    ...(next.matchType != null ? { matchType: next.matchType } : {}),
    home: { ...g.home, name: next.home != null ? next.home : g.home.name }, away: { ...g.away, name: next.away != null ? next.away : g.away.name },
    ground: next.ground != null ? next.ground : g.ground, days, alloc };
}

// Save edits ({ id → next }) and removals (ids) to the season's games. Returns { id → the round each edited game is in now }.
export async function saveGameEdits(store, { season, edits = {}, removals = [], today }) {
  const before = (await seasonGames(store, season.id)).filter(g => !g.removed);
  const byId = new Map(before.map(g => [g.id, g]));
  const gone = new Set(removals);
  const changed = new Map(Object.entries(edits).filter(([id]) => byId.has(id) && !gone.has(id)).map(([id, next]) => [id, editedGame(byId.get(id), next)]));
  if (changed.size) {
    const games = before.filter(g => !gone.has(g.id)).map(g => changed.get(g.id) || g).map(({ roundId, ...g }) => g);
    await saveSeasonAndRounds(store, { season: { id: season.id, name: season.name, ...(season.playhqId ? { playhqId: season.playhqId } : {}) },
      games, groupGames: [], today, source: { type: 'manual' } });
  }
  const now = new Map((await seasonGames(store, season.id)).filter(g => !g.removed).map(g => [g.id, g]));
  const where = {};
  for (const [id, g] of changed) {
    const was = byId.get(id), is = now.get(id);
    const rid = (is && is.roundId) || was.roundId;
    where[id] = rid;
    const { roundId, ...keep } = g;
    // Its umpires (on the new dates) and no change note; and a game moved to another week leaves no copy behind.
    await store.saveGame(rid, { ...(is || {}), ...keep, alloc: g.alloc, changeNote: '', removed: false });
    if (was.roundId && was.roundId !== rid) await store.saveGame(was.roundId, { ...was, removed: true, alloc: {}, changeNote: '' });
  }
  for (const id of gone) {
    const g = byId.get(id);
    if (g) await store.saveGame(g.roundId, { ...g, removed: true, alloc: {}, changeNote: '' });
  }
  const touched = new Set([...Object.values(where), ...[...changed.keys()].map(id => byId.get(id).roundId), ...[...gone].map(id => (byId.get(id) || {}).roundId)].filter(Boolean));
  for (const rid of touched) await recountRound(store, rid);
  return where;
}
