// ---------------------------------------------------------------------------
// App configuration
// ---------------------------------------------------------------------------
// While `supabase.url` is empty the app runs in DEMO MODE: everything is
// stored in this browser only (localStorage), so you can click through it
// without any setup. To go live, put your Supabase project's URL and public
// (publishable) key below. See README.md for the full setup.

export const CONFIG = {
  appName: 'Square Ump',

  // Supabase (the live back-end). Both values are public by design: the database is protected by
  // row-level security, not by hiding these. Leave blank for demo mode. Each environment
  // (dev, staging, prod) uses its own project.
  supabase: { url: 'https://vziphltqtkuzlpltudqy.supabase.co', anonKey: 'sb_publishable_IxGIQNMptZZFoZNwCcv8dw_pX-L4k9C' },

  // Cloudflare Turnstile site key (public by design): the check on "Email me a code". The secret key lives only in Supabase.
  // Leave blank to turn the check off (demo, local).
  turnstileSiteKey: '0x4AAAAAAG9YNiAEoYYlHEVw',

  // Staging only: shows a password sign-in for the automated test accounts (addresses ending @thirdumpire.test).
  // Switched on by the build with PASSWORD_LOGIN=1 (see README, "Staging tests"). Never on in production.
  passwordLogin: false,
};

export const SUPABASE_SDK = '/js/vendor-supabase.js';         // our own copy (scripts/vendor-supabase.sh), not a CDN

// The association the demo starts with (demo mode only; live associations are created in the app).
export const DEMO_ORG = {
  id: 'pdca',
  site: 'pdca',                                                // its own address: pdca.localhost:<port>
  name: 'Parramatta District Cricket Association',
  playhqOrgId: '00000000-0000-4000-8000-000000000001',        // a made-up id: the demo never calls PlayHQ
  plan: 'trial',
  flags: { player_umpire: true },                              // features switched on (see flags.js)
  notifyEmail: 'admin@demo.test',
  playerUmpire: { description: 'Pick any Senior round, grade or fixture you want to umpire.' },
};
