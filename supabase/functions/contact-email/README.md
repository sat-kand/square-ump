# contact-email Edge Function

Gives the contact email shown on an association's public page, after Cloudflare Turnstile's check, so that bots reading
the page or the database do not get it (migration 0065). `index.ts` connects things; `contact.js` holds the rules
(`tests/contact-email.test.mjs`).

Deploy: `supabase functions deploy contact-email --no-verify-jwt --project-ref <ref>` (or paste `index.ts` and `contact.js`
into the dashboard's function editor and turn **Verify JWT** off). Add the secret `TURNSTILE_SECRET`.

Release order: function and secret, then the app, then migration 0065. To go back, run 0064 again.
