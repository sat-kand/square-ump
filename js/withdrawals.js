// An umpire who answers "Not available" after a round has been published has to be taken off the
// games they were given, and the appointments officer has to hear about it.
//
// The umpire's own app cannot edit rounds (only officers can), so saving their availability records
// a *withdrawal*. The officer's app applies it the next time the Allocate page opens: the slots go back to
// empty and the game carries a note. Where the owner has switched it on, the database also emails the address in
// Settings (migration 0083, docs/PULL-OUT-EMAIL.md): the app neither writes nor promises that email.

import { compLabel, fmtDay, gradeShort, summarise, publishedAllocFor, firstGroup, gameCount, isReadOnly } from './logic.js';
import { addDays } from './rounds.js';
import { todayLocal } from './ui.js';
import { kindOf } from './errors.js';

const dateOf = key => key.slice(key.indexOf(':') + 1);
const compOf = key => key.slice(0, key.indexOf(':'));

// Dates this umpire has just turned to "Not available" (or cleared) after saying they could do them.
export function turnedDown(before = {}, after = {}) {
  return Object.keys({ ...before, ...after })
    .filter(k => before[k] === 'yes' && after[k] !== 'yes')
    .map(k => ({ comp: compOf(k), date: dateOf(k) }));
}

// The published games this umpire is allocated to on those dates.
export async function affectedGames(store, { umpire, dropped, today = todayLocal() }) {
  if (!dropped.length) return [];
  const rounds = (await store.listRounds()).filter(r => r.published && (r.end || '') >= today);
  const out = [];
  for (const r of rounds) {
    const wanted = dropped.filter(d => (r.comp || firstGroup()) === d.comp && (r.dates || []).includes(d.date));
    if (!wanted.length) continue;
    for (const g of await store.listGames(r.id)) {
      if (g.removed) continue;
      for (const { date } of wanted) {
        if (publishedAllocFor(r, g, date).some(a => a && a.p === umpire.pid)) {          // a game they were given
          out.push({ roundId: r.id, gameId: g.id, date, comp: r.comp || firstGroup(),
            label: `${gradeShort(g.grade)}: ${g.home.name} v ${g.away.name}` });
        }
      }
    }
  }
  return out;
}

export const UNTOLD = 'Your answer is saved, but the association could not be told that you pulled out of a game. Please contact them.';
// What the umpire is told once it is saved: where the association sees it, never that somebody has (an officer may not open the app before the
// game, and an email may not arrive). A game within two days: to speak to somebody as well.
export const TOLD = (org, w, today = todayLocal()) => `${(org && org.name) || 'Your association'} will see on its Allocate page that you pulled out.`
  + (w.games.some(g => g.date <= addDays(today, 2)) ? ' The game is close, so please contact your Appointments Officer yourself as well.' : '');
// Called when an umpire saves their availability. Returns the withdrawal, or null when nothing published
// is affected (the usual case). Never throws: a failure here must not lose the umpire's own save. But it is not kept quiet either:
// `untold` says the association does not know, so the person is asked to tell it (UNTOLD).
// `also` adds days they turned down that were not a 'yes' before, such as a game they chose as a player umpire.
export async function recordWithdrawal(store, { umpire, before, after, also = [], today = todayLocal() }) {
  let w = null;
  try {
    const seen = new Set();
    const dropped = [...turnedDown(before, after), ...also].filter(d => d.date >= today && !seen.has(d.comp + d.date) && seen.add(d.comp + d.date));
    if (!dropped.length) return null;
    const games = await affectedGames(store, { umpire, dropped, today });
    if (!games.length) return null;
    w = {
      id: `w-${umpire.pid}-${Date.now().toString(36)}`,
      email: umpire.email, name: umpire.name, pid: umpire.pid,
      games, handled: false, createdAt: new Date().toISOString(),
    };
    try { await store.saveWithdrawal(w); }
    catch (e) {
      if (!['network', 'unknown'].includes(kindOf(e))) throw e;
      await store.saveWithdrawal(w).catch(again => { if (again.code !== '23505' && again.kind !== 'nothing') throw again; });      // asked once more; there already: the first one got through
    }
    return w;
  } catch (e) {
    console.error('could not record the withdrawal', e);
    return { games: [], ...(w || {}), untold: true };
  }
}

// While the association's invoice is unpaid no answer can be saved, so the database does the whole of it in one go (pull_out, migration 0090): the pull-out, the place on the
// board and "Not available" for that day. Pressed twice, or asked again after a lost answer, it is still one. Returns the games and when; throws when it was not done.
export async function pullOutOnly(store, games) {
  const list = games.map(({ gameId, date }) => ({ gameId, date }));
  try { return await store.pullOut(list); } catch (e) { if (!['network', 'unknown'].includes(kindOf(e))) throw e; return store.pullOut(list); }
}
// The same from My Availability, where days are answered and not games: of what changed, only the published games on days that are no longer "Available" can go.
export async function pullOutsIn(store, { umpire, before, after, today = todayLocal() }) {
  const games = await affectedGames(store, { umpire, dropped: turnedDown(before, after).filter(d => d.date >= today), today });
  return games.length ? pullOutOnly(store, games) : null;
}
export const pulledOut = w => { const n = new Set(w.games.map(g => g.roundId + '|' + g.gameId)).size; return `${n} game${n === 1 ? '' : 's'}`; };      // a two-day game is one game
export const ONLY_PULL_OUTS = org => `${(org && org.name) || 'This association'} is read-only at the moment, so answers can’t be saved. You can still pull out of a published game.`;

