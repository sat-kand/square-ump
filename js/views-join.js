// Joining an association: the list of associations on Square Ump, the form that asks for the details an
// association wants, and the card on My availability for the ones a person has not joined yet.
//
// Signing up does not put anyone in an association. They choose one, give the details it asks for (anything
// already on their profile is filled in), and the request waits for its officers to approve it. An association
// can instead say membership is not needed to umpire: then they can give availability as soon as they ask.

import { orgLabel } from './org-logo.js';
import { SITE, mainOrigin } from './sites.js';
import { authPage } from './auth-page.js';
import { siteTile } from './views-site.js';
import { ICONS } from './app-shell.js';
import { h, NAME_RULE, providerInput, holdTo, toast, busy, routePath, ask , titleBar, sectionHead } from './ui.js';
import { membershipOf, isReadOnly, standingOf, joinSettings, joinFieldsFor, missingJoinDetails, nameParts, fullName, JOIN_STATUS_LABEL, JOIN_STATUS_CHIP, cleanName, nameProblem, cleanMobile, mobileProblem, birthProblem } from './logic.js';

const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
const statusOf = st => (st.officer && !st.u ? 'officer' : membershipOf(st.u));
const fmtWhen = iso => (iso ? new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// Where someone stands, in words: the same wording as the officer's Members table (Member, Waiting for approval, ...).
// Where membership is not needed to umpire, someone waiting can already give their availability, and it says so.
export function standingChip(st, org) {
  const s = st.u ? membershipOf(st.u) : null;          // an admin with no membership row of their own has none
  const early = s === 'applied' && !joinSettings(org).membershipRequired;
  // Someone who is both an admin and a member shows both tags.
  const tags = [st.officer && 'officer', s].filter(Boolean);
  return h('span', { class: 'standing' }, tags.map(t => t === 'member' ? h('span', { class: 'chip ' + standingOf(org, st.u).chip }, standingOf(org, st.u).label)       // their membership type
    : h('span', { class: 'chip ' + JOIN_STATUS_CHIP[t] }, JOIN_STATUS_LABEL[t])),
    early && h('span', { class: 'muted small' }, ' You can give your availability now'));
}

// Take back a request that is still waiting, then redraw wherever the person is.
export function cancelButton(ctx, org) {
  const b = h('button', { class: 'link', type: 'button' }, 'Cancel request');
  b.onclick = busy(b, async () => {
    if (!await ask(`Cancel your request to join ${org.name}?`, { ok: 'Cancel request', danger: true })) return;
    await ctx.store.cancelJoin(org.id, ctx.S.user.email);
    toast('Request cancelled', 'ok');
    await ctx.refreshUser();
    ctx.go(routePath());
  });
  return b;
}

// Leave an association they are a member of. The database refuses while they have a game to come, and the message says so.
export function leaveButton(ctx, org) {
  const b = h('button', { class: 'link', type: 'button', 'aria-label': `Leave ${org.name}` }, 'Leave association');
  b.onclick = busy(b, async () => {
    if (!await ask(`Leave ${org.name}?\n\nYou come off its members list and can no longer give availability there. Your past games and match reports stay, and you can still see the meetings held until today. You can ask to join again.`, { ok: 'Leave', danger: true })) return;
    try { await ctx.store.leaveOrg(org.id); }
    catch (e) { console.error(e); toast(e, 'err'); return; }
    toast(`You have left ${org.name}`, 'ok');
    await ctx.refreshUser();
    ctx.go('/profile');
  });
  return b;
}

export const joinBtn = org => h('a', { class: 'btn small primary', href: `/join/${encodeURIComponent(org.id)}`, 'aria-label': `Join ${org.name}` }, 'Join');

// Added by an association while already using Square Ump: it sees their name and email, and the rest once they share it.
// One notice for each such association, on My appointments and on their profile. An invitation shows on My appointments only.
const assocName = (S, id) => ((S.myOrgs || []).find(o => o.id === id) || {}).name || id;
const invitedBy = st => st.u && st.u.invite === 'pending' && !['rejected', 'suspended'].includes(membershipOf(st.u));

// An invitation waiting for an answer: added by hand they are invited to join, from a file they are a member already and
// are asked to check their details. Accept opens the details they are about to share.
function invitationCard(ctx, st) {
  const { store, S } = ctx;
  const name = assocName(S, st.orgId);
  const no = h('button', { class: 'btn', type: 'button' }, 'Decline');
  no.onclick = busy(no, async () => {
    if (!await ask(`Decline the invitation from ${name}?`, { ok: 'Decline', danger: true })) return;
    await store.answerInvitation(st.orgId, false);
    toast('Invitation declined', 'ok');
    await ctx.refreshUser();
    ctx.go(routePath());
  });
  return h('section', { class: 'card invite-card', 'data-org': st.orgId },
    h('span', { class: 'chip invited-chip' }, 'Invitation'),
    h('h2', {}, membershipOf(st.u) === 'member' ? `${name} added you as a member, confirm your details` : `${name} invited you to join`),
    h('div', { class: 'invite-btns' }, h('a', { class: 'btn invite-yes', href: `/join/${encodeURIComponent(st.orgId)}` }, 'Accept'), no));
}
export async function shareNotices(ctx, { invites = false } = {}) {
  const { store, S } = ctx;
  const standings = await store.listStandings(S.user.email);
  const waiting = standings.filter(st => st.u && st.u.detailsHidden && st.u.invite !== 'pending' && membershipOf(st.u) === 'member');
  return (invites ? standings.filter(invitedBy).map(st => invitationCard(ctx, st)) : []).concat(waiting.map(st => {
    const name = assocName(S, st.orgId);
    const btn = h('button', { class: 'btn small primary', type: 'button' }, 'Share my details');
    const el = h('div', { class: 'notice share-details', 'data-org': st.orgId },
      h('span', {}, h('strong', {}, `${name} added you as a member.`), ' Share your mobile, date of birth, address and accreditation with them?'), btn);
    btn.onclick = busy(btn, async () => { await store.shareDetails(st.orgId); toast(`Details shared with ${name}`, 'ok'); el.remove(); });
    return el;
  }));
}

// ---------- the associations someone is in, and was in ----------
// current: a member, waiting, invited, or an admin. past: left, taken off the list, suspended or not renewed. Each is
// { org, st (their place now), was (how it ended), member (may leave), opens (has a page) }.
export async function myAssociations(ctx) {
  const { store, S } = ctx;
  const [orgs, standings, before] = await Promise.all([store.listJoinableOrgs(), store.listStandings(S.user.email),
    store.myPastAssociations().catch(e => { console.warn('past associations', e); return []; })]);
  const known = new Map([...(S.myOrgs || []), ...orgs].map(o => [o.id, o])), ended = new Map(before.map(w => [w.id, w]));
  const current = [], past = [];
  for (const st of standings) {
    const org = known.get(st.orgId), was = ended.get(st.orgId), s = statusOf(st);
    if (!org) continue;
    if (was && ['suspended', 'rejected', 'nonmember', 'declined'].includes(s)) continue;      // in the second list
    ended.delete(st.orgId);
    current.push({ org, st, member: s === 'member', opens: s === 'member' || !!was });
  }
  for (const was of ended.values()) past.push({ org: known.get(was.id) || { id: was.id, name: was.name }, was, opens: was.how !== 'closed' });      // a closed one has no page of its own
  for (const l of [current, past]) l.sort((a, b) => byName(a.org, b.org));
  return { current, past };
}

const ENDED = { left: 'Left', removed: 'Ended', ended: 'Ended', lapsed: 'Not renewed', suspended: 'Suspended', closed: 'Association closed' };
export function associationChip({ st, was, org }) {
  if (!was) return st ? standingChip(st, org) : null;
  const month = was.until && ['left', 'removed'].includes(was.how) ? ` in ${new Date(`${was.until}T12:00`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}` : '';
  return h('span', { class: 'standing' }, h('span', { class: 'chip ' + ({ suspended: 'no', lapsed: 'warn' }[was.how] || 'muted-chip') }, (ENDED[was.how] || 'Ended') + month));
}

// One row each on their profile: the name and where they stand, opening the association's page, and Cancel for a request
// still waiting. None in the first list: null.
export async function myAssociationsList(ctx) {
  const { current, past } = await myAssociations(ctx);
  const row = x => {
    const main = h('div', { class: 'org-main' }, h('strong', { class: 'assoc-name' }, orgLabel(x.org, 40)), associationChip(x));
    return h('li', { class: 'org-row', 'data-org': x.org.id },
      x.opens ? h('a', { class: 'org-open', href: `/association/${encodeURIComponent(x.org.id)}` }, main, ICONS.chevron()) : main,
      x.st && statusOf(x.st) === 'applied' && joinSettings(x.org).membershipRequired && h('div', { class: 'org-actions' }, cancelButton(ctx, x.org)));
  };
  const list = l => (l.length ? h('ul', { class: 'plain org-list' }, l.map(row)) : null);
  return { current: list(current), past: list(past) };
}
// The two lists as their profile shows them. none: what to say when they are in no association.
export const associationSections = (lists, none) => [sectionHead('My associations'), lists && lists.current ? h('section', { class: 'card' }, lists.current) : none,
  lists && lists.past ? [sectionHead('Past associations'), h('section', { class: 'card' }, lists.past,
    !lists.current && h('p', {}, h('a', { href: '/stats' }, 'My statistics')))] : null];

// ---------- the list of associations to join ----------
// For someone who is in none yet: the first page after signing up. Everyone else finds what they can join on My availability.
export async function viewAssociations(ctx) {
  const { store, S } = ctx;
  const [orgs, standings] = await Promise.all([store.listJoinableOrgs(), store.listStandings(S.user.email)]);
  const toJoin = orgs.filter(o => !standings.some(x => x.orgId === o.id) && joinSettings(o).open).sort(byName);
  const joinRow = o => h('li', { class: 'org-row' }, h('strong', { class: 'assoc-name' }, orgLabel(o, 40)), joinBtn(o));
  return h('div', { class: 'narrow-page join-page su-redesign' },
    ...titleBar({ title: 'Join an association', center: true }),
    h('section', { class: 'card' },
      toJoin.length
        ? h('ul', { class: 'plain org-list' }, toJoin.map(joinRow))
        : h('p', { class: 'muted' }, 'No association has joined Square Ump yet. If yours should be here, ask your association to get in touch.')));
}

// The accept form is opened from My appointments, or from My availability (which says so in the link): Back returns there.
const invitedFrom = () => (new URLSearchParams(location.search).get('from') === 'my' ? '/my' : '/appointments');
export const invitedBtn = org => h('a', { class: 'btn small invite-yes', href: `/join/${encodeURIComponent(org.id)}?from=my`, 'aria-label': `Invitation from ${org.name}` }, 'Invited');

// ---------- the join form ----------
export async function viewJoin(ctx, orgId) {
  const { store, S } = ctx;
  const back = SITE ? h('a', { href: '/' }, 'Go back') : h('a', { href: '/associations' }, 'See all associations');
  const org = await store.getOrg(orgId);
  if (!org || ['suspended', 'closed'].includes(org.plan)) return h('p', { class: 'notice warn' }, 'We could not find that association. ', back);
  const set = joinSettings(org);
  // Invited by this association: the same form, to accept with. An invitation stands even when joining is closed.
  if (isReadOnly(org)) return h('p', { class: 'notice warn' }, `${org.name} is read-only at the moment, so nobody can join it now. `, back);
  const invite = await store.getInvite(orgId, S.user.email);
  if (!invite && !set.open) return h('p', { class: 'notice warn' }, `${org.name} is not taking new umpires through Square Ump right now. `, back);

  let profile = (await store.getProfile(S.user.email)) || {};
  const own = profile;
  // Their own latest details; someone new to Square Ump, with none yet, gets what the association uploaded to check.
  const hasOwn = ['phone', 'dob', 'address', 'accreditation', 'accreditationProvider'].some(k => profile[k]);
  const uploaded = Object.fromEntries(Object.entries((invite && invite.details) || {}).filter(([, v]) => v));
  if (invite && !hasOwn) profile = { ...uploaded, ...profile };
  const nm = nameParts(profile);
  const first = h('input', { required: true, ...NAME_RULE, value: nm.firstName || '', autocomplete: 'given-name' });
  const last = h('input', { required: true, ...NAME_RULE, value: nm.lastName || '', autocomplete: 'family-name' });
  const fields = joinFieldsFor(org);
  const had = (invite && invite.answers) || profile.answers || {};
  const req = f => (f.level === 'required' ? { required: true } : {});
  const inputs = fields.map(f => ({ f, el: !f.custom
    ? (f.list ? providerInput(profile[f.key] || '', { 'data-field': f.key, required: f.level === 'required' })
      : h('input', { type: f.type, value: profile[f.key] || '', autocomplete: f.autocomplete || 'off', 'data-field': f.key,
      ...(f.level === 'required' ? { required: true } : {}) }))
    : f.type === 'text' ? h('input', { type: 'text', value: had[f.key] || '', 'data-field': f.key, ...req(f) })
    : h('select', { 'data-field': f.key, ...req(f) }, h('option', { value: '' }, 'Choose…'),
      (f.type === 'yesno' ? ['Yes', 'No'] : f.options).map(o => h('option', { value: o, selected: had[f.key] === o }, o))) }));

  holdTo(first, nameProblem, nameParts(own).firstName || ''); holdTo(last, nameProblem, nameParts(own).lastName || '');
  for (const { f, el } of inputs) if (f.fixed) holdTo(el, f.key === 'phone' ? mobileProblem : birthProblem, own[f.key] || '');

  const btn = h('button', { class: 'btn primary wide' + (invite ? ' invite-yes' : ''), type: 'submit' }, invite ? 'Accept and join' : set.membershipRequired ? 'Request to join' : `Join ${org.name}`);
  // Mobile and date of birth are short: side by side when one follows the other (one under the other on a phone).
  const short = i => fields[i] && (fields[i].key === 'phone' || fields[i].key === 'dob');
  const form = h('form', { class: 'join-form', onsubmit: busy(btn, async e => {
    e.preventDefault();
    const details = { email: S.user.email, firstName: cleanName(first.value), lastName: cleanName(last.value) };
    details.name = fullName(details.firstName, details.lastName);
    const answers = {};
    for (const { f, el } of inputs) { if (f.custom) { if (el.value.trim()) answers[f.key] = el.value.trim(); } else details[f.key] = f.key === 'phone' ? cleanMobile(el.value) : el.value.trim(); }
    if (Object.keys(answers).length) details.answers = answers;
    const missing = missingJoinDetails(org, details);
    if (missing.length) { toast(`Please fill in: ${missing.join(', ')}`, 'err'); return; }
    if (invite) {
      await store.answerInvitation(orgId, true, details);
      toast(`You have joined ${org.name}`, 'ok');
      if (SITE) { location.assign(`${mainOrigin()}/my?org=${encodeURIComponent(orgId)}`); return; }
      await ctx.refreshUser();
      ctx.go('/my');
      return;
    }
    await store.joinOrg(orgId, details);
    toast(set.membershipRequired ? `Request sent to ${org.name}` : `You have joined ${org.name}`, 'ok');
    // On the association's own address: their pages are on the main one, where it now shows as waiting (or open to answer).
    if (SITE) { location.assign(`${mainOrigin()}/my?org=${encodeURIComponent(orgId)}`); return; }
    // Already in an association: stay put. My Availability shows every association they are in, the new one included.
    if (S.org) { await ctx.refreshUser(); ctx.go('/my'); return; }
    await ctx.chooseOrg(orgId);                      // their first association
    ctx.go('/my');                                   // where they see it: waiting for approval, or availability to give straight away
  }) },
  h('label', { class: 'half' }, 'First name', first), h('label', { class: 'half' }, 'Last name', last),
  inputs.map(({ f, el }, i) => h('label', { class: short(i) && (short(i - 1) || short(i + 1)) ? 'half' : '' }, h('span', {}, f.label, f.level === 'optional' && h('span', { class: 'join-opt' }, ' (optional)')), el)),
  h('div', { class: 'join-btns' }, btn, h('a', { class: 'btn', href: SITE ? '/' : invite ? invitedFrom() : '/associations' }, 'Back')));
  return authPage({ association: true, long: true }, siteTile(org),
    h('div', { class: 'auth-head' }, h('h1', {}, invite ? `Join ${org.name}` : 'Become a member'), !invite && h('p', {}, set.membershipRequired
      ? 'Send your details to the association. The association will approve your request.'
      : 'Send your details to the association. You can give your availability straight away.')),
    form, h('p', { class: 'auth-who' }, `Signed in as ${S.user.email}. `, h('button', { class: 'link', type: 'button', onclick: ctx.signOut }, 'Sign out')));
}

// ---------- on My availability: the other associations ----------
// The ones waiting for approval, and the ones not joined yet. Nothing at all when there is nothing to show.
export async function otherAssociationsCard(ctx, skipId) {
  const { store, S } = ctx;
  const [orgs, standings] = await Promise.all([store.listJoinableOrgs(), store.listStandings(S.user.email)]);
  const have = new Set(standings.filter(x => x.u).map(x => x.orgId));       // admins who have not joined still get a Join button
  const toJoin = orgs.filter(o => !have.has(o.id) && o.id !== skipId && joinSettings(o).open).sort(byName);
  // The ones that have invited them come first, open to answer even where joining is closed.
  const known = new Map([...(S.myOrgs || []), ...orgs].map(o => [o.id, o]));
  const invited = standings.filter(x => invitedBy(x) && x.orgId !== skipId).map(x => known.get(x.orgId)).filter(Boolean).sort(byName);
  if (!toJoin.length && !invited.length) return null;
  const row = (o, button) => h('li', { class: 'org-row', 'data-org': o.id }, h('strong', { class: 'assoc-name' }, orgLabel(o, 40)), button(o));
  return h('section', { class: 'card other-associations' }, h('h2', {}, 'Other associations'),
    h('ul', { class: 'plain org-list' }, invited.map(o => row(o, invitedBtn)), toJoin.map(o => row(o, joinBtn))));
}

// The wait itself, shown in place of the availability form on a pending request.
export function pendingCard(ctx, u) {
  const { store } = ctx;
  const org = store.org;
  return h('section', { class: 'card pending-card' },
    h('div', { class: 'avail-head' }, h('h2', {}, orgLabel(org, 40))),
    h('p', {}, ctx.S.isAdmin && h('span', { class: 'chip ' + JOIN_STATUS_CHIP.officer }, JOIN_STATUS_LABEL.officer), ' ', h('span', { class: 'chip warn' }, 'Waiting for approval')),
    h('p', {}, 'Your request to join was sent', u && u.createdAt ? ` on ${fmtWhen(u.createdAt)}` : '', '. The association has to approve it before you can give your availability. We will show your availability here as soon as they do.'),
    ctx.S.isAdmin && h('p', { class: 'muted small' }, 'You are an admin here, so you can approve yourself on the Members page.'),
    h('p', {}, cancelButton(ctx, org)));
}

