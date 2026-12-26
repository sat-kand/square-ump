// The database records acceptance only of published versions (migration 0046), so a new version needs a migration too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { LEGAL_VERSION } from '../js/legal.js';

test('the current Terms version is one the database accepts', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const inserts = readdirSync(dir).map(f => readFileSync(new URL(f, dir), 'utf8')).flatMap(s => s.match(/insert into terms_versions[^;]*;/g) || []);
  assert.ok(inserts.join('').includes(`('${LEGAL_VERSION}')`), `add ${LEGAL_VERSION} to terms_versions in a new migration`);
});
