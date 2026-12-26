// Everything the app keeps in the browser is listed in docs/security/BROWSER-STORAGE.md: what it is, whose, and when it goes.
// The code is read, not run, so a new key, cache, cookie or database fails here until it has a row (standards PW-4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url), read = f => readFileSync(new URL(f, root), 'utf8');
const files = [...readdirSync(new URL('js/', root)).filter(f => f.endsWith('.js') && !f.startsWith('vendor-')).map(f => 'js/' + f), 'sw.js'];
const DOC = 'docs/security/BROWSER-STORAGE.md';
const shape = t => t.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '*');                         // `tu-x:${id}` -> tu-x:*

// The key as written in the call: a text, a template, a constant of the same file, or a small function that makes one.
function keyOf(src, arg) {
  arg = arg.trim();
  const text = s => { const m = /^(['"`])(.*)\1$/.exec(s.trim()); return m && shape(m[2]); };
  if (text(arg)) return text(arg);
  const name = /^([A-Za-z_$][\w$]*)(\(.*)?$/.exec(arg);
  if (!name) return null;
  const m = new RegExp(`(?:const|let|var|,)\\s*${name[1].replace('$', '\\$')} = (?:[^=;\\n]*=> |[^'"\`\\n]*&& )?((['"\`])[^\\n]*?\\2)(?=[;,\\s])`).exec(src);
  return m && text(m[1]);
}
export function scan(src) {
  const found = [], unread = [];
  const call = /\b(?:window\.)?(localStorage|sessionStorage|ss|local)\.(getItem|setItem|removeItem)\(/g;
  for (let m; (m = call.exec(src));) {
    let d = 0, end = call.lastIndex, q = '';
    for (; end < src.length; end++) {                                                        // the first argument, whatever it holds
      const c = src[end];
      if (q) { if (c === q) q = ''; continue; }
      if (/['"`]/.test(c)) q = c; else if (/[([{]/.test(c)) d++; else if (/[)\]}]/.test(c)) { if (!d) break; d--; } else if (c === ',' && !d) break;
    }
    const arg = src.slice(call.lastIndex, end), key = keyOf(src, arg);
    if (key) found.push({ where: m[1] === 'localStorage' || m[1] === 'local' ? 'local' : 'session', key });
    else if (arg.trim() !== 'k' && arg.trim() !== 'key') unread.push(arg.trim());            // k and key: a loop over keys that are already listed
  }
  return { found, unread };
}

const rows = read(DOC).split('\n').filter(l => /^\| `/.test(l)).map(l => {
  const [key, where, purpose, file, data, scope, kept, gone] = l.split(/(?<!\\)\|/).slice(1, -1).map(c => c.trim());
  return { key: key.replace(/`/g, ''), where, purpose, files: file.replace(/`/g, '').split(', '), data, scope, kept, gone };
});
const rowFor = (where, key) => rows.find(r => r.key === key && r.where === where);

test('[SR-25] every key the code keeps in the browser is in the inventory', () => {
  for (const f of files) {
    const { found, unread } = scan(read(f));
    assert.deepEqual(unread, [], `${f}: write the key as a text, or a constant in the same file, so it can be checked`);
    for (const { where, key } of found) {
      const r = rowFor(where, key);
      assert.ok(r, `${f} keeps "${key}" (${where}): add a row to ${DOC}, and say when it is cleared`);
      assert.ok(r.files.includes(f), `${f} also uses "${key}": name it in ${DOC}`);
    }
  }
});

test('[SR-25] every cache, cookie and database too', () => {
  for (const f of files) {
    const src = read(f);
    assert.doesNotMatch(src, /\bindexedDB\b/, `${f}: IndexedDB is not used. Add it to ${DOC} and to this test first`);
    if (/\bcookie\s*=/.test(src)) assert.ok(rows.some(r => r.where === 'cookie' && r.files.includes(f)), `${f} sets a cookie that ${DOC} does not name`);
    if (/\bcaches\./.test(src)) assert.ok(rows.some(r => r.where === 'cache' && r.files.includes(f)), `${f} uses a cache that ${DOC} does not name`);
  }
  const names = [...read('sw.js').matchAll(/\b(?:APP|STATIC|DATA) = (`[^`]*`|'[^']*')/g)].map(m => shape(m[1].slice(1, -1)));
  assert.deepEqual(names.sort(), rows.filter(r => r.where === 'cache').map(r => r.key).sort());
});

test('nothing stays in the inventory once the code stops using it, and every row is filled in', () => {
  const used = new Set(files.flatMap(f => scan(read(f)).found.map(x => x.where + ' ' + x.key)));
  assert.ok(rows.length > 15);
  for (const r of rows) {
    if (['local', 'session'].includes(r.where) && !r.key.startsWith('sb-')) assert.ok(used.has(r.where + ' ' + r.key), `${r.key} is not used any more: remove its row`);      // sb-: the sign-in library's own
    for (const f of r.files) assert.ok(files.includes(f), `${r.key}: there is no ${f}`);
    assert.match(r.data, /^(None|Choice|Personal|Sign-in|Made up)$/, `${r.key}: what kind of data`);
    for (const k of ['purpose', 'scope', 'kept', 'gone']) assert.ok(r[k], `${r.key}: ${k} is empty`);
    if (r.data === 'Personal' || r.data === 'Sign-in') assert.match(r.gone, /Sign-out|Closing the tab|Used once|Agreed: /, `${r.key} is about a person: clear it at sign-out, or say who agreed that it stays`);
  }
});

test('[SR-25] what the inventory says goes at sign-out does go', async () => {
  const kept = new Map(), saved = new Set();
  const store = new Proxy({ getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: k => kept.delete(k) },
    { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_, k) => (kept.has(k) ? { enumerable: true, configurable: true } : undefined) });
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  globalThis.location = { hostname: 'localhost', search: '', pathname: '/' };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.window = { caches: true, addEventListener() {}, matchMedia: globalThis.matchMedia };
  globalThis.caches = { keys: async () => [...saved], delete: async k => saved.delete(k) };
  const { clearOfflineData, keepOfflineFor } = await import('../js/install.js');       // after the stand-ins: it reads window as it loads
  for (const r of rows.filter(x => /^Sign-out/.test(x.gone) && !x.key.startsWith('sb-'))) {
    if (r.where === 'cache') saved.add(r.key); else if (r.where === 'local') kept.set(r.key.replace(/\*/g, 'x'), 'someone@x.test');
  }
  assert.ok(kept.size && saved.size);
  await clearOfflineData(); await keepOfflineFor(null);
  assert.deepEqual([...kept.keys(), ...saved], []);
});

test('the check itself notices what it should', () => {
  assert.deepEqual(scan("localStorage.setItem('new-key', x)").found, [{ where: 'local', key: 'new-key' }]);
  assert.deepEqual(scan('const K = `a:${id}:${u.email}`;\nsessionStorage.getItem(K)').found, [{ where: 'session', key: 'a:*:*' }]);
  assert.deepEqual(scan("const kOf = (a, b) => `d:${a}`;\nlocalStorage.getItem(kOf(e, o))").found, [{ where: 'local', key: 'd:*' }]);
  assert.deepEqual(scan('localStorage.setItem(names[0], x)').unread, ['names[0]']);
});
