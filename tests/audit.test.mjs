// What the app does for the change history (docs/security/AUDIT-LOGGING.md). Who may, and what is written, is tested in supabase/tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const js = readdirSync(new URL('../js/', import.meta.url)).filter(f => f.endsWith('.js') && !f.startsWith('vendor'));
const src = Object.fromEntries(js.map(f => [f, readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8')]));

test('[SR-28] every list made into a file is written down: a new download can\'t be added without it', () => {
  let n = 0;
  for (const [f, s] of Object.entries(src)) for (const m of s.matchAll(/(?<!function )\b(downloadCsv|saveReportPdf|saveMeetingPdf)\(/g)) {
    const near = s.slice(Math.max(0, m.index - 250), m.index + 450), kind = near.match(/(?:store\.recordExport\(|noteList\(store, )'(members|attendance|allocations)'/);
    assert.ok(kind, `${f}: ${m[1]} without store.recordExport beside it`); n++;
    // A list in a file: first the record, then the file. No record, no file.
    if (m[1] !== 'saveReportPdf') assert.match(s.slice(Math.max(0, m.index - 160), m.index), /await store\.recordExport\([^;]*\);\s+$/, `${f}: the record comes first`);
  }
  assert.equal(n, 3, 'the downloads there are: members, attendance, allocations. A new one goes in AUDIT-LOGGING.md, section 2, too');
});

test('[SR-28] every list of members emailed or copied is written down too', () => {
  let n = 0;
  for (const [f, s] of Object.entries(src)) for (const m of s.matchAll(/mailto:\?bcc=|copyText\(emails/g)) {
    assert.match(s.slice(Math.max(0, m.index - 500), m.index + 700), /noteList\(store, '(members|allocations|availability|reports)', [^;]*'(email|copy)'\)/, `${f}: a list of addresses without noteList beside it`); n++;
  }
  assert.equal(n, 8, 'the places there are: Members, Availabilities, Reports and a round\'s report. A new one goes in AUDIT-LOGGING.md, section 4, too');
  for (const [f, s] of Object.entries(src)) for (const m of s.matchAll(/noteList\(store,[^;]*;/g)) assert.doesNotMatch(m[0], /emails(?!\.length)|missingEmails(?!\.length)|subject|body/i, `${f}: how many, never who or what`);
});

test('what is sent about a download is which list, how many and the format, never what is in it', () => {
  const said = src['store-supabase.js'].match(/rpc\('record_export', \{([^}]*)\}/)[1];
  assert.deepEqual(said.split(',').map(x => x.split(':')[0].trim()), ['aid', 'list', 'ref', 'how_many', 'format', 'token']);
  assert.doesNotMatch(src['store-supabase.js'], /from\('audit_log'\)/, 'the app never reads or writes the change history itself');
});
