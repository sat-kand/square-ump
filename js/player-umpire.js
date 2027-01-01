// Player umpires: a member who chooses the games they want to umpire (any round, grade or fixture),
// instead of, or as well as, giving their availability for the officer to allocate.
//
// The member's choices are saved with their availability (`picks`). Members cannot write to the rounds
// themselves (only officers can), so the officer's app puts each choice on the Assign board the next time
// it opens: the game is turned on (so its grade shows as selected for that round) and the member's name
// is filled in, marked as a player umpire. What has been put on the board is remembered in the officer's
// settings (`puApplied`), so a choice is added once, a withdrawn choice is taken off again, and if the
// officer swaps the player umpire for someone else, that change stands.

import { fmtDay, gradeShort, summarise, compKeyOf, COMPS } from './logic.js';
import { gamesFromSections, saveHandGames } from './own-fixtures.js';
import { seasonGames } from './rounds.js';
import { onto } from './safe-save.js';

// The groups whose games player umpires may choose: the association's choice (org.playerUmpire.groups);
// none until it has ticked some.
export const PLAYER_UMPIRE_COMPS = [];
// A feature the platform owner switches on per association.
export const hasFlag = (org, key) => !!(org && org.flags && org.flags[key]);
export const playerUmpireAllowed = org => hasFlag(org, 'player_umpire');
export function setPlayerUmpireGroups(org, groupKeys) {
  const wanted = (playerUmpireAllowed(org) && org.playerUmpire && Array.isArray(org.playerUmpire.groups) && org.playerUmpire.groups.length)
    ? org.playerUmpire.groups : [];
  PLAYER_UMPIRE_COMPS.splice(0, PLAYER_UMPIRE_COMPS.length, ...wanted.filter(k => groupKeys.includes(k)));
}

// A choice keeps only real days (YYYY-MM-DD) and needs a game: a day with no date, left from a fixture that had no day 2 yet,
// would show as "Invalid Date" and could never match a day on the board.
export const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
export const cleanPicks = picks => (picks || []).filter(p => p && p.gameId).map(p => ({ ...p, dates: (p.dates || []).filter(validDay) })).filter(p => p.dates.length);

export const pickKey = (roundId, gameId, date) => `${roundId}|${gameId}|${date}`;

// A game a player umpire added themselves (not on any board yet when they chose it) is kept with their choice as `custom`.
// The officer's app puts it on the board as a game added manually (puGames: its id → the round it landed in), and an
// officer can map it to a game already on the board (puMap: its id → that game and round).
export const isAddedGame = p => !!(p && p.custom);
export function resolvePick(p, settings) {
  const map = ((settings && settings.puMap) || {})[p.gameId];
  if (map) return { ...p, gameId: map.gameId, roundId: map.roundId };
  if (!p.roundId) { const rid = ((settings && settings.puGames) || {})[p.gameId]; if (rid) return { ...p, roundId: rid }; }
  return p;
}
const splitKey = k => { const [roundId, gameId, date] = k.split('|'); return { roundId, gameId, date }; };

// The board games a member's saved choices stand for, as keys. The Player umpire tick box only shows or
// hides that part of their page; a game is given back by removing it and saving.
export function wantedKeys(avail, today, settings = null) {
  if (!avail) return [];
  return (avail.picks || []).filter(p => PLAYER_UMPIRE_COMPS.includes(p.comp)).map(p => resolvePick(p, settings)).filter(p => p.roundId)
    .flatMap(p => (p.dates || []).filter(d => d >= today).map(d => pickKey(p.roundId, p.gameId, d)));
}

// The member's own app writes an added game, and the officer's app saves it with the officer's rights, so it is only
// taken as a new game of its own: an id of the kind that app gives (never one a stored game has), and in a grade that
// is already in a group, that group (a choice never moves a grade), which has to be open to player umpires.
// `fresh`: [{ p, u }] not yet on a board; `stored`: the season's games. Returns what to add (`place`), and `known`:
// ids already on a board for that member, whose note of it was lost.
export function addedToPlace(fresh, stored, org, open = PLAYER_UMPIRE_COMPS) {
  const byId = new Map(stored.map(g => [g.id, g]));
  const groups = new Map(), place = [], known = {};
  for (const { p, u } of fresh) {
    const old = byId.get(p.gameId);
    if (old) { if (old.addedBy && old.addedBy.email === u.email) known[p.gameId] = old.roundId; continue; }
    const grade = p.custom.grade;
    const have = stored.find(g => g.grade === grade && !g.removed);
    const set = Object.hasOwn((org && org.gradeGroups) || {}, grade) ? org.gradeGroups[grade] : '';
    const group = groups.get(grade) || (COMPS.some(c => c.key === set) ? set : have ? compKeyOf(have) : p.comp);
    if (!open.includes(group)) continue;
    groups.set(grade, group);
    place.push({ p, u, group, comp: have && have.comp });
  }
  return { place, known };
}

