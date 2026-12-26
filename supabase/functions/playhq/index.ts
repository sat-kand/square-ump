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
import { makePhq, cachedPhq, run, PhqError, pickCreds, cleanLink, tryLink, refused } from './phq.js';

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

async function linkStatus(aid: string) {
  const { data } = await admin.from('playhq_links').select('org_end, key_end, added_by, added_at').eq('association_id', aid).maybeSingle();
  return data
    ? { linked: true, orgEnd: data.org_end, keyEnd: data.key_end, addedBy: data.added_by, addedAt: data.added_at }
    : { linked: false };
}

// What the platform owner decides: the 'playhq' feature, and whether the association is suspended (read-only).
async function allowed(aid: string) {
  const [a, mine, all] = await Promise.all([
    admin.from('associations').select('plan').eq('id', aid).maybeSingle(),
    admin.from('association_flags').select('enabled').eq('association_id', aid).eq('key', 'playhq').maybeSingle(),
    admin.from('feature_flags').select('enabled_by_default').eq('key', 'playhq').maybeSingle()]);
  const error = a.error || mine.error || all.error;
  if (error) throw error;
  return refused({ plan: a.data?.plan, on: mine.data?.enabled ?? all.data?.enabled_by_default });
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
    if (!user || !user.email) return reply({ error: 'Sign in first.' }, 401);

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
      const no = await allowed(aid);                                  // removing a key stays possible
      if (no) return reply({ error: no });
      const link = cleanLink(body.orgId, body.key);
      if (link.error) return reply({ error: link.error });
      const test = await tryLink(makePhq({ key: link.key, tenant: TENANT }), link.org);   // nothing is saved unless PlayHQ accepts it
      if (!test.ok) return reply({ error: test.error });
      const { error } = await admin.rpc('playhq_link_save', { p_aid: aid, p_org: link.org, p_key: link.key, p_by: user.email });
      if (error) throw error;
      return reply({ ...(await linkStatus(aid)), name: test.name, seasons: test.seasons });
    }

    // ----- fixtures, with the association's own key: for whoever brings them in -----
    const { data: allocates } = await sb.rpc('officer_can', { aid, p: 'allocate' });
    if (!allocates) return reply({ error: 'Bringing in fixtures needs the Allocate permission.' }, 403);
    const no = await allowed(aid);
    if (no) return reply({ error: no });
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
