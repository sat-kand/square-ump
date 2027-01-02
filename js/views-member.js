// A member's full profile, for the appointments officer.
//
// Everything here is from this association only (details, availability, appointments, pull-outs),
// except one card: memberships with other associations. That card shows only the membership itself
// (association, active or not), never another association's availability or games.

import { h, NAME_RULE, providerInput, holdTo, toast, setChildren, busy, todayLocal, ask, popup, titleBar } from './ui.js';
import { plainError } from './errors.js';
import { fmtDay, gradeShort, compLabel, compKeyOf, allocFor, publishedAllocFor, gamesOfMember, nameParts, COMPS, availKey, firstGroup, byGame, gameCount, membershipOf, standingOf, cleanName, nameProblem, cleanMobile, mobileProblem, birthProblem, bearerTitle, renewalPending, suspendedBefore, memberTypes, MEMBER_CHANGE, joinSettings, isGone } from './logic.js';
import { membershipYear, yearName, yearRange } from './membership-year.js';
import { myAssociationsList, associationSections, shareNotices } from './views-join.js';
import { phoneFrom } from './import-members.js';
import { can, isFullAdmin } from './perms.js';
import { memberMeetingsCard } from './views-meetings.js';

const pct = x => `${Math.round(x * 100)}%`;
// A date with its year, for things that can be years ago: "1 Oct 2014".
const fmtLong = d => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ORDER = { map: f => COMPS.map(c => c.key).map(f) };   // the association's groups, in its order
const ymd = iso => (iso || '').slice(0, 10);

