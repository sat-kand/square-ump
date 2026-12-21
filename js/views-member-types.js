// Settings › Membership Form, top card: the association's membership types (Life Member, Principal Member...), as a row of
// name tags. They are for the admins' records, not a question on the form: a new member starts on the default, and an admin
// changes it on their profile. Every change is saved as it is made. The rules are in logic.js (memberTypes).

import { h, setChildren, toast, busy, popup } from './ui.js';
import { memberTypes, memberTypeProblem, membershipOf } from './logic.js';

const pen = () => { const t = document.createElement('template'); t.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>'; return t.content.firstChild; };

export function memberTypesCard(ctx) {
  const { store } = ctx;
  const root = h('section', { class: 'card type-card' });
  let set = memberTypes(store.org);
  const save = async (next, msg) => {
    const prev = set;
    set = next; draw();
    try { await store.saveOrg({ membership: next, updatedAt: new Date().toISOString() }); toast(msg, 'ok'); }
    catch (e) { set = prev; draw(); toast(e.message || 'Could not save that. Please try again.', 'err'); }
  };

  function draw() {
    const tag = (t, isDefault) => {
      const b = h('button', { type: 'button', class: 'type-tag' + (isDefault ? ' is-default' : ''), 'aria-label': `Edit ${t.name}${isDefault ? ' (default)' : ''}` }, t.name, isDefault && h('small', {}, 'Default'), pen());
      b.onclick = busy(b, () => edit(t, isDefault));
      return b;
    };
    setChildren(root,
      h('h2', {}, 'Membership Types'),
      h('p', { class: 'muted small' }, `For your records only, not asked on the form. New members start as ${set.default}; change it on their profile.`),
      h('div', { class: 'type-tags' }, tag({ key: '', name: set.default }, true), set.types.map(t => tag(t, false)),
        h('button', { type: 'button', class: 'type-tag add', onclick: () => edit(null) }, '+ Add type')));
  }

  // Add one (t null), rename one, or remove one. The default can be renamed but not removed: new members start on it.
  async function edit(t, isDefault = false) {
    const removable = t && !isDefault;
    // How many members have it, read before the pop-up opens so nothing in it moves.
    const n = removable ? (await store.listUmpires()).filter(u => ['member', 'suspended'].includes(membershipOf(u)) && u.membership === t.key).length : 0;
    const name = h('input', { type: 'text', value: t ? t.name : '', required: true, maxlength: 40 });
    const err = h('p', { class: 'form-err', role: 'alert', hidden: true });
    const pop = popup('rep-edit', t ? 'Edit membership type' : 'Add membership type',
      h('form', { class: 'rep-edit-form', onsubmit: e => {
        e.preventDefault();
        const text = name.value.trim();
        const problem = memberTypeProblem(set, text, t ? t.key : null);
        if (problem) { err.textContent = problem; err.hidden = false; return; }
        pop.close();
        if (!t) save({ ...set, types: [...set.types, { key: 't' + Date.now().toString(36), name: text }] }, `Added "${text}"`);
        else if (text !== t.name) save(isDefault ? { ...set, default: text } : { ...set, types: set.types.map(x => (x.key === t.key ? { ...x, name: text } : x)) }, 'Saved');
      } },
        h('label', {}, 'Name', name),
        isDefault && h('p', { class: 'muted small' }, 'New members start with this type, so it can be renamed but not removed.'),
        removable && h('p', { class: 'muted small' }, n ? `${n} member${n === 1 ? ' has' : 's have'} this type. If you remove it, they go back to ${set.default}.` : 'No members have this type.'),
        err,
        h('div', { class: 'modal-actions' },
          removable ? h('button', { class: 'btn danger', type: 'button', onclick: () => { pop.close(); save({ ...set, types: set.types.filter(x => x.key !== t.key) }, `Removed "${t.name}"`); } }, 'Remove')
            : h('button', { class: 'btn', type: 'button', onclick: () => pop.close() }, 'Cancel'),
          h('button', { class: 'btn primary', type: 'submit' }, t ? 'Save' : 'Add type'))));
    name.focus();
  }

  draw();
  return root;
}
