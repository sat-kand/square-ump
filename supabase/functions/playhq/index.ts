// Edge Function: the only code that calls PlayHQ, and the only place a PlayHQ key is used.
//
// Called by signed-in admins from the app. The database says whether the caller may do this for the association named in the
// request, now (ask_playhq, migration 0060: who, permission, read-only, feature, how often); nothing here decides it again. Then
// it answers from PlayHQ with that association's own key, which it reads from Supabase Vault (see migration 0021): the browser
// never sends or sees a key, apart from typing a new one in Settings › Fixtures, sent once over HTTPS.
//
// There is no shared key: an association that has not connected its own gets nothing from PlayHQ. Secret
// (Dashboard -> Edge Functions -> Secrets), optional:
//   PLAYHQ_TENANT    ca (Cricket Australia; the default)
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { makePhq, cachedPhq, respond, failure, logLine } from './phq.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const TENANT = Deno.env.get('PLAYHQ_TENANT') || 'ca';
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

// What PlayHQ answered lately, for each key, so a Refresh is not dozens of PlayHQ calls. Keys are never logged.
const answers = new Map<string, Map<string, unknown>>();
const memoOf = (key: string) => {
  if (!answers.has(key)) { if (answers.size > 200) answers.clear(); answers.set(key, new Map()); }
  return answers.get(key);
};

const done = async (q: PromiseLike<{ data: any; error: unknown }>) => { const { data, error } = await q; if (error) throw error; return data; };
// An association's connection. Uses the service key, so respond calls it only after the database has said yes.
const link = {
  async status(aid: string) {
    const d = await done(admin.from('playhq_links').select('org_end, key_end, added_by, added_at').eq('association_id', aid).maybeSingle());
    return d ? { linked: true, orgEnd: d.org_end, keyEnd: d.key_end, addedBy: d.added_by, addedAt: d.added_at } : { linked: false };
  },
  remove: (aid: string) => done(admin.rpc('playhq_link_remove', { p_aid: aid })),
  save: (aid: string, l: { org: string; key: string }, by: string) => done(admin.rpc('playhq_link_save', { p_aid: aid, p_org: l.org, p_key: l.key, p_by: by })),
  creds: (aid: string) => done(admin.rpc('playhq_link_get', { p_aid: aid }).maybeSingle()),
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    // The person asking: every question about what they may do is asked with their own sign-in, so the database answers it.
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') || '' } }, auth: { persistSession: false },
    });
    const { status, body } = await respond(await req.text(), {
      user: async () => (await sb.auth.getUser()).data.user?.email || '',
      ask: async (q: Record<string, unknown>) => (await sb.rpc('ask_playhq', q)).error,
      link,
      client: (key: string, remember: boolean) => {
        const phq = makePhq({ key, tenant: TENANT, signal: req.signal });
        return remember ? cachedPhq(phq, { memo: memoOf(key) }) : phq;
      },
    });
    return reply(body, status);
  } catch (e) {
    console.error('playhq:', logLine(e));
    const { status, body } = failure(e);
    return reply(body, status);
  }
});
