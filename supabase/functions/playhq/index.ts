// Edge Function: the only code that calls PlayHQ, and the only place a PlayHQ key is used.
//
// Called by signed-in admins from the app. It checks the caller is an admin of the association named in the request,
// then answers from PlayHQ with that association's own key, which it reads from Supabase Vault (see migration 0021):
// the browser never sends or sees a key, apart from typing a new one in Settings › Fixtures, sent once over HTTPS.
//
// There is no shared key: an association that has not connected its own gets nothing from PlayHQ. Secret
// (Dashboard -> Edge Functions -> Secrets), optional:
//   PLAYHQ_TENANT    ca (Cricket Australia; the default)
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { makePhq, cachedPhq, run, PhqError, pickCreds, cleanLink, tryLink } from './phq.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const TENANT = Deno.env.get('PLAYHQ_TENANT') || 'ca';
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

// One cached PlayHQ client per key, so a Refresh is not dozens of PlayHQ calls. Keys are never logged.
const clients = new Map<string, ReturnType<typeof cachedPhq>>();
const phqFor = (key: string) => {
  if (!clients.has(key)) { if (clients.size > 200) clients.clear(); clients.set(key, cachedPhq(makePhq({ key, tenant: TENANT }))); }
  return clients.get(key)!;
};

// As the database does (jwt_email, migration 0036): a session made with a password is nobody, as the app has no
// passwords. Only the automated test accounts (.test addresses get no mail) use one.
function byPassword(auth: string, email: string) {
  if (email.endsWith('@thirdumpire.test')) return false;
  try {
    const amr = JSON.parse(atob(auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).amr || [];
    return amr.some((m: { method?: string } | string) => (typeof m === 'string' ? m : m.method) === 'password');
  } catch { return true; }
}

async function linkStatus(aid: string) {
  const { data } = await admin.from('playhq_links').select('org_end, key_end, added_by, added_at').eq('association_id', aid).maybeSingle();
  return data
    ? { linked: true, orgEnd: data.org_end, keyEnd: data.key_end, addedBy: data.added_by, addedAt: data.added_at }
    : { linked: false };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const auth = req.headers.get('Authorization') || '';
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } }, auth: { persistSession: false },
    });
    const { data: { user } } = await sb.auth.getUser();
    if (!user || !user.email || byPassword(auth, user.email.toLowerCase())) return reply({ error: 'Sign in first.' }, 401);

    const aid = String(body.associationId || '');
    const action = String(body.action || '');
    const { data: officer } = await sb.from('officers').select('email')
      .eq('association_id', aid).eq('email', user.email.toLowerCase()).maybeSingle();
    if (!officer) return reply({ error: 'Only an admin of this association can do that.' }, 403);

    // ----- the association's own PlayHQ link (Settings › Fixtures) -----
    if (action === 'linkStatus') return reply(await linkStatus(aid));
    if (action === 'linkSave' || action === 'linkRemove') {
      const { data: full } = await sb.rpc('is_full_officer', { aid });
      if (!full) return reply({ error: 'Only a Full Admin can change how fixtures come in.' }, 403);
      if (action === 'linkRemove') {
        const { error } = await admin.rpc('playhq_link_remove', { p_aid: aid });
        if (error) throw error;
        return reply(await linkStatus(aid));
      }
      const link = cleanLink(body.orgId, body.key);
      if (link.error) return reply({ error: link.error });
      const test = await tryLink(makePhq({ key: link.key, tenant: TENANT }), link.org);   // nothing is saved unless PlayHQ accepts it
      if (!test.ok) return reply({ error: test.error });
      const { error } = await admin.rpc('playhq_link_save', { p_aid: aid, p_org: link.org, p_key: link.key, p_by: user.email });
      if (error) throw error;
      return reply({ ...(await linkStatus(aid)), name: test.name, seasons: test.seasons });
    }

    // ----- fixtures, with the association's own key -----
    const { data: own } = await admin.rpc('playhq_link_get', { p_aid: aid }).maybeSingle();
    const creds = pickCreds({ own, tenant: TENANT });
    if (!creds) return reply({ error: 'This association isn’t connected to PlayHQ. A Full Admin can connect it in Settings › Fixtures, or upload fixtures on Allocate.' });
    return reply(await run(action, body, phqFor(creds.key), creds.org));
  } catch (e) {
    console.error('playhq:', e instanceof Error ? e.message : String(e));
    const msg = e instanceof PhqError ? e.message : 'The fixture service had a problem. Try again in a minute.';
    return reply({ error: msg });
  }
});
