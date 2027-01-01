// The officer's own changes to the games on a board (Edit games): a game's teams or ground, or taking it off. Its date and
// start stay as they are. Not for PlayHQ fixtures, which are changed in PlayHQ. Umpires stay on an edited game. The change is
// the officer's, so no "Ground: … → …" note is left for it.

import { recountRound } from './rounds.js';
import { changeGames } from './safe-save.js';

// The game with `next` applied: { home, away, ground }, any left out unchanged.
export const editedGame = (g, next) => ({ ...g,
  home: { ...g.home, name: next.home != null ? next.home : g.home.name }, away: { ...g.away, name: next.away != null ? next.away : g.away.name },
  ground: next.ground != null ? next.ground : g.ground, changeNote: '' });

// Who is on a game, each once: [{ p, n }].
export const onGame = g => [...new Map(Object.values((g && g.alloc) || {}).flatMap(a => (a || []).filter(Boolean)).map(a => [a.p, a.n || 'Someone'])).entries()].map(([p, n]) => ({ p, n }));
const FIELD = { home: 'the home team', away: 'the away team', ground: 'the ground' };
const valueOf = (g, k) => (k === 'ground' ? g.ground || '' : (g[k] && g[k].name) || '');
const byOf = g => (g.allocBy && g.allocBy.name) || '';

// One game's edit on the copy stored now: only what was changed here, so umpires and everything else stay as someone else may have
// left them since. Changed there too, to something else: said in lines, for the admin to choose. was: what the page showed when editing began.
export function editOnLatest(latest, { next, gone, was }) {
  if (!latest || (latest.removed && !gone)) return was && { lost: true };
  const name = `${latest.grade ? latest.grade + ': ' : ''}${latest.home.name} v ${latest.away.name}`, lines = [];
  if (gone) {
    if (latest.removed) return null;
    const fresh = was ? onGame(latest).filter(a => !was.on.includes(a.p)) : [];
    if (fresh.length) lines.push(`${name}: ${fresh.map(a => a.n).join(' and ')} ${fresh.length === 1 ? 'has' : 'have'} been put on it since. Removing it takes them off.`);
    return { game: { ...latest, removed: true, alloc: {}, changeNote: '' }, lines, by: byOf(latest) };
  }
  const mine = {};
  for (const k of Object.keys(FIELD)) {
    if (next[k] == null || (was && next[k] === was[k])) continue;
    const now = valueOf(latest, k);
    if (now === next[k]) continue;
    if (was && now !== was[k]) lines.push(`${name}: ${FIELD[k]} is now ${now ? `“${now}”` : 'blank'}. You entered ${next[k] ? `“${next[k]}”` : 'nothing'}.`);
    mine[k] = next[k];
  }
  return Object.keys(mine).length ? { game: editedGame(latest, mine), lines } : null;
}

// Save the edits ({ id → next }) and removals (ids) of round `rid`'s games on what is stored now, then bring the round's counts and the
// umpires' game list up to date. was: { id → { home, away, ground, on: [pid] } }, what the page showed. ask(lines, by): go on over someone else's change?
// Returns the names of games that could not be edited, as someone else has taken them off meanwhile.
export async function saveGameEdits(store, { rid, edits = {}, removals = [], was = {}, ask = null }) {
  const gone = new Set(removals), lost = new Set();
  const ids = [...new Set([...Object.keys(edits), ...removals])];
  if (!ids.length) return [];
  let left = null;
  try {
    await changeGames(store, rid, ids, (latest, _all, id) => {
      const r = editOnLatest(latest, { next: edits[id] || {}, gone: gone.has(id), was: was[id] });
      if (r && r.lost) { lost.add(`${was[id].home} v ${was[id].away}`); return null; }
      return r;
    }, ask);
  } catch (e) { if (!e.saved) throw e; left = e; }      // some were saved: the counts follow, then what was left out is said
  await recountRound(store, rid);
  if (left) throw left;
  return [...lost];
}
