// The officer's own changes to the games on a board (Edit games): a game's teams or ground, or taking it off. Its date and
// start stay as they are. Not for PlayHQ fixtures, which are changed in PlayHQ. Umpires stay on an edited game. The change is
// the officer's, so no "Ground: … → …" note is left for it.

import { recountRound } from './rounds.js';

// The game with `next` applied: { home, away, ground }, any left out unchanged.
export const editedGame = (g, next) => ({ ...g,
  home: { ...g.home, name: next.home != null ? next.home : g.home.name }, away: { ...g.away, name: next.away != null ? next.away : g.away.name },
  ground: next.ground != null ? next.ground : g.ground, changeNote: '' });

// Save the edits ({ id → next }) and removals (ids) of round `rid`'s games, then bring the round's counts and the umpires'
// game list up to date.
export async function saveGameEdits(store, { rid, edits = {}, removals = [] }) {
  const gone = new Set(removals);
  const games = await store.listGames(rid);
  const out = games.filter(g => gone.has(g.id) || edits[g.id])
    .map(g => (gone.has(g.id) ? { ...g, removed: true, alloc: {}, changeNote: '' } : editedGame(g, edits[g.id])));
  if (!out.length) return;
  let left = null;
  try { await store.saveGames(rid, out); } catch (e) { if (!e.saved) throw e; left = e; }      // some were saved: the counts follow, then what was left out is said
  await recountRound(store, rid);
  if (left) throw left;
}
