// One bad stored entry never stops a page that lists everyone's (security findings F29, F30).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanReport, needsAttention } from '../js/reports.js';
import { joinSettings } from '../js/logic.js';

test('a good report is left as it is', () => {
  const r = { answers: { a: 'yes' }, questions: [{ id: 'a', label: 'A', type: 'yesno', detail: 'Why' }], name: 'Sam' };
  assert.deepEqual(cleanReport(r), r);
});

test('[SR-16] a malformed report is marked and can still be read', () => {
  for (const bad of [{ questions: 5 }, { questions: [null] }, { answers: 'x' }, { name: {} }, { answers: { a: { toString: 1 } } }, 7]) {
    const r = cleanReport(bad);
    assert.equal(r.damaged, true, JSON.stringify(bad));
    assert.doesNotThrow(() => { needsAttention(r); String(Object.values(r.answers || {})[0]); });
  }
});

test('[SR-16] malformed joining settings are ignored', () => {
  const s = joinSettings({ joining: { order: ['phone', { toString: 1 }], custom: [{ key: { toString: 1 }, label: 'x' }, { key: 'k', label: 'Club', type: 'choice', options: [{ toString: 1 }, 'A'] }] } });
  assert.deepEqual(s.order, ['phone']);
  assert.deepEqual(s.custom.map(q => [q.key, q.options]), [['k', ['A']]]);
});
