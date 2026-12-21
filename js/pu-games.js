// Games a player umpire added themselves (see player-umpire.js): what the officer can do with one on the board.
// Map it to a game already on the board (uploaded, from PlayHQ or added manually), which moves the
// player umpire onto that game and takes the added copy off.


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

// After the officer edits games on the board (Edit games): a player umpire's choice of an edited game shows its new teams
// and ground. `edits` is { id → { home, away, ground } }.
export async function followGameEdits(store, { season, edits }) {
  if (!Object.keys(edits).length || !store.listAvailability) return;
  for (const a of await store.listAvailability(season.id)) {
    if (!(a.picks || []).some(p => edits[p.gameId])) continue;
    const picks = a.picks.map(p => {
      const next = edits[p.gameId];
      if (!next) return p;
      return { ...p, label: `${next.home} v ${next.away}`, ground: next.ground,
        custom: p.custom ? { ...p.custom, home: next.home, away: next.away, ground: next.ground } : p.custom };
    });
    await store.saveAvailability({ ...a, picks, officerAt: new Date().toISOString() });
  }
}