// Officer side: games player umpires added themselves go on the boards as games added manually, each once.
// Returns the settings with puGames brought up to date (saved here when something was added).
async function addPlayerUmpireGames(store, { season, availList, umpires, settings, today }) {
  const done = { ...((settings && settings.puGames) || {}) }, mapped = (settings && settings.puMap) || {};
  const byEmail = new Map(umpires.map(u => [u.email, u]));
  const fresh = [];
  for (const a of availList) {
    const u = byEmail.get(a.email);
    if (!u) continue;
    for (const p of cleanPicks(a.picks)) {
      if (!isAddedGame(p) || done[p.gameId] || mapped[p.gameId] || !PLAYER_UMPIRE_COMPS.includes(p.comp)) continue;
      const { grade, days } = p.custom;
      if (!/^pu-[a-z0-9]+$/i.test(p.gameId) || typeof grade !== 'string' || !grade || !Array.isArray(days)) continue;      // not one the app made
      if (!days.some(d => d && validDay(d.date) && d.date >= today) || fresh.some(f => f.p.gameId === p.gameId)) continue;
      fresh.push({ p, u });
    }
  }
  if (!fresh.length) return settings;
  const { place, known } = addedToPlace(fresh, await seasonGames(store, season.id), store.org);
  Object.assign(done, known);
  if (!place.length) {
    if (!Object.keys(known).length) return settings;
    await store.saveSettings(now => ({ puGames: { ...now.puGames, ...done } }));
    return { ...(settings || {}), puGames: done };
  }
  const sections = place.map(({ p, group }) => ({ group, grade: p.custom.grade, round: p.custom.round || '', twoDay: p.custom.days.length > 1,
    day1: p.custom.days[0].date, day2: (p.custom.days[1] || {}).date, time: p.custom.days[0].time, games: [{ home: p.custom.home, away: p.custom.away, ground: p.custom.ground }] }));
  const games = gamesFromSections(sections, store.org).map((g, i) => {
    const { p, u, comp } = place[i];
    return { ...g, ...(comp && !((store.org || {}).gradeComps || {})[g.grade] ? { comp } : {}), id: p.gameId, matchType: p.custom.matchType || g.matchType, addedBy: { name: u.name, email: u.email, at: p.at || new Date().toISOString() } };
  });
  await saveHandGames(store, games, sections, { season: { id: season.id, name: season.name, ...(season.playhqId ? { playhqId: season.playhqId } : {}), same: true }, today });
  const rounds = new Map((await seasonGames(store, season.id)).map(g => [g.id, g.roundId]));
  for (const g of games) if (rounds.get(g.id)) done[g.id] = rounds.get(g.id);
  await store.saveSettings(now => ({ puGames: { ...now.puGames, ...done } }));
  return { ...(settings || {}), puGames: done };
}

