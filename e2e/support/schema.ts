import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Every table and every callable database function, read from the migrations, so a new table or function is checked
// by the security tests without anyone having to remember to add it.
const DIR = join(__dirname, '..', '..', 'supabase', 'migrations');
const sql = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort().map(f => readFileSync(join(DIR, f), 'utf8')).join('\n')
  .replace(/--[^\n]*/g, '');                                     // comments out, so commented-out code is not read

export const TABLES: string[] = [...new Set([...sql.matchAll(/create table (?:if not exists )?(?:public\.)?([a-z_]+)/gi)].map(m => m[1]))].sort();

/** A made-up value of the right type, so the call reaches the permission check (a wrong argument would only say "not found"). */
const dummy = (type: string): unknown => {
  const t = type.toLowerCase();
  if (t.startsWith('jsonb') || t.startsWith('json')) return {};
  if (t.startsWith('bool')) return false;
  if (/^(int|bigint|smallint|numeric|real|double)/.test(t)) return 0;
  if (t.startsWith('uuid')) return '00000000-0000-4000-8000-000000000000';
  if (t.startsWith('date')) return '2000-01-01';
  if (t.endsWith('[]')) return [];
  return 'x';
};

/** Database functions callable through the API (trigger functions are not), with made-up arguments; the last definition or drop wins. */
export const FUNCTIONS: Record<string, Record<string, unknown>> = (() => {
  const out: Record<string, Record<string, unknown> | null> = {};
  const re = /drop function (?:if exists )?(?:public\.)?([a-z_]+)|create (?:or replace )?function (?:public\.)?([a-z_]+)\s*\(([^)]*)\)([\s\S]*?)\bas\s+\$/gi;
  for (const m of sql.matchAll(re)) {
    const [, dropped, name, params, rest] = m;
    if (dropped) { out[dropped] = null; continue; }
    if (/returns\s+trigger/i.test(rest)) { out[name] = null; continue; }
    const args: Record<string, unknown> = {};
    for (const raw of params.split(',').map(p => p.trim()).filter(Boolean)) {
      const p = raw.replace(/\s+default\s+.*$/i, '');
      const [first, ...more] = p.split(/\s+/);
      if (/^out$/i.test(first)) continue;
      const [n, ...type] = /^(in|inout)$/i.test(first) ? more : [first, ...more];
      args[n] = dummy(type.join(' '));
    }
    out[name] = args;
  }
  return Object.fromEntries(Object.entries(out).filter(([, a]) => a)) as Record<string, Record<string, unknown>>;
})();
