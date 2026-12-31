// The Minutes tab of a meeting, for admins with Meetings: written from the agenda during the meeting or after it, saved for the
// other admins to review, then published to the members invited. Corrected later, they stay published.
// The database keeps the rules and refuses a save over someone else's (save_minutes, supabase/migrations/0069_meeting_minutes.sql).

import { h, setChildren, toast, busy, ask, markFields } from './ui.js';
import { chip, minutesItems } from './views-meetings.js';
import { agendaItems, cleanItems, nameOf } from './meetings.js';

const stamp = iso => { const d = new Date(iso); return `${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}`; };

// saved: { items, version, saved_by, saved_at, published_at }, or null. people(): who attended and apologised, as Attendance has them now.
export function minutesPanel(ctx, m, saved, people) {
  const { store } = ctx;
  const el = h('section', { class: 'card mt-minutes' });
  const head = (...right) => h('div', { class: 'mt-min-head' }, h('h2', {}, 'Minutes'),
    !saved ? chip('Not saved yet') : saved.published_at ? chip('Published', 'ok') : chip('For review', 'amber'),
    saved ? h('span', { class: 'muted small mt-min-saved' }, `Saved by ${saved.saved_by}, ${stamp(saved.saved_at)}`) : null, ...right);
  const readers = m.audience === 'bearers' ? 'The office bearers' : 'Your members';

  const send = async (items, publish) => {
    const words = cleanItems(items);
    if (publish && !await ask(`Publish these minutes?\n\n${readers} can read them, with the names of who attended and who apologised. You can still correct them later.`, { ok: 'Publish' })) return;
    saved = await store.saveMinutes(m.id, words, publish, saved ? saved.version : 0);
    toast(publish ? 'Minutes published' : saved.published_at ? 'Minutes changed' : 'Saved for review', 'ok');
    read();
  };

  function read() {
    const { attended, apologies } = people(), names = (label, list) => h('div', {}, h('strong', {}, `${label} (${list.length})`), h('p', {}, list.length ? list.map(l => nameOf(l.member)).join(', ') : 'None'));
    const pub = h('button', { type: 'button', class: 'btn primary' }, 'Publish');
    pub.onclick = busy(pub, () => send(saved.items, true));
    setChildren(el, head(), h('div', { class: 'mt-min-names' }, names('Attended', attended), names('Apologies', apologies)), minutesItems(saved.items),
      h('div', { class: 'mt-foot' }, saved.published_at ? null : h('span', { class: 'muted small mt-min-note' }, `${readers} can't see these minutes until they are published.`),
        h('button', { type: 'button', class: 'btn', onclick: () => write(saved.items) }, 'Edit minutes'), saved.published_at ? null : pub));
  }

  function write(from) {
    const items = from.map(i => ({ ...i }));
    const body = h('div', { class: 'mt-min-items' });
    const foot = h('div', { class: 'mt-foot' });
    const changed = () => foot.setAttribute('data-unsaved', '');                 // leaving the page asks first
    const row = item => {
      const title = h('input', { class: 'mt-min-title', value: item.title, maxlength: 200, placeholder: 'Heading', 'aria-label': 'Heading', oninput: e => { item.title = e.target.value; changed(); } });
      const text = h('textarea', { rows: 3, maxlength: 5000, placeholder: 'Notes', 'aria-label': 'Notes', oninput: e => { item.text = e.target.value; changed(); } }, item.text);
      const box = h('div', { class: 'mt-min-item' }, h('div', { class: 'mt-min-line' }, title,
        h('button', { type: 'button', class: 'link', onclick: async () => {
          if (item.text.trim() && !await ask(`Remove “${item.title.trim() || 'this item'}” and its notes?`, { ok: 'Remove', danger: true })) return;
          items.splice(items.indexOf(item), 1); box.remove(); changed();
        } }, 'Remove')), text);
      item.el = title;
      return box;
    };
    const go = publish => async () => {
      if (!markFields(items.filter(i => i.text.trim() && !i.title.trim()).map(i => [i.el, '']))) return;
      if (!cleanItems(items).some(i => i.text)) { toast('Write some notes first.', 'err'); return; }
      await send(items, publish);
    };
    const save = h('button', { type: 'button', class: 'btn primary' }, saved && saved.published_at ? 'Save changes' : 'Save for review'), pub = h('button', { type: 'button', class: 'btn' }, 'Publish');
    save.onclick = busy(save, go(false)); pub.onclick = busy(pub, go(true));
    setChildren(body, items.map(row));
    setChildren(foot, saved ? h('button', { type: 'button', class: 'btn', onclick: async () => {
      if (!foot.hasAttribute('data-unsaved') || await ask('Discard your changes to the minutes?', { ok: 'Discard', danger: true })) read();
    } }, 'Cancel') : null, saved && saved.published_at ? null : pub, save);
    setChildren(el, head(), body, h('button', { type: 'button', class: 'btn mt-min-add', onclick: () => {
      if (items.length >= 60) { toast('That is as many items as minutes can have.', 'err'); return; }
      const item = { title: '', text: '' }; items.push(item); body.append(row(item)); item.el.focus(); changed();
    } }, '+ Add item'), foot);
  }

  if (saved) read(); else { const a = agendaItems(m.agenda); write(a.length ? a : [{ title: '', text: '' }]); }
  return { el, saved: () => saved, refresh: () => { if (saved && !el.querySelector('.mt-min-items')) read(); } };
}