// Officer side: bring the board in line with every member's choices. Returns what changed.
export async function applyPlayerUmpires(store, { today, enabled = true }) {
  if (!enabled) return { added: [], removed: [], blocked: [] };          // switched off in Settings: leave the boards as they are
  const season = await store.getSeason();
  if (!season) return { added: [], removed: [], blocked: [] };
  const [availList, umpires, settings0] = await Promise.all([store.listAvailability(season.id), store.listUmpires(), store.getSettings()]);
  let settings = settings0;
  try { settings = await addPlayerUmpireGames(store, { season, availList, umpires, settings, today }); } catch (e) { console.error('games added by player umpires', e); }
  const byEmail = new Map(umpires.map(u => [u.email, u]));
  const applied = { ...((settings && settings.puApplied) || {}) };
  const appliedAt = { ...((settings && settings.puAppliedAt) || {}) };       // when each member's choices were last put on the boards
  const stamp = new Date().toISOString();
  const seen = {};

  // What to add and take off, grouped by round so each round's games are read once.
  const work = new Map();
  const job = rid => { if (!work.has(rid)) work.set(rid, []); return work.get(rid); };
  const emails = new Set([...availList.map(a => a.email), ...Object.keys(applied)]);
  const nextApplied = {};
  for (const email of emails) {
    const a = availList.find(x => x.email === email);
    const u = byEmail.get(email);
    const want = new Set(u ? wantedKeys(a, today, settings) : []);
    const had = new Set(applied[email] || []);
    // When they chose it: a game they pulled out of is only kept off the board for a choice made before they pulled out.
    const chosenAt = k => { const { gameId, date } = splitKey(k); const pk = cleanPicks(a && a.picks).map(x => resolvePick(x, settings)).find(x => x.gameId === gameId && x.dates.includes(date)); const at = (pk && pk.at) || (a && a.updatedAt) || '';
      return at > stamp ? '' : at;      // the member's device writes this: a time still to come never counts as a new choice
    };
    // A choice they changed since it was last put on the board is tried again, even for a game already ticked off before
    // (the place may have been emptied since). Not repeated for an old choice, so an officer who clears a place stays cleared.
    for (const k of want) {
      const fresh = had.has(k) && chosenAt(k) > (appliedAt[email] || '');
      if (!had.has(k) || fresh) { job(splitKey(k).roundId).push({ op: 'add', key: k, email, u, at: chosenAt(k), had: had.has(k) }); if (fresh) seen[email] = stamp; }
    }
    for (const k of had) if (!want.has(k) && splitKey(k).date >= today) job(splitKey(k).roundId).push({ op: 'remove', key: k, email, u });
    nextApplied[email] = [...want];
  }
  if (!work.size) return { added: [], removed: [], blocked: [] };

  // A game they pulled out of after it was published is never handed back to them automatically.
  const pulled = new Map();
  for (const w of (store.listWithdrawals ? await store.listWithdrawals() : []))
    for (const r of w.games || []) { const k = `${w.email}|${r.gameId}|${r.date}`; if (!pulled.has(k) || (w.createdAt || '') > pulled.get(k)) pulled.set(k, w.createdAt || ''); }

  const added = [], removed = [], blocked = [];
  for (const [roundId, items] of work) {
    const games = await store.listGames(roundId);
    const touched = new Set();
    for (const it of items) {
      const { gameId, date } = splitKey(it.key);
      const g = games.find(x => x.id === gameId);
      if (!g || g.removed || !g.days.some(d => d.date === date)) {                // not on a board (yet): try again next time
        if (it.op === 'add') nextApplied[it.email] = (nextApplied[it.email] || []).filter(k => k !== it.key);
        continue;
      }
      const pid = it.u ? it.u.pid : null;
      const slots = [...((g.alloc || {})[date] || [])];
      const label = `${gradeShort(g.grade)}: ${g.home.name} v ${g.away.name}`;
      if (it.op === 'remove') {
        const i = slots.findIndex(x => x && x.p === pid && x.pu);
        if (i >= 0) {
          slots[i] = null;
          g.alloc = { ...(g.alloc || {}), [date]: slots };
          removed.push({ name: it.u.name, roundId, label, date });
        }
        // Their place may already be empty (they pulled out with "I can't do this"). Either way the
        // game is no longer a player umpire game, and one that was only on for them goes off the board.
        const anyone = Object.values(g.alloc || {}).some(arr => (arr || []).some(Boolean));
        if (i >= 0 || g.puGame || (g.puOnly && !anyone)) {
          g.puGame = false;
          if (g.puOnly && !anyone) { g.slots = 0; g.puOnly = false; }
          touched.add(g.id);
        }
        continue;
      }
      if (slots.some(x => x && x.p === pid)) continue;                                // already there
      // The game's own group has to be open to player umpires: the group named in their choice is only what their device sent.
      if (!PLAYER_UMPIRE_COMPS.includes(compKeyOf(g))) { if (!it.had) nextApplied[it.email] = (nextApplied[it.email] || []).filter(k => k !== it.key); continue; }
      // Pulled out of it, and not chosen again since: the officer decides. Choosing it again is a new request, so they go back on.
      const pulledAt = pulled.get(`${it.email}|${gameId}|${date}`);
      if (pulledAt !== undefined && !(pulledAt && it.at && it.at > pulledAt)) continue;
      // A regular umpire is already on it (saved or published): the player umpire is not added as another, and not remembered
      // as added, so they are put in if that place is ever emptied. The board shows a warning meanwhile.
      if (slots.some(x => x && !x.pu)) { nextApplied[it.email] = (nextApplied[it.email] || []).filter(k => k !== it.key); continue; }
      let n = Math.max(g.slots || 0, 1);
      let i = Array.from({ length: n }, (_, j) => j).find(j => !slots[j]);
      if (i === undefined && n < 2) { n = 2; i = 1; }
      if (i === undefined) {
        g.changeNote = `${it.u.name} asked to umpire this on ${fmtDay(date)} as a player umpire, but both places are taken`;
        touched.add(g.id);
        blocked.push({ name: it.u.name, roundId, label, date });
        continue;
      }
      slots[i] = { p: pid, n: it.u.name, pu: true };
      // Turns this one game on. If its grade was not selected, only this game shows (`puOnly`), and the
      // grade itself stays unselected until the officer ticks it in Select grades.
      if (!(g.slots || 0)) g.puOnly = true;
      g.puGame = true;                                                                 // stays on even if its grade is later unticked
      g.slots = n;
      g.alloc = { ...(g.alloc || {}), [date]: slots };
      touched.add(g.id);
      added.push({ name: it.u.name, roundId, label, date });
    }
    if (touched.size) {
      for (const g of games) if (touched.has(g.id)) await store.saveGame(roundId, g);
      // A board that was already saved or published has changed by itself: it goes back to "Save for review" and follows the
      // usual way (save, then publish again), instead of looking finished.
      const changed = added.some(a => a.roundId === roundId) || removed.some(a => a.roundId === roundId);
      const rd = changed && store.getRound ? await store.getRound(roundId) : null;
      const wasSaved = !!(rd && (rd.savedAt || rd.draftSavedAt || rd.publishedAt));
      await store.saveRound({ id: roundId, ...summarise(games), changedAt: new Date().toISOString(), ...(wasSaved ? { needsSave: true } : {}) });
    }
  }
  for (const e of Object.keys(nextApplied)) appliedAt[e] = seen[e] || appliedAt[e] || stamp;
  // Saved only when something changed: a save empties the copies held in memory, so saving the same again on every open
  // of a board (a choice still waiting for its place, say) would make every page read everything from the database again.
  const same = (a, b) => JSON.stringify(Object.keys(a).sort().map(k => [k, [].concat(a[k]).sort()])) === JSON.stringify(Object.keys(b).sort().map(k => [k, [].concat(b[k]).sort()]));
  if (!same(nextApplied, (settings && settings.puApplied) || {}) || !same(appliedAt, (settings && settings.puAppliedAt) || {}))
    await store.saveSettings(now => ({ puApplied: onto(now.puApplied, settings && settings.puApplied, nextApplied), puAppliedAt: onto(now.puAppliedAt, settings && settings.puAppliedAt, appliedAt) }));
  return { added, removed, blocked };
}

