// One of a person's associations, opened from My profile: the meetings held while they were a member, by membership year, and
// each one's agenda and published minutes. Also for associations they have left, were suspended from or did not renew with.
// The database decides what they get (my_association and my_meeting, supabase/migrations/0069_meeting_minutes.sql).

import { h, setChildren, titleBar, emptyState } from './ui.js';
import { fmtDay } from './logic.js';
import { orgLabel } from './org-logo.js';
import { yearName } from './membership-year.js';
import { statusOf, fmtTime } from './meetings.js';
import { chip, whereLine, minutesItems } from './views-meetings.js';
import { myAssociations, associationChip, leaveButton } from './views-join.js';

const MINE = { in_person: 'You attended in person', online: 'You joined online', apology: 'You sent an apology', absent: 'You were absent' };
// The installed app has its own back arrow in the top bar.
const page = (title, back, ...kids) => h('div', { class: 'narrow-page association-page su-redesign' }, ...titleBar({ title, center: true }),
  h('a', { class: 'assoc-back', href: back.href }, '← ', back.label), ...kids);
const PROFILE = { href: '/profile', label: 'My profile' };
const notYours = () => page('Association', PROFILE, h('section', { class: 'card' }, h('p', { class: 'muted' }, 'There is nothing of yours to see here.')));
const linkTo = (aid, mid) => `/association/${encodeURIComponent(aid)}${mid ? `/meeting/${encodeURIComponent(mid)}` : ''}`;
let shown = {};                                        // the year looked at last, for coming back from a meeting

export async function viewAssociation(ctx, aid) {
  const [a, mine] = await Promise.all([ctx.store.myAssociation(aid), myAssociations(ctx)]);
  if (!a) return notYours();
  const x = [...mine.current, ...mine.past].find(y => y.org.id === aid) || { org: { id: aid, name: a.name } };
  const setting = { membership: { yearStart: a.yearStart } };
  // An office bearers' meeting may be from before they were a member.
  const years = [...new Set([...(a.years || []), ...a.meetings.map(m => m.year)])].sort((p, q) => q - p);
  let year = shown.aid === aid && years.includes(shown.year) ? shown.year : years[0];
  const list = h('div', {});
  const draw = () => {
    shown = { aid, year };
    const rows = a.meetings.filter(m => m.year === year);
    setChildren(list, rows.length ? h('ul', { class: 'plain mt-list card' }, rows.map(m => h('li', {}, h('a', { class: 'mt-row', href: linkTo(aid, m.id) },
      h('span', { class: 'mt-row-date' }, fmtDay(m.date)),
      h('span', { class: 'mt-row-main' }, h('strong', {}, m.title), h('span', { class: 'muted small' }, `${whereLine(m)} · ${MINE[statusOf(m, 'over')]}`)),
      m.audience === 'bearers' ? chip('Office bearers') : null, m.minutes ? chip('Minutes', 'blue') : null))))
      : emptyState(`No meetings in ${yearName(year, setting)}`, 'Meetings show here once they have been held.'));
  };
  draw();
  const pick = h('select', { 'aria-label': 'Year', onchange: e => { year = Number(e.target.value); draw(); } }, years.map(y => h('option', { value: y, selected: y === year }, yearName(y, setting))));
  return page('Association', PROFILE,
    h('section', { class: 'card assoc-head' }, h('div', { class: 'org-main' }, h('strong', { class: 'assoc-name' }, orgLabel(x.org, 40)), associationChip(x)),
      x.member ? leaveButton(ctx, x.org) : null),
    h('div', { class: 'section-head assoc-years' }, h('h2', {}, 'Past meetings'), pick), list);
}

export async function viewPastMeeting(ctx, aid, mid) {
  const m = await ctx.store.myMeeting(aid, mid);
  if (!m) return notYours();
  const names = (label, list) => h('div', { class: 'mt-names' }, h('strong', {}, `${label} (${list.length})`), h('p', {}, list.length ? list.join(', ') : 'None'));
  return page('Meeting', { href: linkTo(aid), label: m.orgName },
    h('section', { class: 'card past-meeting' },
      h('div', { class: 'row-between' }, h('div', {}, h('span', { class: 'muted small' }, m.orgName), h('h2', { class: 'past-meeting-title' }, m.title),
        h('p', { class: 'muted' }, `${fmtDay(m.date)} ${m.date.slice(0, 4)} · ${fmtTime(m.start)} · ${whereLine(m)}`)),
      m.minutes ? h('button', { type: 'button', class: 'btn noprint past-meeting-print', onclick: () => print() }, 'Print') : null),
      h('h3', {}, 'Agenda'), m.agenda ? h('p', { class: 'mt-text' }, m.agenda) : h('p', { class: 'muted' }, 'There was no agenda.'),
      m.minutes ? [h('h3', {}, 'Attendance'), names('Attended', m.attended), names('Apologies', m.apologies),
        h('h3', {}, 'Minutes'), minutesItems(m.minutes),
        h('p', { class: 'muted small' }, `Published ${new Date(m.publishedAt).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`)]
        : [h('h3', {}, 'Minutes'), h('p', { class: 'muted' }, 'No minutes yet.')]));
}
