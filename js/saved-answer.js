// What a phone saved, found again without a signal though it was asked for in other words. The app asks the same thing about several associations in
// one request (store-supabase.js, `together`), and which ones go together depends on the moment: what was saved for A and B answers a question about A.
// Used by the page, and by the service worker, into which the build copies it: so an ordinary script, without import or export.
// A saved answer counts only when it is the same person's, for the same thing, complete, and covers everything asked; and of it only the rows asked for.
// How long it may be used: 14 days from when the server itself last gave it (the owner, 2 January 2027). Asking in vain never makes it newer. One without
// a time, or from a time still to come (the phone's clock was changed), is too old as well. `dropOld` takes all those off the phone.
const SAVED_FOR = 14 * 864e5;
globalThis.stillGood = res => { const age = Date.now() - Number((res && res.headers.get('x-su-saved')) || NaN); return age < SAVED_FOR && age > -864e5; };
globalThis.dropOld = async cache => { for (const req of await cache.keys()) if (!stillGood(await cache.match(req, { ignoreVary: true }))) await cache.delete(req, { ignoreVary: true }); };
globalThis.coveringAnswer = async (cache, href) => {
  const parts = h => {
    const u = new URL(h), sets = new Map(), rest = []; let take = 0;
    for (const [k, v] of u.searchParams) {
      const many = /^in\.\((.*)\)$/.exec(v) || (k === 'ids' && /^\{(.*)\}$/.exec(v)), one = /^eq\.(.*)$/.exec(v);
      if (many) sets.set(k, many[1].split(',').map(x => x.replace(/^"|"$/g, ''))); else if (one) sets.set(k, [one[1]]);
      else if (k === 'limit' && !u.searchParams.has('offset')) take = +v; else rest.push(`${k}=${k === 'order' ? v.replace(/^association_id\.asc,/, '') : v}`);      // (within one association that order is the same)
    }
    return { path: u.pathname, sets, rest: rest.sort().join('&'), take, page: u.searchParams.has('offset') ? +u.searchParams.get('limit') : 0 };
  };
  const want = parts(href); if (!want.sets.has('association_id') && !want.sets.has('ids')) return null;
  let best = null;
  for (const req of await cache.keys()) {
    const had = parts(req.url);
    if (had.path !== want.path || had.rest !== want.rest || had.sets.size !== want.sets.size || (had.take && had.take !== want.take)) continue;
    if (![...want.sets].every(([k, ids]) => had.sets.has(k) && ids.every(x => had.sets.get(k).includes(x)))) continue;
    if (had.take && [...want.sets].some(([k, ids]) => had.sets.get(k).length !== ids.length)) continue;
    const res = await cache.match(req, { ignoreVary: true }), at = Number(res && res.headers.get('x-su-saved')) || 0; if (!res || !stillGood(res) || (best && best.at >= at)) continue;
    const rows = await res.clone().json().catch(() => null); if (!Array.isArray(rows) || (had.page && rows.length >= had.page)) continue;      // more of it may be on a next page
    // A row that does not say which it belongs to is never handed on for another question.
    const narrower = [...want.sets].filter(([k, ids]) => had.sets.get(k).length !== ids.length).map(([k, ids]) => [k === 'ids' ? 'id' : k, ids]); if (rows.some(r => narrower.some(([k]) => !(k in r)))) continue;
    const mine = rows.filter(r => narrower.every(([k, ids]) => ids.includes(String(r[k]))));
    best = { at, body: JSON.stringify(want.take ? mine.slice(0, want.take) : mine), headers: res.headers };
  }
  return best && new Response(best.body, { status: 200, headers: best.headers });
};
