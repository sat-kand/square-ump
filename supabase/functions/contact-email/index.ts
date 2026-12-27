// Edge Function: gives the contact email of an association's public page, only to a browser that passed Cloudflare
// Turnstile. Anyone may call it (signed out too), so "Verify JWT" is off. The rules are in contact.js.
//
// Secret (Dashboard -> Edge Functions -> Secrets): TURNSTILE_SECRET, the secret key of the Turnstile widget whose site
// key is in js/config.js.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { respond, logLine } from './contact.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Bad request' }, 405);
  try {
    const { status, body } = await respond(await req.text(), {
      secret: Deno.env.get('TURNSTILE_SECRET') || '',
      emailOf: async (site: string) => {
        const { data, error } = await admin.rpc('association_contact', { p_site: site });
        if (error) throw error;
        return data;
      },
    });
    return reply(body, status);
  } catch (e) {
    console.error('contact-email:', logLine(e));
    return reply({ error: 'Something went wrong' }, 500);
  }
});
