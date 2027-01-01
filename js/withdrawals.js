// An umpire who answers "Not available" after a round has been published has to be taken off the
// games they were given, and the appointments officer has to hear about it.
//
// The umpire's own app cannot edit rounds (only officers can), so saving their availability records
// a *withdrawal* and queues an email to the address in Settings. The officer's app applies it the
// next time the Allocate page opens: the slots go back to empty and the game carries a note.

import { compLabel, fmtDay, gradeShort, summarise, publishedAllocFor, firstGroup, gameCount } from './logic.js';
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
    await queueEmail(store, w).catch(e => console.warn('pull-out email', e));                          // the board shows the pull-out with or without it
    return w;
  } catch (e) {
    console.error('could not record the withdrawal', e);
    return { games: [], ...(w || {}), untold: true };
  }
}

async function queueEmail(store, w) {
  const org = store.org || {};
  if (!(org.notifyEmail || org.alerts) || !store.queueMail) return;       // alerts: there is an address, which this person does not see
  const lines = w.games.map(g => `  • ${fmtDay(g.date)} — ${compLabel(g.comp)} — ${g.label}`);
  await store.queueMail({
    to: org.notifyEmail || '',
    orgId: org.id,
    createdAt: new Date().toISOString(),
    message: {
      subject: `${w.name} is no longer available (${gameCount(w.games)} allocated game${gameCount(w.games) === 1 ? '' : 's'})`,
      text: `${w.name} (${w.email}) has changed their availability to "Not available" for games they were already allocated to:\n\n`
        + `${lines.join('\n')}\n\nThese slots are now unallocated. Open the app to fill them.\n`,
    },
  });
}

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
