// Fixtures an association brings in itself, when it does not sync with PlayHQ (or alongside it): PlayHQ's fixture
// report uploaded on Allocate, and games added manually. Both are saved exactly as a PlayHQ sync saves them
// (saveSeasonAndRounds), so rounds, the umpires' dates, notices and allocations behave the same way.

import { changeNotes } from './fixtures.js';
import { saveSeasonAndRounds } from './rounds.js';
import { COMPS } from './logic.js';
import { applyOrg } from './org-setup.js';

// The same id PlayHQ's connection gives a season ("Summer 2026/27" -> "summer-2026-27"), so the two meet.
export const seasonIdOf = name => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'season';
const lastDay = g => g.days[g.days.length - 1].date;
const norm = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const sameTeamsDay = (a, b) => norm(a.home.name) === norm(b.home.name) && norm(a.away.name) === norm(b.away.name) && a.days[0].date === b.days[0].date;
const sameGame = (a, b) => norm(a.grade) === norm(b.grade) && sameTeamsDay(a, b);

// A round as PlayHQ names it: 8, Round-8, R8, rd 8 and Round 8 are all "Round 8". Finals and other names keep their words.
export function roundName(name) {
  const t = String(name || '').trim().replace(/\s+/g, ' ');
  const m = /^(?:r(?:ou?nd)?|rd)?[\s.\-_#]*(\d+)$/i.exec(t);
  return m ? `Round ${+m[1]}` : t;
}

// A game added manually and the file's copy of it: the same teams on the same day, whatever the round is called. When the
// grade is named differently, they only meet if the officer accepted the file's name (skipNames holds the ones kept as typed).
export const nameKey = (kind, name) => `${kind}:${norm(name)}`;
const sameButNames = (m, f, skip) => sameTeamsDay(m, f)
  && (norm(m.grade) === norm(f.grade) || !skip.has(nameKey('g', m.grade)));

// The season's games as stored, each with the round it is in (round ids), from one read.
export async function seasonGames(store, seasonId) {
  const rounds = (await store.listRounds()).filter(r => r.season && r.season.id === seasonId);
  if (!rounds.length) return [];
  const by = await store.gamesByRound(rounds.map(r => r.id));          // the real store takes round ids
  const ids = new Set(rounds.map(r => r.id));
  return [...by].filter(([rid]) => ids.has(rid)).flatMap(([rid, gs]) => gs.map(g => ({ ...g, roundId: rid })));
}

// The season an upload goes into: the one already here when the report is for it (by name, as PlayHQ's connection
// names it, or a season started in Add dates before the fixtures were out), else a new one.
export function uploadSeason(stored, name) {
  const id = seasonIdOf(name);
  if (stored && (stored.id === id || stored.playhqId === id || seasonIdOf(stored.name) === id || (stored.manual && !stored.playhqId) || !name)) {
    return { id: stored.id, name: stored.name || name, ...(stored.playhqId ? { playhqId: stored.playhqId } : {}), same: true };
  }
  return { id, name: name || 'Season', same: false };
}

// What an upload would change, without saving anything. existing: the season's games as stored (seasonGames).
// keepMissing: games here that are not in the file stay as they are (a club's report has only that club's games);
// otherwise they are removed (noted "No longer in the fixture list"), like a PlayHQ sync does. Games already played are
// used for the umpires' date list only: past rounds are not touched.
export function planUpload(report, existing, today, { keepMissing = true, skipNames = new Set() } = {}) {
  const byId = new Map(existing.map(g => [g.id, g]));
  const inFile = new Set(report.games.map(g => g.id));
  const handMade = existing.filter(g => g.manual && !g.removed);
  const added = [], changed = [], replaced = [], replacedIds = new Set();
  const upcomingByComp = {};
  const nameMatches = [];                                                  // hand names the file spells differently
  const noteName = (from, to) => { if (norm(from) !== norm(to) && !nameMatches.some(x => norm(x.from) === norm(from) && x.to === to)) nameMatches.push({ kind: 'grade', from, to, skipped: skipNames.has(nameKey('g', from)) }); };
  const games = report.games.map(f => {
    const old = byId.get(f.id);
    if (lastDay(f) < today) return old ? { ...f, address: old.address || f.address, lat: old.lat ?? f.lat, lng: old.lng ?? f.lng } : f;
    upcomingByComp[f.comp] = (upcomingByComp[f.comp] || 0) + 1;
    if (old) {
      const g = { ...f, address: f.address || old.address || '', lat: f.lat ?? old.lat ?? null, lng: f.lng ?? old.lng ?? null };
      if (old.removed) { added.push(g); return g; }           // taken off the board earlier (Edit games, or gone from a list): it comes back
      const notes = changeNotes(old, g);
      if (notes.length) changed.push({ game: g, notes });
      return g;
    }
    for (const m of handMade) if (!replacedIds.has(m.id) && sameTeamsDay(m, f)) noteName(m.grade, f.grade);
    const mine = handMade.find(m => !replacedIds.has(m.id) && sameButNames(m, f, skipNames));
    if (mine) {
      replacedIds.add(mine.id); replaced.push({ game: f, was: mine });
      return { ...f, slots: mine.slots, alloc: mine.alloc || {} };       // the umpires on the game added manually stay on
    }
    added.push(f);
    return f;
  });
  const live = g => !g.removed && !inFile.has(g.id);
  const missing = existing.filter(g => live(g) && !g.manual && lastDay(g) >= today);
  const strip = list => list.map(({ roundId, ...g }) => g);
  const current = strip([
    ...handMade.filter(g => !replacedIds.has(g.id) && !inFile.has(g.id)),      // games added manually are never flagged
    ...(keepMissing ? missing : []),
  ]);
  const past = strip(existing.filter(g => live(g) && !g.manual && lastDay(g) < today));   // their dates stay in the list
  const keep = [...current, ...past];
    const upcoming = Object.values(upcomingByComp).reduce((a, b) => a + b, 0);
  // groupGames: what the groups are set from. Not the earlier games no longer in any fixture, or their old
  // competitions would come back as groups.
  return { games: [...games, ...keep], groupGames: [...games, ...current], upcoming, upcomingByComp, added, changed, replaced, missing, nameMatches, errors: report.errors };
}

// Grades go into the groups chosen for their competition (compGroups: competition name -> group key); a grade already
// in a group keeps it unless its competition was given another one here.
async function placeGrades(store, games, compGroups) {
  const org = store.org;
  if (!org || !store.saveOrg || !compGroups || !Object.keys(compGroups).length) return;
  const gradeGroups = { ...(org.gradeGroups || {}) }, gradeComps = { ...(org.gradeComps || {}) };
  let changed = false;
  for (const g of games) {
    const key = compGroups[g.comp];
    if (!key || !COMPS.some(c => c.key === key)) continue;
    if (gradeGroups[g.grade] !== key || gradeComps[g.grade] !== g.comp) { gradeGroups[g.grade] = key; gradeComps[g.grade] = g.comp; changed = true; }
  }
  if (!changed) return;
  await store.saveOrg({ gradeGroups, gradeComps, updatedAt: new Date().toISOString() });
  applyOrg(store.org);
}

// Groups made while uploading ([{ key, name }]): added to the association's groups, and members told they're open.
async function addGroups(store, made) {
  const org = store.org;
  if (!org || !store.saveOrg || !made || !made.length) return [];
  const have = new Set((org.groups || []).map(g => g.key));
  const at = new Date().toISOString();
  const add = made.filter(g => !have.has(g.key)).map(g => ({ key: g.key, name: g.name, own: true, addedAt: at }));
  if (!add.length) return [];
  await store.saveOrg({ groups: [...(org.groups || []), ...add], updatedAt: at });
  applyOrg(store.org);
  return add.map(g => g.key);
}

// Save an upload planned above.
export async function saveUpload(store, plan, { season, compGroups, newGroups, today, by = '' }) {
  const opened = await addGroups(store, newGroups);
  await placeGrades(store, plan.games, compGroups);
  for (const { was } of plan.replaced) {                                   // the copy added manually gives way to PlayHQ's
    await store.saveGames(was.roundId, [{ ...(({ roundId, ...g }) => g)(was), removed: true, changeNote: 'Replaced by the uploaded fixtures' }]);
  }
  const at = new Date().toISOString();
  await saveSeasonAndRounds(store, { season: { id: season.id, name: season.name, ...(season.playhqId ? { playhqId: season.playhqId } : {}) },
    games: plan.games, groupGames: plan.groupGames, today, source: { type: 'upload' } });
  if (store.getSeason && store.saveSeason) {
    const s = await store.getSeason();
    // When the fixtures were last uploaded, and by whom ("Fixtures uploaded 6 min ago by …" on Allocate); and, as Settings does for a
    // new group, a notice so members see it's open.
    if (s) await store.saveSeason({ ...s, uploaded: { at, by }, ...(opened.length ? { notices: [...(s.notices || []), { id: 'n' + Date.now().toString(36), at, groups: opened, newGroups: opened }].slice(-20) } : {}) });
  }
  return at;
}

// ----- games added manually -----

let seq = 0;
const handId = () => 'hand-' + Date.now().toString(36) + '-' + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);

