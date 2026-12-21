import './pdca-groups.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { planMembers, applyMembers, dateFrom, columnsOf, notKept } from '../js/import-members.js';
import { membershipOf } from '../js/logic.js';

const FILE = [
  'First name\tLast name\tEmail\tMobile\tMembership type\tMember since\tStatus',
  'Jane\tSmith\tJ.Smith@Example.com\t0400 000 000\tordinary member\t15/04/2019\tActive',
  'Raj\tKumar\traj@example.com\t\tLife member\t2012\tInactive',
  'Ann\tLee\tann@example.com\t\t\t\t',
  'No\tEmail\t\t\t\t\t',
].join('\n');

test('columns are found by their headings, in any order', () => {
  assert.deepEqual(columnsOf(['Email Address', 'Surname', 'Given name', 'Umpiring?']), { email: 0, lastName: 1, firstName: 2 });
});

test('dates are read the way associations write them', () => {
  assert.deepEqual(['15/04/2019', '2019-4-5', '2012', 'x'].map(dateFrom), ['2019-04-15', '2019-04-05', '2012-01-01', '']);
});

test('a membership file: everyone becomes a member; rows that cannot be read are skipped', () => {
  const plan = planMembers({ text: FILE, members: [] });
  assert.equal(plan.error, '');
  assert.deepEqual(plan.people.map(p => [p.email, p.membership, p.status]), [
    ['j.smith@example.com', undefined, 'new'],
    ['raj@example.com', undefined, 'new'],
    ['ann@example.com', undefined, 'new'],
  ]);
  assert.equal(plan.people[0].memberSince, undefined, 'member since is not read any more');
  assert.equal(plan.bad.length, 1);
});

test('people already on the list: blanks filled in, their own details kept; new, updated or existing', async () => {
  const saved = [];
  const store = { saveUmpire: async u => saved.push(u) };
  const existing = { pid: 'p1', email: 'raj@example.com', firstName: 'Rajesh', lastName: 'K', name: 'Rajesh K', phone: '', approved: true };
  const suspended = { pid: 'p2', email: 'ann@example.com', firstName: 'Ann', lastName: 'Lee', name: 'A Lee', approved: true, suspended: true, active: false };
  const file = FILE.replace('raj@example.com\t\t', 'raj@example.com\t0499 999 999\t');
  const plan = planMembers({ text: file, members: [existing, suspended] });
  assert.deepEqual(plan.people.map(p => [p.email, p.status]), [['j.smith@example.com', 'new'], ['raj@example.com', 'updated'], ['ann@example.com', 'existing']]);
  assert.deepEqual(plan.people[1].changes, ['Mobile'], 'Raj: his blank mobile is filled in; his own name is kept, and a type the association does not have is ignored');
  assert.deepEqual(plan.people[1].kept, ['First Name', 'Last Name']);
  assert.deepEqual([plan.added.length, plan.updated.length, plan.unchanged.length], [1, 1, 1]);
  const res = await applyMembers(store, plan, { newPid: () => 'new' });
  assert.deepEqual(res, { added: 1, updated: 1, unchanged: 1 });
  assert.equal(saved.find(u => u.email === 'ann@example.com'), undefined, 'nothing to change: not written');
  const raj = saved.find(u => u.email === 'raj@example.com');
  assert.deepEqual([raj.name, raj.phone, raj.membership, membershipOf(raj)], ['Rajesh K', '0499 999 999', undefined, 'member']);
  // A mobile they have is kept.
  const p3 = planMembers({ text: file, members: [{ ...existing, phone: '0411' }] });
  assert.deepEqual([p3.people.find(p => p.email === 'raj@example.com').status, p3.people.find(p => p.email === 'raj@example.com').kept], ['existing', ['First Name', 'Last Name', 'Mobile']]);
  const jane = saved.find(u => u.email === 'j.smith@example.com');
  assert.deepEqual([jane.name, membershipOf(jane)], ['Jane Smith', 'member']);
});

test('the old one-line format still works', () => {
  const plan = planMembers({ text: 'Jane, Smith, jane@example.com, 0400 000 000, L1-2284', members: [] });
  assert.deepEqual(plan.people.map(p => [p.firstName, p.lastName, p.email, p.phone, p.accreditation]), [['Jane', 'Smith', 'jane@example.com', '0400 000 000', 'L1-2284']]);
});