// The same page serves a member looking at their own profile (`self`): read-only, only what was
// published to them, with a link to edit their own details.
export async function viewMember(ctx, pid, { self = false } = {}) {
  const { store } = ctx;
  const today = todayLocal();
  const [u, season] = await Promise.all([self ? ctx.S.umpire : store.getUmpireByPid(pid), store.getSeason()]);
  if (!u) return h('p', { class: 'notice warn' }, 'Member not found. ', h('a', { href: '/members' }, 'Back to members'));
  // An admin without Members (Allocate only) sees the profile and the mobile number, but not the date of
  // birth or address, and changes nothing. The database gives them no more (member_card, migration 0033).
  const manage = self || (can(ctx.S, 'members') && !isGone(u));
  const editAvail = !self && can(ctx.S, 'allocate') && !isGone(u);

  // Everything at once: one round trip's wait, not one after another.
  const [avail, rounds, withdrawals, othersRaw, meetingsCard, years] = await Promise.all([
    season ? store.getAvailability(season.id, u.email) : null,
    store.listRounds(),
    !self && store.listWithdrawals ? store.listWithdrawals() : [],
    store.listMemberships ? store.listMemberships(u.email).catch(e => { console.error('memberships', e); return []; }) : [],
    self ? null : memberMeetingsCard(ctx, u),                                    // only for admins with Meetings
    store.listYearsOf(u.email).catch(e => { console.error('membership years', e); return []; }),
  ]);

  // ---- appointments in this association: every round, every game day they are in
  const appts = [];
  const gameById = new Map();
  const shown = rounds.filter(r => !self || r.published);    // members only ever see published rounds
  const gamesBy = await gamesOfMember(store, u.pid, shown, self ? ((avail && avail.declined) || []).map(x => x.gameId) : []);
  for (const r of shown) {
    const games = gamesBy.get(r.id) || [];
    for (const g of games) gameById.set(g.id, g);
    for (const g of games) {
      if (g.removed) continue;
      for (const d of g.days) {
        const onBoard = !self && allocFor(g, d.date).find(a => a && a.p === u.pid);
        const given = r.published && publishedAllocFor(r, g, d.date).find(a => a && a.p === u.pid);
        if (!onBoard && !given) continue;
        appts.push({ r, g, d, published: !!given, pu: !!((given || onBoard) || {}).pu });
      }
    }
  }
  appts.sort((a, b) => a.d.date.localeCompare(b.d.date));
  // A game goes to Past Appointments once its last day is over: a two-day game stays upcoming until day 2 is played.
  const upcoming = appts.filter(a => gameEnd(a.g) >= today);
  const past = appts.filter(a => gameEnd(a.g) < today && a.published);
  const gamesUmpired = new Set(past.map(a => a.g.id)).size;            // a two-day game counts once

  // ---- pull-outs and how reliably they keep published games
  const mine = withdrawals.filter(w => w.pid === u.pid || w.email === u.email);
  const label = g => (g ? `${gradeShort(g.grade)}: ${g.home.name} v ${g.away.name}` : '');
  const pulls = (self
    // A member sees the games they said they couldn't do, from their own record.
    ? ((avail && avail.declined) || []).map(x => ({ gameId: x.gameId, date: x.date, at: x.at, label: label(gameById.get(x.gameId)) }))
    : mine.flatMap(w => (w.games || []).map(ref => ({ ...ref, at: w.createdAt, restored: !!ref.restored }))))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  // By game: a two-day game, kept or pulled out of, counts once.
  const dropped = gameCount(pulls.filter(p => !p.restored));
  const kept = gameCount(appts.filter(a => a.published));
  const rate = kept + dropped ? kept / (kept + dropped) : null;

  // ---- memberships with other associations
  // Other associations where they are a member now, of any type; asked to join, renewal due, suspended, rejected or past are left out.
  const others = (othersRaw || []).filter(m => m.orgId !== store.org.id && m.active && !m.deactivated && membershipOf(m) === 'member' && !renewalPending(m.org || {}, m));

  // ---- availability this season: every upcoming playing date by competition, from the season calendar
  let rec = avail || (season ? { seasonId: season.id || 'manual', email: u.email, name: u.name, days: {} } : null);
  const byComp = new Map();
  for (const e of (season && season.calendar) || []) {
    const comp = e.comp || firstGroup();
    for (const date of e.dates || []) {
      if (date < today) continue;
      if (!byComp.has(comp)) byComp.set(comp, new Set());
      byComp.get(comp).add(date);
    }
  }
  for (const [k, set] of byComp) byComp.set(k, [...set].sort());
  const picks = ((avail && avail.picks) || []).filter(p => (p.dates || []).some(d => d >= today));

  // ---- layout
  const n = nameParts(u);
  const role = bearerTitle(store.org, u.pid);
  const row = (label, value) => h('div', { class: 'kv' }, h('span', { class: 'muted' }, label), h('span', {}, value || '—'));

  // Clicking a date steps it on, exactly like the officer's Availability sheet, and is marked as theirs.
  const NEXT = { none: 'yes', yes: 'no', no: 'none' };
  const LABEL = { yes: 'Available', no: 'Not available', none: 'No answer' };
  function availLine(c) {
    const dates = byComp.get(c.key);
    const line = h('div', { class: 'avail-line' });
    const draw = () => {
      const v = d => (rec.days || {})[availKey(c.key, d)] || 'none';
      const yes = dates.filter(d => v(d) === 'yes').length, no = dates.filter(d => v(d) === 'no').length;
      setChildren(line,
        h('div', {}, h('strong', {}, c.label), h('span', { class: 'muted' }, ` · ${yes} available · ${no} not available · ${dates.length - yes - no} no answer`)),
        h('div', { class: 'date-chips' }, dates.map(d => {
          const st = v(d);
          const b = h('button', { type: 'button', class: 'chip date-btn ' + ({ yes: 'ok', no: 'no', none: 'muted-chip' })[st], 'data-date': d,
            title: `${fmtDay(d)}: ${LABEL[st]}${(rec.edited || {})[availKey(c.key, d)] ? ' (set by the association)' : ''}. Click to change.` },
            `${fmtDay(d)} ${({ yes: '✓', no: '✗', none: '–' })[st]}`);
          if (!editAvail) { b.disabled = true; b.classList.add('readonly'); return b; }     // shown; changed on My availability, or by an admin who may
          b.onclick = async () => {
            b.disabled = true;
            const key = availKey(c.key, d), to = NEXT[st];
            const days = { ...(rec.days || {}) }, edited = { ...(rec.edited || {}), [key]: true };
            if (to === 'none') delete days[key]; else days[key] = to;
            const next = { ...rec, days, edited, updatedAt: new Date().toISOString() };
            try { await store.saveAvailability(next); rec = next; draw(); }
            catch (e) { console.error(e); toast(e, 'err'); b.disabled = false; }
          };
          return b;
        })));
    };
    draw();
    return line;
  }

  // Membership status: approve or turn down someone who has just registered, suspend a member or lift it.
  const statusBox = h('div', { class: 'status-box' });
  const saveStatus = async (patch, msg) => {
    const was = Object.fromEntries(Object.keys(patch).map(k => [k, u[k]]));
    Object.assign(u, patch);
    try { await store.saveUmpire({ ...u, updatedAt: new Date().toISOString() }); }
    catch (e) { Object.assign(u, was); throw e; }                  // refused: shown as it still is
    drawStatus(); drawHistory();
    toast(msg, 'ok');
  };
  const chip = () => { const s = standingOf(store.org, u); return h('span', { class: 'chip ' + s.chip }, s.label); };
  const pending = () => renewalPending(store.org, u);
  // They have renewed outside Square Ump: this year's renewal, on the type they had or another.
  function markRenewed() {
    const set = memberTypes(store.org), year = membershipYear(store.org);
    const sel = set.types.length ? h('select', {}, h('option', { value: '' }, set.default),
      set.types.map(t => h('option', { value: t.key, selected: t.key === u.membership }, t.name))) : null;
    const go = h('button', { class: 'btn primary', type: 'submit' }, 'Mark as renewed');
    const pop = popup('rep-edit', `Mark ${u.name || u.email} as renewed?`, h('form', { class: 'rep-edit-form', onsubmit: busy(go, async e => {
      e.preventDefault();
      try { await saveStatus({ renewedYear: year, ...(sel ? { membership: sel.value } : {}) }, `Renewed for ${yearName(year, store.org)}`); pop.close(); }
      catch (err) { console.error(err); toast(err, 'err'); }
    }) },
      h('p', {}, `For ${yearName(year, store.org)}, ${yearRange(year, store.org)}. Use this when they have renewed outside Square Ump.`),
      sel && h('label', {}, 'Membership type', sel),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => pop.close() }, 'Cancel'), go)));
  }
  // The type they had each year. This year follows the card above; past years are as the database kept them.
  const historyBox = h('section', { class: 'card year-history' });
  function drawHistory() {
    const now = membershipYear(store.org), set = memberTypes(store.org);
    const typeOf = y => { const t = set.types.find(x => x.key === y.membership);
      return y.membership ? h('span', { class: 'chip type' }, t ? t.name : y.typeName) : h('span', { class: 'chip ok' }, set.default); };
    const row = (year, what) => h('div', { class: 'kv' }, h('strong', {}, yearName(year, store.org)), h('span', {}, what));
    setChildren(historyBox, h('h2', {}, 'Membership history'),
      ['member', 'suspended'].includes(membershipOf(u)) && !suspendedBefore(store.org, u) && row(now, chip()), years.filter(y => y.year < now).map(y => row(y.year, typeOf(y))));
  }
  // A member's type: picked from the association's list (Settings › Membership Form), or just shown when there is nothing to pick.
  const typePicker = () => {
    const set = memberTypes(store.org);
    if (!manage || !set.types.length || pending()) return chip();
    const now = standingOf(store.org, u).key;
    const sel = h('select', { class: 'in-sm type-pick', 'aria-label': 'Membership type' }, h('option', { value: '' }, set.default),
      set.types.map(t => h('option', { value: t.key, selected: t.key === now }, t.name)));
    sel.onchange = busy(sel, () => saveStatus({ membership: sel.value }, 'Saved'));
    return sel;
  };
  function drawStatus() {
    const btn = (label, cls, fn) => { if (!manage) return null; const b = h('button', { type: 'button', class: `btn small ${cls}` }, label); b.onclick = busy(b, fn); return b; };
    const m = membershipOf(u);
    // Their own line: only a Full Admin decides about it, and nobody lifts their own suspension (the database keeps both).
    const own = u.email === (ctx.S.user || {}).email, decides = !own || isFullAdmin(ctx.S);
    const set = (kind, msg) => saveStatus(MEMBER_CHANGE[kind](store.org, u), msg);
    setChildren(statusBox,
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Membership type'), h('div', { class: 'status-line' },
        m === 'member' ? typePicker() : chip(),
        m === 'member' && pending() && btn('Mark as renewed', 'primary', markRenewed),
        m === 'applied' && decides && [btn('Approve', 'primary', () => set('approve', 'Approved as a member')), ' ',
          btn('Reject', 'danger', () => set('reject', 'Application rejected'))],
        m === 'member' && decides && btn('Suspend', 'danger', () => set('suspend', 'Membership suspended')),
        m === 'suspended' && !own && btn('Lift suspension', 'primary', () => set('unsuspend', 'Suspension lifted')),
        (m === 'rejected' || m === 'nonmember') && decides && btn('Approve as member', 'primary', () => set('approve', 'Approved'))),
        own && manage && (m === 'suspended' || !decides) && h('span', { class: 'muted small' }, m === 'suspended' ? 'Another Full Admin can lift it, or Oxley Tech.' : 'Another admin decides about your own membership.')));
  }
  drawStatus(); drawHistory();

  // One row per game, with all its days ("Sat, 28 Nov & Sat, 5 Dec").
  const apptRow = a => h('li', { class: 'row-between' },
    h('span', {}, h('strong', {}, (a.dates || [a.d.date]).map(fmtDay).join(' & ')), ' ', h('span', { class: 'chip' }, compLabel(compKeyOf(a.g))), ' ',
      h('span', { class: 'chip grade' }, gradeShort(a.g.grade)), ` ${a.g.home.name} v ${a.g.away.name}`,
      a.g.days.length > 1 && (a.dates || []).length === 1 ? h('span', { class: 'muted' }, ` · Day ${a.d.day}`) : null),
    h('span', {}, a.pu && h('span', { class: 'chip pu' }, 'Player umpire'), ' ',
      a.d.date >= today && !a.published && h('span', { class: 'chip muted-chip' }, 'Not published yet'),
      !self && h('a', { class: 'muted small', href: `/round/${a.r.id}` }, ' Open')));

  const stat = (big, label) => h('div', { class: 'stat' }, h('strong', {}, big), h('span', { class: 'muted' }, label));

  return h('div', { class: 'member-profile su-redesign' + (self ? '' : ' member-admin') },
    self ? titleBar({ center: true, title: u.name || `${n.firstName} ${n.lastName}`, sub: role, actions: h('a', { class: 'btn primary', href: '/profile/edit' }, 'Edit my details') })
      : titleBar({ title: u.name || `${n.firstName} ${n.lastName}`, sub: role }),

    h('div', { class: 'stats' },
      stat(String(gamesUmpired), gamesUmpired === 1 ? 'Game umpired here' : 'Games umpired here'),
      stat(String(gameCount(upcoming)), 'Upcoming appointments'),
      stat(String(dropped), dropped === 1 ? 'Pull-out' : 'Pull-outs'),
      stat(rate === null ? '—' : pct(rate), 'Fulfilment Rate')),

    h('section', { class: 'card' }, h('h2', {}, 'Membership'),
      row('First name', n.firstName), row('Last name', n.lastName), !isGone(u) && row('Email', u.email), role && row('Office bearer', role),
      !self && u.invite === 'pending' && h('p', { class: 'notice' }, 'Invitation sent. This is what you added; their own details show here once they accept.'),
      isGone(u) ? h('p', { class: 'notice' }, 'This account was deleted. Only the name stays, on the games and reports of that time.')
        : !self && u.detailsHidden && u.invite !== 'pending'
        ? h('p', { class: 'notice' }, 'They already used Square Ump when you added them. Their mobile and other details show here once they share them with you.')
        : [row('Mobile', phoneFrom(u.phone)), manage && [row('Date of birth', fmtLong(u.dob)), row('Address', u.address)],
           row('Accreditation no.', u.accreditation), row('Accreditation provider', u.accreditationProvider)],
      manage && joinSettings(store.org).custom.map(q => row(q.label, (u.answers || {})[q.key])),
      self
        ? [h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Membership type'), h('span', {}, chip())),
           h('p', { class: 'muted small' }, 'The association sets your membership type. Your date of birth, address and mobile are only visible to them.')]
        : [statusBox,
           !isGone(u) && h('p', { class: 'muted small' }, manage ? 'Members keep their own details up to date. You set their membership type.' : 'Members keep their own details up to date.')]),

    (['member', 'suspended'].includes(membershipOf(u)) || years.length > 0) && historyBox,

    !isGone(u) && h('section', { class: 'card' }, h('h2', {}, 'Availability'),
      !season ? h('p', { class: 'muted' }, 'No season set up yet.')
        : !byComp.size && !picks.length ? h('p', { class: 'muted' }, 'No playing dates left this season.')
        : h('div', {},
          self ? h('p', { class: 'muted small' }, 'To change it, go to ', h('a', { href: '/' }, 'My Availability'), '.')
            : editAvail ? h('p', { class: 'muted small' }, 'Click a date to change it: Available → Not available → no answer. Changes you make are marked as set by the officer.') : null,
          ORDER.map(k => COMPS.find(c => c.key === k)).filter(c => c && byComp.has(c.key)).map(c => availLine(c)),
          picks.length > 0 && h('div', { class: 'avail-line' },
            h('div', {}, h('strong', {}, (store.org.playerUmpire && store.org.playerUmpire.title) || 'Player umpire'), h('span', { class: 'muted' }, ` · ${picks.length} game${picks.length === 1 ? '' : 's'} chosen`)),
            h('ul', { class: 'plain muted small' }, picks.map(p => h('li', {}, `${p.dates.map(fmtDay).join(' & ')} · ${gradeShort(p.grade)} · ${p.label}`)))))),

    !isGone(u) && h('section', { class: 'card' }, h('h2', {}, `Upcoming appointments (${gameCount(upcoming)})`),
      upcoming.length ? h('ul', { class: 'plain appt-list' }, byGame(upcoming).map(apptRow)) : h('p', { class: 'muted' }, 'None.')),

    h('section', { class: 'card' }, h('h2', {}, `Past appointments (${gamesUmpired})`),
      past.length ? h('ul', { class: 'plain appt-list' }, byGame([...past].reverse()).map(apptRow)) : h('p', { class: 'muted' }, 'None yet.')),

    h('section', { class: 'card' }, h('h2', {}, `Pull-outs (${gameCount(pulls)})`),
      h('p', { class: 'muted small' }, self ? 'Published games you said you could not do. Fulfilment rate is the share of your published games you kept.' : 'Published games they later said they could not do. Fulfilment rate is the share of their published games they kept.'),
      pulls.length ? h('ul', { class: 'plain appt-list' }, byGame(pulls).map(p => h('li', { class: 'row-between' },
        h('span', {}, h('strong', {}, p.dates.map(fmtDay).join(' & ')), ` ${p.label || ''}`),
        h('span', { class: 'muted small' }, p.restored ? 'Taken back' : p.at ? `Pulled out ${fmtLong(ymd(p.at))}` : 'Pulled out'))))
        : h('p', { class: 'muted' }, 'None.')),

    meetingsCard,

    h('section', { class: 'card' }, h('h2', {}, 'Other associations'),
      h('p', { class: 'muted small' }, self ? 'Your memberships with other associations using Square Ump. Only the membership is shared between them.' : 'Membership only. Their availability and appointments elsewhere are not shared.'),
      others.length ? h('ul', { class: 'plain appt-list' }, others.map(m => h('li', { class: 'row-between' },
        h('span', {}, h('strong', {}, m.orgName || m.orgId)),
        h('span', { class: 'chip ok' }, 'Member'))))
        : h('p', { class: 'muted' }, 'No other memberships on record.')),

    !self && manage && deleteCard());

  // Taking someone off this association's list. Their own record and other memberships stay. Someone who is on a
  // game here (past or upcoming) stays, so the games keep their umpire: suspend them instead.
  function deleteCard() {
    const onGames = gameCount(appts);
    const name = u.name || u.email;
    const btn = h('button', { class: 'btn danger', type: 'button', disabled: onGames > 0 }, 'Delete member');
    btn.onclick = busy(btn, async () => {
      if (!await ask(`Delete ${name} from ${store.org.name || 'this association'}? They come off your Members list and can no longer give availability here. This cannot be undone, but you can add them again later.`, { ok: 'Delete member', danger: true })) return;
      try { await store.deleteUmpire(u.email); }
      catch (e) { console.error(e); toast(`Could not delete ${name}. ${plainError(e)}`, 'err'); return; }
      toast(`${name} deleted from ${store.org.name || 'the association'}`, 'ok');
      if (ctx.refreshPending) ctx.refreshPending();
      ctx.go('/members');
    });
    return h('section', { class: 'card delete-member' }, h('h2', {}, 'Delete member'),
      h('p', { class: 'muted small' }, onGames
        ? `${name} is on ${onGames} game${onGames === 1 ? '' : 's'} here, so they stay on the list to keep those games' umpire. To stop them umpiring, suspend their membership above.`
        : `Takes ${name} off ${store.org.name || 'this association'}'s list. Their own details and memberships with other associations are not affected.`),
      h('p', {}, btn));
  }
}