// sections: [{ group, grade, round, twoDay, day1, day2, time, games: [{ home, away, ground }] }] -> games.
// A grade PlayHQ already has keeps its competition, so its games sit with that grade's others.
export function gamesFromSections(sections, org) {
  const label = key => (COMPS.find(c => c.key === key) || {}).label || key;
  const out = [];
  for (const s of sections) {
    const dates = [s.day1, ...(s.twoDay && s.day2 ? [s.day2] : [])];
    for (const x of s.games) {
      out.push({
        id: handId(), manual: true, comp: ((org && org.gradeComps) || {})[s.grade] || label(s.group), grade: s.grade, roundName: roundName(s.round),
        matchType: s.twoDay ? 'Two Day' : 'One Day', status: 'UPCOMING',
        days: dates.map((date, i) => ({ day: i + 1, date, time: s.time || '' })),
        home: { name: x.home, org: '' }, away: { name: x.away, org: '' }, ground: x.ground || '', address: '', lat: null, lng: null,
      });
    }
  }
  return out;
}

// Save games added manually into the season, with the rest of its games, as one fetch would.
export async function saveHandGames(store, games, sections, { season, today }) {
  // Each grade goes into the group picked for it (a grade can only be in one group).
  const org = store.org || {};
  const gradeGroups = { ...(org.gradeGroups || {}) }, gradeComps = { ...(org.gradeComps || {}) };
  let moved = false;
  for (const s of sections) {
    const comp = games.find(g => g.grade === s.grade).comp;
    if (gradeGroups[s.grade] !== s.group || gradeComps[s.grade] !== comp) { gradeGroups[s.grade] = s.group; gradeComps[s.grade] = comp; moved = true; }
  }
  if (moved && store.saveOrg) { await store.saveOrg({ gradeGroups, gradeComps, updatedAt: new Date().toISOString() }); applyOrg(store.org); }
  const existing = season.same ? (await seasonGames(store, season.id)).filter(g => !g.removed).map(({ roundId, ...g }) => g) : [];
  await saveSeasonAndRounds(store, { season: { id: season.id, name: season.name, ...(season.playhqId ? { playhqId: season.playhqId } : {}), ...(season.manual ? { manual: true } : {}) },
    games: [...existing, ...games], groupGames: [], today, source: { type: 'manual' } });   // grades were placed above: nothing else is regrouped
}


// Grades moved to other groups in Settings: the stored games are saved again, so each lands in its new group's weeks
// and the members' dates follow. (A PlayHQ sync does this when the fixtures come from PlayHQ.)
export async function regroupStored(store, today) {
  const season = store.getSeason ? await store.getSeason().catch(() => null) : null;
  if (!season) return;
  const games = (await seasonGames(store, season.id)).filter(g => !g.removed).map(({ roundId, ...g }) => g);
  if (!games.length) return;
  await saveSeasonAndRounds(store, { season: { id: season.id, name: season.name, ...(season.playhqId ? { playhqId: season.playhqId } : {}) },
    games, groupGames: [], today, source: { type: 'manual' } });      // the groups were just saved in Settings: keep them as they are
}