test("an association's own form layout (PDCA's membership form) is matched by its headings", async () => {
  const { matchColumns, providerGuess, phoneFrom } = await import('../js/import-members.js');
  const head = ['Email Address', 'First Name', 'Last Name', 'Membership Type:', 'D.O.B(If under 18)', 'Address', 'Contact number', 'Eligibility to umpire?', 'Membership/Card number If passed NSWCUSA'];
  assert.deepEqual(matchColumns(head), { email: 0, firstName: 1, lastName: 2, type: 3, dob: 4, address: 5, phone: 6, accreditationProvider: 7, accreditation: 8 });
  assert.deepEqual(matchColumns(head, { address: '', 'contact number': 'address' }), { email: 0, firstName: 1, lastName: 2, type: 3, dob: 4, address: 6, accreditationProvider: 7, accreditation: 8 }, 'saved choices win, and an ignored column stays ignored');
  assert.deepEqual(['Membership Type:', 'Category', 'Status', 'Active', 'Umpiring?', 'Membership number', 'T-shirt size'].map(notKept), [false, false, true, true, true, false, false]);
  assert.equal(providerGuess('I have passed the NSWCUSA Course'), 'NSW Cricket Umpires & Scorers Association');
  assert.equal(providerGuess('I have passed the PDCUA Course'), 'PDCUA');
  assert.equal(providerGuess('I have obtained Cricket Australia Accreditation'), 'Cricket Australia');
  assert.equal(phoneFrom('423387957'), '0423387957');
  assert.equal(phoneFrom('4.23387957E8'), '0423387957', 'a number a spreadsheet wrote in scientific notation');
  assert.equal(phoneFrom('423387957.0'), '0423387957');
  assert.equal(phoneFrom('0423 387 957'), '0423 387 957', 'a number already written properly is left as it is');
  assert.equal(dateFrom('29289'), '1980-03-09', 'an Excel date number');
});

test('chosen columns and translated answers are used; a first name holding the whole name is trimmed', () => {
  const rows = [['Mail', 'Who', 'Family', 'Course'], ['a@x.com', 'Ann Lee', 'Lee', 'NSWCUSA'], ['b@x.com', 'Bo', 'Ng', 'None']];
  const plan = planMembers({ rows, cols: { email: 0, firstName: 1, lastName: 2, accreditationProvider: 3 }, values: { accreditationProvider: { nswcusa: 'Cricket NSW', none: '' } } });
  assert.equal(plan.error, '');
  assert.deepEqual(plan.people.map(p => [p.firstName, p.lastName, p.accreditationProvider]), [['Ann', 'Lee', 'Cricket NSW'], ['Bo', 'Ng', '']]);
});

test('a mobile stored in scientific notation counts as blank, so the next upload repairs it', () => {
  const rows = [['Email', 'First Name', 'Mobile'], ['a@x.com', 'Ann', '0423 387 957']];
  const had = { email: 'a@x.com', pid: 'p1', name: 'Ann', firstName: 'Ann', phone: '4.23387957E8', active: true, approved: true };
  const fixed = planMembers({ rows, cols: { email: 0, firstName: 1, phone: 2 }, members: [had] });
  assert.equal(fixed.updated.length, 1);
  assert.equal(fixed.updated[0].fills.phone, '0423 387 957');
  const ok = planMembers({ rows, cols: { email: 0, firstName: 1, phone: 2 }, members: [{ ...had, phone: '0400 000 000' }] });
  assert.equal(ok.unchanged.length, 1, 'a proper number is still never overwritten');
});

test('membership types: only the association\'s own are read from the file; anything else comes in as the default', async () => {
  const memberTypes = { default: 'Ordinary Member', types: [{ key: 't1', name: 'Life Member' }] };
  const had = { email: 'raj@example.com', pid: 'p1', name: 'Raj Kumar', firstName: 'Raj', lastName: 'Kumar', approved: true, active: true, membership: 'Existing Member' };
  const plan = planMembers({ text: FILE.replace('Ann\tLee\tann@example.com\t\t', 'Ann\tLee\tann@example.com\t\tFull'), members: [had], memberTypes });
  assert.deepEqual(plan.people.map(p => [p.email, p.membership]), [['j.smith@example.com', ''], ['raj@example.com', 't1'], ['ann@example.com', undefined]]);
  assert.deepEqual(plan.unknownTypes, ['Full']);
  assert.deepEqual(plan.people[1].changes, ['Membership Type']);
  const saved = [];
  await applyMembers({ saveUmpire: async u => saved.push(u) }, plan, { newPid: () => 'new' });
  assert.equal(saved.find(u => u.email === 'raj@example.com').membership, 't1');
});
