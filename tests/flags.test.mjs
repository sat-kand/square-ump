import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeFlags } from '../js/flags.js';

const defs = [{ key: 'player_umpire', enabled_by_default: false }, { key: 'meetings', enabled_by_default: false }];

test('a per-association flag follows the association setting', () => {
  assert.equal(mergeFlags(defs, [{ key: 'player_umpire', enabled: true }]).player_umpire, true);
  assert.equal(mergeFlags(defs, []).player_umpire, false);
});

test('Meetings is app-wide: an association setting cannot turn it on or off', () => {
  assert.equal(mergeFlags(defs, [{ key: 'meetings', enabled: true }]).meetings, false);
  const on = [{ key: 'player_umpire', enabled_by_default: false }, { key: 'meetings', enabled_by_default: true }];
  assert.equal(mergeFlags(on, [{ key: 'meetings', enabled: false }]).meetings, true);
  assert.equal(mergeFlags(on, []).meetings, true);
});

test('PlayHQ is off for everyone, and the platform owner can turn it on for one association', () => {
  const d = [{ key: 'playhq', enabled_by_default: false }];
  assert.equal(mergeFlags(d, []).playhq, false);
  assert.equal(mergeFlags(d, [{ key: 'playhq', enabled: true }]).playhq, true);
  assert.equal(mergeFlags([{ key: 'playhq', enabled_by_default: true }], []).playhq, true);
});
