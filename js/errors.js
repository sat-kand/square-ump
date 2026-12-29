// What a person is told when something goes wrong: one place, plain words, never the database's own (standards IV-9).
// The app's own refusals (raise exception '…' in a migration) are already sentences and are passed on as they are.
// The technical text stays on the error (detail) for the console. Nothing here allows anything: it only words a refusal.

// A change that was sent and never answered (makeTimedFetch, js/store-supabase.js): it may have been made or not.
export const NO_ANSWER = 'UnknownOutcome';
const NET = /did not answer|failed to fetch|load failed|networkerror|network request failed|fetch failed|aborterror|timeouterror/i;
export const TELL = {
  signin: 'Your sign-in has ended. Sign in again, then try once more.',
  permission: 'You don’t have access to do that. If you should, ask a Full Admin of your association.',
  validation: 'That could not be saved. Check what you entered, then try again.',
  network: 'Could not reach the server. Check your connection, then try again.',
  unknown: 'No answer came back, so this may or may not have been saved. Check your connection, then look before you try again.',
  unexpected: 'Something went wrong. Please try again. If it keeps happening, report it from the menu.',
};

/** 'signin' | 'permission' | 'validation' | 'network' (nothing was sent, or a read) | 'unknown' (sent, no answer) | 'nothing' (answered: nothing changed)
 *  | 'app' (a sentence of our own) | 'unexpected' */
export function kindOf(e) {
  if (e && e.kind) return e.kind;
  const code = String((e && e.code) || ''), text = String((e && e.message) || e || '');
  if (text.includes(NO_ANSWER) || (e && e.name === NO_ANSWER)) return 'unknown';
  if (!/^([0-9A-Z]{5}|PGRST\d+)$/.test(code) && NET.test(text)) return 'network';           // no answer at all, so not one from the database
  if (/^PGRST30[0-3]$/.test(code) || /\bJWT\b|refresh token|session.*(missing|not found)/i.test(text)) return 'signin';
  if (code === '42501' || (!code && /row-level security|permission denied for/i.test(text))) return 'permission';      // (file storage sends no code)
  if (/^(22|23)/.test(code)) return 'validation';
  if (code === 'P0001') return 'app';                                              // raised by one of our own functions
  if (code || (e && /^(Type|Reference|Range|Syntax)Error$/.test(e.name))) return 'unexpected';      // any other database answer, or a fault in the app
  return 'app';                                                                    // new Error('…') written in the app
}
// 42501 and check_violation are also raised by our own functions, with a sentence: Postgres's own always have one of these forms.
const POSTGRES = /row-level security|permission denied for|violates|must be owner|invalid input|out of range|null value in|value too long|malformed|cannot cast|syntax error/i;

/** Did Postgres say this itself, and not one of our own functions? */
export const isRaw = e => POSTGRES.test(String((e && (e.detail || e.message)) || ''));
/** What to show for an error. '' for one already dealt with (Reload after a clash). */
export function plainError(e) {
  if (e && e.quiet) return '';
  const kind = kindOf(e), text = String((e && e.message) || (typeof e === 'string' ? e : ''));
  if ((kind === 'app' || kind === 'nothing') && text) return text;
  if ((kind === 'permission' || kind === 'validation') && text && !POSTGRES.test(text)) return text;
  return TELL[kind] || TELL.unexpected;
}

/** An error from the database as the app throws it: plain words, with its kind, code and hint, and the original in detail. */
export function dataError({ message, code, hint }) {
  const raw = Object.assign(new Error(message), { code });
  return Object.assign(new Error(plainError(raw)), { code, hint, kind: kindOf(raw), detail: message });
}

/** The database answered, and no row was changed: never shown as saved. `saved`: how many of several were. */
export const nothingSaved = (words, saved = 0) => Object.assign(new Error(words), { kind: 'nothing', saved });