// ---------------------------------------------------------------------------------------------
// A member's own profile. Personal details are theirs and the same everywhere; everything about a
// membership (status, games, pull-outs, fulfilment) belongs to one association,
// so it is shown per association. Availability and upcoming games are on their home page instead.
export async function viewMyProfile(ctx) {
  const me = ctx.S.umpire;
  const n = nameParts(me);
  const row = (label, value) => h('div', { class: 'kv' }, h('span', { class: 'muted' }, label), h('span', {}, value || '—'));

  const [assocList, share] = await Promise.all([myAssociationsList(ctx).catch(e => { console.warn('associations', e); return null; }), shareNotices(ctx).catch(() => null)]);
  return h('div', { class: 'member-profile' },
    ...titleBar({ center: true, title: me.name || `${n.firstName} ${n.lastName}`, sub: bearerTitle(ctx.store.org, me.pid), actions: h('a', { class: 'btn primary', href: '/profile/edit' }, 'Edit my details') }), share,
    h('section', { class: 'card' }, h('h2', {}, 'My details'),
      row('First name', n.firstName), row('Last name', n.lastName), row('Email', me.email), row('Mobile', phoneFrom(me.phone)),
      row('Date of birth', fmtLong(me.dob)), row('Address', me.address),
      row('Accreditation no.', me.accreditation), row('Accreditation provider', me.accreditationProvider),
      h('p', { class: 'muted small' }, 'Your date of birth, address and mobile are only visible to your associations.')),
    associationSections(assocList, h('p', { class: 'muted' }, 'No memberships yet.')));
}

