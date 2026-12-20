// The season names offered when an officer starts a new season: Summer runs September to March, Winter April to August.
import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestSeasons } from '../js/added-dates.js';

test('September to December: that summer, then the next winter', () => {
  assert.deepEqual(suggestSeasons('2026-12-20'), ['Summer 2026/27', 'Winter 2027']);
  assert.deepEqual(suggestSeasons('2026-09-01'), ['Summer 2026/27', 'Winter 2027']);
});

test('January to March: still the summer that began the year before, then the winter', () => {
  assert.deepEqual(suggestSeasons('2027-03-31'), ['Summer 2026/27', 'Winter 2027']);
});

test('April to August: that winter, then the next summer', () => {
  assert.deepEqual(suggestSeasons('2027-04-01'), ['Winter 2027', 'Summer 2027/28']);
  assert.deepEqual(suggestSeasons('2026-08-31'), ['Winter 2026', 'Summer 2026/27']);
});

test('the summer that turns a century has a two-digit end year', () => {
  assert.deepEqual(suggestSeasons('2099-10-01'), ['Summer 2099/00', 'Winter 2100']);
});
