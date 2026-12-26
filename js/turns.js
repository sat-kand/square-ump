// Long work that must not run twice at once (an import, an update of the fixtures), and must stay in the association it began in.
// The database holds the turn, so it counts on every device; the flag and the browser's lock only answer sooner.

const RENEW_MS = 45000;                                           // the database lets a turn lapse after 3 minutes
const running = new Set();
/**
 * Runs work alone. name: what may not run twice here. ask(token, done, how): takes the turn in the database, renews it, or gives it back
 * (done) with how the work ended, which the database writes down: finished, stopped (by the person) or failed. It refuses by throwing. busy(): the error when it is running here already. The turn is given back however the work ends.
 */
export async function oneAtATime({ name, ask, busy }, work) {
  if (running.has(name)) throw busy();
  running.add(name);
  const turn = async () => {
    const token = crypto.randomUUID();
    await ask(token, false);
    const again = setInterval(() => Promise.resolve(ask(token, false)).catch(e => console.warn('turn', name, e)), RENEW_MS);
    let how = 'failed';
    try { const r = await work(token); how = r && r.stopped ? 'stopped' : 'finished'; return r; } catch (e) { if (e && (e.why === 'switched' || e.quiet)) how = 'stopped'; throw e; }
    finally { clearInterval(again); await Promise.resolve(ask(token, true, how)).catch(e => console.warn('turn', name, e)); }       // (it lapses by itself)
  };
  try {
    const locks = typeof navigator !== 'undefined' && navigator.locks;
    if (!locks) return await turn();
    return await locks.request(name, { ifAvailable: true }, lock => { if (!lock) throw busy(); return turn(); });
  } finally { running.delete(name); }
}

/**
 * The store, for work that takes a while: every call goes to the association it is on now. Once the person has switched to another
 * one, the next call stops the work, so nothing of one association is ever saved in another.
 */
export function staysIn(store) {
  const aid = store.org && store.org.id;
  return new Proxy(store, {
    get(s, k) {
      const v = Reflect.get(s, k, s);
      if (typeof v !== 'function') return v;
      return (...a) => {
        if ((s.org && s.org.id) !== aid) throw Object.assign(new Error('Stopped, because you switched to another association.'), { why: 'switched' });
        return v.apply(s, a);
      };
    },
  });
}