// The profile of someone who is not a member of any association yet (a new sign-up, or an officer with no
// membership): every detail an association can ask for, as it stands, with a way to add or change any of it.
export async function viewPersonProfile(ctx) {
  const { store, S } = ctx;
  const email = S.user.email;
  const mine = { current: (store.getProfile ? await store.getProfile(email) : null) || {} };
  const FIELDS = [['phone', 'Mobile', 'tel'], ['dob', 'Date of birth', 'date'], ['address', 'Address', 'text'],
    ['accreditation', 'Umpire accreditation number', 'text'], ['accreditationProvider', 'Accreditation provider', 'text']];
  const root = h('div', { class: 'member-profile' });
  const assocList = await myAssociationsList(ctx).catch(e => { console.warn('associations', e); return null; });
  let editing = false;
  const draw = () => {
    const p = mine.current, n = nameParts(p);
    const row = (label, value) => h('div', { class: 'kv' }, h('span', { class: 'muted' }, label), h('span', {}, value || '—'));
    if (!editing) {
      setChildren(root,
        ...titleBar({ center: true, title: p.name || `${n.firstName} ${n.lastName}`.trim() || 'My details',
          actions: h('button', { class: 'btn primary', type: 'button', onclick: () => { editing = true; draw(); } }, 'Edit my details') }),
        h('section', { class: 'card' }, h('h2', {}, 'My details'),
          row('First name', n.firstName), row('Last name', n.lastName), row('Email', email), row('Mobile', phoneFrom(p.phone)),
          row('Date of birth', fmtLong(p.dob)), row('Address', p.address),
          row('Accreditation no.', p.accreditation), row('Accreditation provider', p.accreditationProvider),
          h('p', { class: 'muted small' }, 'Your date of birth, address and mobile are only visible to the associations you join.')),
        associationSections(assocList, h('section', { class: 'card' }, h('p', { class: 'muted' }, 'You are not in an association now.'),
          h('a', { class: 'btn primary', href: '/associations' }, 'Join an association'))));
      return;
    }
    const first = h('input', { required: true, ...NAME_RULE, value: n.firstName, autocomplete: 'given-name' });
    const last = h('input', { required: true, ...NAME_RULE, value: n.lastName, autocomplete: 'family-name' });
    const inputs = FIELDS.map(([k, label, type]) => [k, label, (k === 'accreditationProvider' ? providerInput(p[k] || '') : h('input', { type, value: p[k] || '' }))]);
    holdTo(first, nameProblem, first.value); holdTo(last, nameProblem, last.value);
    for (const [k, , el] of inputs) if (k === 'phone' || k === 'dob') { holdTo(el, k === 'phone' ? mobileProblem : birthProblem, el.value); el.required = !!el.value; }   // once given, not taken off again
    const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Save');
    setChildren(root, ...titleBar({ title: 'Edit my details', center: true }), h('form', { class: 'card narrow', onsubmit: busy(btn, async e => {
      e.preventDefault();
      const next = { email, firstName: cleanName(first.value), lastName: cleanName(last.value), name: `${cleanName(first.value)} ${cleanName(last.value)}`.trim() };
      for (const [k, , el] of inputs) next[k] = k === 'phone' ? cleanMobile(el.value) : el.value.trim();
      await store.saveProfile(next);
      mine.current = { ...mine.current, ...next };
      editing = false; toast('Details saved'); draw();
    }) },
    h('div', { class: 'two-up' }, h('label', {}, 'First name', first), h('label', {}, 'Last name', last)),
    inputs.map(([k, label, el]) => h('label', {}, label + (k === 'accreditationProvider' || p[k] && (k === 'phone' || k === 'dob') ? '' : ' (optional)'), el)),
    h('p', {}, btn, ' ', h('button', { class: 'btn', type: 'button', onclick: () => { editing = false; draw(); } }, 'Cancel'))));
  };
  draw();
  return root;
}

// The last day of a game (day 2 of a two-day game).
function gameEnd(g) { return (g.days || []).reduce((m, d) => (d.date > m ? d.date : m), ''); }