// Who chose which game, day by day, for the Assign board. `claimOf(pid, date, comp)` gives the game id a player
// umpire chose for that day; `pickOf` gives the whole choice. A choice comes before their date answers: on
// that day they are only put in the game they chose. Nothing is claimed while player umpiring is off.
export function claimsFrom(availList, umpires, enabled = true, settings = null) {
  const byDay = new Map();
  if (enabled) {
    const pidOf = new Map(umpires.map(u => [u.email, u.pid]));
    for (const a of availList || []) {
      const pid = pidOf.get(a.email);
      if (!pid) continue;
      for (const p of cleanPicks(a.picks).map(x => resolvePick(x, settings))) {
        if (!PLAYER_UMPIRE_COMPS.includes(p.comp)) continue;
        for (const d of p.dates || []) byDay.set(`${pid}|${p.comp}|${d}`, p);
      }
    }
  }
  // Only within the competition they chose in: in any other competition they are a full umpire as usual.
  const pickOf = (pid, date, comp) => byDay.get(`${pid}|${comp}|${date}`) || null;
  // Every game someone has chosen right now: what decides whether a game is a player umpire game.
  const chosenGames = new Set([...byDay.values()].map(p => p.gameId));
  return { pickOf, chosenGames, claimOf: (pid, date, comp) => { const p = pickOf(pid, date, comp); return p ? p.gameId : null; } };
}
