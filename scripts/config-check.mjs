// Checks for the deployment settings (used by write-config.mjs; tested by tests/config-check.test.mjs).

/** The key the app is built with is public, so it may only be the publishable key, or an old-style key whose role is anon. */
export function isPublishableKey(key) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  const parts = key.split('.');
  if (parts.length !== 3 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) return false;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon'; } catch { return false; }
}

/** The security header names every Supabase project (*.supabase.co); a deployment's own pages need only its own project. */
export function pinProject(headers, url) {
  const host = new URL(url).host;
  return headers.replace(/https:\/\/\*\.supabase\.co/g, `https://${host}`).replace(/wss:\/\/\*\.supabase\.co/g, `wss://${host}`);
}