// Officer side: free the slots of every withdrawal not yet handled, then return the ones the officer
// has not dismissed, so the banner survives a reload until they have seen it.
//
// A pull-out stands: the umpire is never put back automatically, even if they say Available again
// or choose the game again. The officer decides, and nothing reaches umpires until they publish.
export async function applyWithdrawals(store) {
  const all = await store.listWithdrawals();
  // The umpire's own app writes these, so anything that is not a list of games is left out.
  for (const w of all) w.games = (Array.isArray(w.games) ? w.games : []).filter(g => g && typeof g.roundId === 'string' && typeof g.gameId === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(g.date));
  // Older records only kept a count of what was freed: treat each of their games as freed.
  for (const w of all) if (w.handled && (w.freed || 0) > 0 && !w.games.some(g => 'freed' in g)) w.games.forEach(g => { g.freed = true; });
  // Nothing can be saved: what is new is only shown, and goes on the board once the association is open again.
  if (isReadOnly(store.org)) {
    const names = all.some(w => !w.handled) ? new Map((await store.listUmpires()).map(u => [u.pid, u.name])) : new Map();
    return active(all.map(w => (w.handled ? w : { ...w, name: names.get(w.pid) || w.email, dismissed: false, games: w.games.map(g => ({ ...g, freed: true, restored: false, refilled: false })) })));
  }
  const open = all.filter(w => !w.handled || w.games.some(g => g.freed && !g.restored && !g.refilled));
  if (!open.length) return active(all);
  // Who it is comes from the members list and each game's name from the game: the rest of a new pull-out is only what
  // was sent, so nothing in it can say a place was freed or that the officer has already dealt with it.
  const names = new Map((await store.listUmpires()).map(u => [u.pid, u.name]));
  for (const w of open) if (!w.handled) {
    w.name = names.get(w.pid) || w.email;
    delete w.dismissed;
    for (const ref of w.games) { delete ref.freed; delete ref.refilled; delete ref.restored; }
  }
  for (const w of open) {
    const was = JSON.stringify([w.handled, w.freed, w.games]);
    let failed = false;                        // a round that could not be changed (locked, say) is tried again next time
    const byRound = new Map();
    for (const ref of w.games) {
      if (!byRound.has(ref.roundId)) byRound.set(ref.roundId, []);
      byRound.get(ref.roundId).push(ref);
    }
    for (const [roundId, refs] of byRound) try {
      // As it is now, not as this page read it a while ago: someone put on a game since would be missed, and the pull-out put away for good.
      const games = await (store.refetch ? store.refetch('listGames', roundId) : store.listGames(roundId));
      let touched = false, freedNow = false;
      for (const ref of refs) {
        if (ref.restored || ref.refilled) continue;
        const game = games.find(x => x.id === ref.gameId);
        const slots = game && ((game.alloc || {})[ref.date] || []);
        if (!w.handled) {
          if (!slots || !slots.some(a => a && a.p === w.pid)) continue;
          game.alloc[ref.date] = slots.map(a => (a && a.p === w.pid ? null : a));
          game.changeNote = `${w.name} is no longer available on ${fmtDay(ref.date)}`;
          ref.label = `${gradeShort(game.grade)}: ${(game.home || {}).name || ''} v ${(game.away || {}).name || ''}`;
          ref.freed = true;
          touched = true; freedNow = true;
          continue;
        }
        if (ref.freed && game) {
          // The officer has filled the place, or the note about them is gone: nothing left to flag.
          const n = Math.max(game.slots || 0, 1);
          const full = Array.from({ length: n }, (_, k) => slots[k]).every(Boolean);
          if (full || !(game.changeNote || '').startsWith(`${w.name} is no longer available`)) {
            ref.refilled = true;
            if (full && (game.changeNote || '').startsWith(`${w.name} is no longer available`)) { game.changeNote = ''; touched = true; }
          }
          continue;
        }
      }
      if (touched) {
        for (const g of games) if (refs.some(r => r.gameId === g.id)) await store.saveGame(roundId, g);
        // A place freed on a board that was already saved or published is a change nobody has reviewed: the board goes back to
        // "Save for review" and then Re-publish, like any other edit. (The officer filling the place again is their own change.)
        const rd = freedNow && store.getRound ? await store.getRound(roundId) : null;
        const wasSaved = !!(rd && (rd.savedAt || rd.draftSavedAt || rd.publishedAt));
        await store.saveRound({ id: roundId, ...summarise(games), changedAt: new Date().toISOString(), ...(wasSaved ? { needsSave: true } : {}) });
      }
    } catch (e) {
      console.error('could not free a place', e);
      failed = true;
      if (!w.handled) for (const ref of refs) delete ref.freed;
    }
    if (!w.handled && !failed) { w.handled = true; w.handledAt = new Date().toISOString(); }
    w.freed = w.games.filter(g => g.freed && !g.restored && !g.refilled).length;
    if (JSON.stringify([w.handled, w.freed, w.games]) === was) continue;      // looked at again, and nothing to write down: a save would make every page read everything again
    try { await store.saveWithdrawal(w); } catch (e) { console.error('could not save the pull-out', e); }
  }
  return active(all);
}

// What the banner lists: games still pulled out of, for withdrawals the officer has not dismissed.
const active = all => all
  .filter(w => !w.dismissed && (w.games || []).some(g => g.freed && !g.restored && !g.refilled))
  .map(w => ({ ...w, shown: w.games.filter(g => g.freed && !g.restored && !g.refilled) }))
  .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

// The officer has read the banner.
export async function dismissWithdrawals(store, list) {
  for (const { shown, ...w } of list) await store.saveWithdrawal({ ...w, dismissed: true });
}
