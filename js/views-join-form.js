// Settings › Membership Form: who can join, and what they are asked, laid out like the match report form. The standard
// details (mobile, date of birth...) and the association's own questions are one list: moved up and down, edited, or
// removed to the question bank and added back. Every change is saved as it is made.

import { h, setChildren, toast, ask, popup, markFields, copyText } from './ui.js';
import { joinLink } from './sites.js';
import { joinSettings, joinFieldsFor, joinBank, JOIN_FIELDS, DEFAULT_JOIN_FIELDS, QUESTION_TYPES, customQuestions } from './logic.js';
import { applyOrg } from './org-setup.js';
import { formQuestions, bankQuestions } from './views-reports.js';

const typeOf = f => !f.custom ? (f.type === 'date' ? 'Date' : f.key === 'accreditationProvider' ? 'Choose from a list' : 'Short answer') : QUESTION_TYPES.find(([k]) => k === f.type)[1];
const subOf = f => [typeOf(f), f.type === 'choice' && `${f.options.length} choice${f.options.length === 1 ? '' : 's'}`, f.level === 'required' ? 'Required' : 'Optional'].filter(Boolean).join(' · ');

// `after`: the cards shown between who may join and what they are asked (membership types and year).
export function viewJoinForm(ctx, after = []) {
  const { store } = ctx;
  const root = h('div', { class: 'rep-form-page' });
  let set = joinSettings(store.org);
  const save = async (next, msg) => {
    const prev = set;
    set = joinSettings({ joining: next });
    draw();
    try {
      await store.saveOrg({ joining: next, updatedAt: new Date().toISOString() });
      applyOrg(store.org);
      toast(msg, 'ok');
    } catch (e) { set = prev; draw(); toast(e.message || 'Could not save that. Please try again.', 'err'); }
  };

  function draw() {
    const org = { joining: set };
    const qs = joinFieldsFor(org), bank = joinBank(org);
    const order = qs.map(f => f.key);
    const strip = ({ custom, ...q }) => q;
    const move = (i, d) => { const o = [...order]; [o[i], o[i + d]] = [o[i + d], o[i]]; save({ ...set, order: o }, 'Order saved'); };
    const remove = async f => {
      if (!await ask(`Remove "${f.label}" from the form?\n\nIt stays in the question bank, so you can add it back.`, { ok: 'Remove', danger: true })) return;
      const next = { ...set, order: order.filter(k => k !== f.key) };
      if (f.custom) { next.custom = set.custom.filter(q => q.key !== f.key); next.bank = [...set.bank, strip(f)]; }
      else next.fields = { ...set.fields, [f.key]: 'off' };
      save(next, 'Question removed');
    };
    const add = f => {
      const next = { ...set, order: [...order, f.key] };
      if (f.custom) { next.bank = set.bank.filter(q => q.key !== f.key); next.custom = [...set.custom, strip(f)]; }
      else next.fields = { ...set.fields, [f.key]: DEFAULT_JOIN_FIELDS[f.key] };
      save(next, `Added "${f.label}"`);
    };
    const drop = async f => {
      if (!await ask(`Delete "${f.label}" for good? Answers members have already given are no longer shown.`, { ok: 'Delete', danger: true })) return;
      save({ ...set, bank: set.bank.filter(q => q.key !== f.key) }, 'Question deleted');
    };
    const url = joinLink(store.org);                     // what an association sends its umpires
    const invite = h('div', { class: 'link-row' }, h('span', { class: 'link-label' }, 'Invitation link'), h('strong', {}, url.replace(/^https?:\/\//, '')),
      h('button', { class: 'btn small', type: 'button', 'aria-label': 'Copy invitation link', onclick: async () => { const ok = await copyText(url); toast(ok ? 'Link copied' : 'Could not copy', ok ? 'ok' : 'err'); } }, 'Copy'));
    const sw = (checked, title, hint, onchange) => h('label', { class: 'rep-switch' }, h('input', { type: 'checkbox', checked, onchange }),
      h('span', {}, h('strong', {}, title), hint && h('span', { class: 'muted small' }, hint)));
    setChildren(root,
      h('section', { class: 'card join-switches' },
        h('h2', {}, 'Membership form'),
        invite,
        sw(set.open, 'Open for new members', null, e => save({ ...set, open: e.target.checked }, e.target.checked ? 'Open for new members' : 'Closed to new members')),
        sw(!set.membershipRequired, 'Membership is not required to umpire', 'When ticked, umpires give their availability as soon as they join, and you can allocate them before you approve them. When not ticked, they wait for your approval first.',
          e => save({ ...set, membershipRequired: !e.target.checked }, 'Saved'))),
      ...after,
      h('section', { class: 'card' },
        h('div', { class: 'row-between' }, h('h2', {}, `Questions on the form · ${qs.length}`),
          h('button', { class: 'btn primary', type: 'button', onclick: () => edit(null) }, 'Add your own question')),
        h('p', { class: 'muted small' }, 'First name, last name and email are always asked for.'),
        qs.length ? formQuestions(qs, { sub: subOf, own: f => f.custom, move, edit, remove })
          : h('p', { class: 'muted' }, 'No other questions. Add some from the question bank below, or write your own.')),
      h('section', { class: 'card' },
        h('h2', {}, 'Question bank'),
        h('p', { class: 'muted small' }, 'Questions you are not asking. Add one and it goes to the end of the form; you can edit it there.'),
        bank.length ? bankQuestions(bank, { sub: subOf, own: f => f.custom, add, drop })
          : h('p', { class: 'muted' }, 'Every question in the bank is on the form.')));
  }

  // A standard detail fills in the member's own record, so only whether it is required can change.
  function edit(f) {
    const own = !f || f.custom;
    const req = h('input', { type: 'checkbox', checked: !!f && f.level === 'required' });
    const label = h('input', { type: 'text', value: f ? f.label : '', required: true, maxlength: 80, disabled: !own });
    const type = h('select', {}, QUESTION_TYPES.map(([k, t]) => h('option', { value: k, selected: !!f && f.type === k }, t)));
    const rows = h('div', { class: 'rep-choices' });
    const addRow = (text = '') => {
      const row = h('div', { class: 'rep-choice plain-choice' }, h('input', { type: 'text', value: text, maxlength: 60, 'aria-label': 'Choice' }),
        h('button', { type: 'button', class: 'btn small icon danger', 'aria-label': 'Remove this choice', onclick: () => row.remove() }, '\u00d7'));
      rows.append(row);
      return row;
    };
    const had = (f && f.options) || [];
    (had.length ? had : ['', '']).forEach(o => addRow(o));
    const choices = h('div', { class: 'rep-choice-box' }, h('span', { class: 'rep-lab' }, 'Choices'), rows,
      h('div', {}, h('button', { type: 'button', class: 'btn small', onclick: () => addRow().querySelector('input').focus() }, 'Add a choice')));
    // The first two choices are needed, so they are marked together with an empty question.
    type.onchange = () => { choices.hidden = type.value !== 'choice'; [...rows.querySelectorAll('input')].slice(0, 2).forEach(i => { i.required = !choices.hidden; }); };
    type.onchange();
    const err = h('p', { class: 'form-err', role: 'alert', hidden: true });
    const fail = t => { err.textContent = t; err.hidden = false; };
    const pop = popup('rep-edit', f ? 'Edit question' : 'Add your own question',
      h('form', { class: 'rep-edit-form', onsubmit: e => {
        e.preventDefault();
        const level = req.checked ? 'required' : 'optional';
        if (!own) { pop.close(); save({ ...set, fields: { ...set.fields, [f.key]: level } }, 'Question saved'); return; }
        const text = label.value.trim();
        const options = [...new Set([...rows.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean))];
        if (!text) return fail('Write the question.');
        if ([...JOIN_FIELDS, ...set.custom, ...set.bank].some(q => q.key !== (f && f.key) && q.label.toLowerCase() === text.toLowerCase())) return fail('That question is already on the form or in the question bank.');
        if (type.value === 'choice' && options.length < 2) { fail('Add at least two choices.'); markFields([...rows.querySelectorAll('input')].filter(i => !i.value.trim()).map(i => [i, ''])); return; }
        const [q] = customQuestions([{ key: f ? f.key : 'q' + Date.now().toString(36), label: text, type: type.value, options, level }]);
        pop.close();
        save({ ...set, custom: f ? set.custom.map(x => (x.key === q.key ? q : x)) : [...set.custom, q] }, f ? 'Question saved' : 'Question added');
      } },
        h('label', {}, 'Question', label),
        own && h('label', {}, 'Answer type', type),
        own && choices,
        h('label', { class: 'rep-check' }, req, h('span', {}, 'Required')),
        err,
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => pop.close() }, 'Cancel'),
          h('button', { class: 'btn primary', type: 'submit' }, f ? 'Save question' : 'Add question'))));
    if (own) label.focus();
  }

  draw();
  return root;
}
