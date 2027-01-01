// Saving onto what is stored now, not onto what the page read earlier. Each save reads the latest copy, puts only the intended change
// on it, and is made by the database only if that copy is still the stored one (migration 0081). Changed in between: it starts again
// from the newer copy, so two people saving at the same moment both keep their change. Anything that can't be checked is not saved.

import { kindOf } from './errors.js';

const TURNS = 5;
export const BUSY = 'Someone else is changing this at the same moment, so yours is not saved yet. What you entered is still here. Try again.';
export const UNSURE = 'What is saved now could not be checked, so nothing was saved. What you entered is still here. Check your connection, then try again.';
const stop = (words, more) => Object.assign(new Error(words), { kind: 'app', ...more });
// Nothing could be read: say that nothing was saved. A refusal (signed out, no access) keeps its own words.
const sure = async (store, read) => { if (store.forgetShared) store.forgetShared();       // the database itself, not an answer from seconds ago
  try { return await read(); } catch (e) { throw ['network', 'unknown', 'unexpected'].includes(kindOf(e)) ? stop(UNSURE, { detail: e.detail || e.message }) : e; } };
/** Goes on, or not, when someone else changed the same thing: shown once for the same change. quiet: the person has chosen, nothing more to say. */
async function agree(lines, said, ask, by) {
  const now = [...new Set(lines.filter(Boolean))], fresh = now.filter(l => !said.has(l));
  if (!fresh.length) return;
  if (ask && !await ask(now, by)) throw stop('', { quiet: true, reload: true });
  now.forEach(l => said.add(l));
}

/**
 * Changes some games of a round. change(latest, all, id) gives { game, lines, by } for each, or null when there is nothing (left) to change.
 * lines: what someone else changed meanwhile that this would undo, asked with ask(lines, by). Returns every game of the round as it is now.
 */
export async function changeGames(store, rid, ids, change, ask = null) {
  if (!store.getGamesToSave) {                                     // one person only (the demo): nothing can come in between
    const all = await store.listGames(rid), out = [], lines = []; let by = '';
    for (const id of ids) { const r = await change(all.find(g => g.id === id) || null, all, id); if (r) { out.push(r.game); lines.push(...(r.lines || [])); by = by || r.by || ''; } }
    await agree(lines, new Set(), ask, by);
    if (out.length) await store.saveGames(rid, out);
    return all.map(g => out.find(x => x.id === g.id) || g);
  }
  const left = new Set(ids), said = new Set(), done = new Map();
  for (let turn = 0; turn < TURNS; turn++) {
    const { games, marks } = await sure(store, () => store.getGamesToSave(rid));
    const next = [], lines = []; let by = '';
    for (const id of [...left]) {
      const r = await change(games.find(g => g.id === id) || null, games, id);
      if (!r) { left.delete(id); continue; }
      next.push(r.game);
      if (r.lines && r.lines.length) { lines.push(...r.lines); by = by || r.by || ''; }
    }
    await agree(lines, said, ask, by);
    const all = () => games.map(g => done.get(g.id) || g);
    if (!next.length) return all();
    let moved = false;
    for (let i = 0; i < next.length; i += 100) {
      const some = next.slice(i, i + 100);
      try { if (!await store.saveGamesSeen(rid, some, marks)) { moved = true; break; } } catch (e) { if (done.size) e.saved = done.size + (e.saved || 0); throw e; }
      for (const g of some) { left.delete(g.id); done.set(g.id, g); }
    }
    if (!moved) return all();
  }
  throw stop(BUSY, done.size ? { saved: done.size } : {});
}

/** Changes the season in use. change(latest) gives the season to save, or null for nothing to save. Returns the season as saved (or as it is). */
export async function changeSeason(store, change) {
  if (!store.getSeasonToSave) { const now = await store.getSeason(), next = await change(now); if (next) await store.saveSeason(next); return next || now; }
  for (let turn = 0; turn < TURNS; turn++) {
    const seen = await sure(store, () => store.getSeasonToSave()), next = await change(seen.season);
    if (!next) return seen.season;
    if (await store.saveSeasonSeen(next, seen)) return next;
  }
  throw stop(BUSY);
}

/** mine, put on what is stored now: only what it changed from was (the copy it was made from) is set or taken off. For a list kept by key. */
export function onto(now, was, mine) {
  const out = { ...(now || {}) }, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of new Set([...Object.keys(was || {}), ...Object.keys(mine || {})])) if (!same((was || {})[k], (mine || {})[k])) { if (mine && k in mine) out[k] = mine[k]; else delete out[k]; }
  return out;
}
/** How many umpires a game of each grade gets, remembered for the next round. was: what the page read; mine: the grades set now. Other grades stay as they
 *  are stored; one that somebody else has set meanwhile is asked about, and kept as theirs if so chosen. */
export async function rememberGrades(store, was, mine) {
  const of = (x, gr) => (x || {})[gr] ?? 0; let keep = null, asked = '';
  await store.saveSettings(async now => {
    const cur = now.slotsByGrade || {}, clash = Object.keys(mine).filter(gr => of(cur, gr) !== of(was, gr) && of(cur, gr) !== mine[gr]), key = JSON.stringify(clash.map(gr => [gr, cur[gr]]));
    if (clash.length && key !== asked) { asked = key; keep = store.onConflict && !await store.onConflict({ kind: 'grades', by: '', lines: clash.map(gr => `${gr}: someone else set ${of(cur, gr)} ${of(cur, gr) === 1 ? 'umpire' : 'umpires'} a game for the next rounds; you have ${mine[gr]}.`) }) ? new Set(clash) : null; }
    return { slotsByGrade: { ...cur, ...Object.fromEntries(Object.entries(mine).filter(([gr]) => !(keep && keep.has(gr)))) } };
  });
}

/**
 * One record with many fields (a member, someone's answers, the settings). read(): what is stored now and which copy it is. build(now): { next, lines },
 * what to save on top of it and what someone else changed meanwhile that this would undo; next null: nothing to save. save(next, now): false when
 * it is not that copy any more, and then it starts again from the newer one. Returns what was saved.
 */
export async function changeRecord(store, { read, build, save, ask = null }) {
  const said = new Set();
  for (let turn = 0; turn < TURNS; turn++) {
    const now = await sure(store, read), { next, lines = [] } = await build(now);
    await agree(lines, said, ask, '');
    if (!next || await save(next, now)) return next;
  }
  throw stop(BUSY);
}
