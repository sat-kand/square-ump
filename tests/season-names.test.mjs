// The season names offered when an officer starts a new season: Summer runs September to March, Winter April to August.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seasonNames, suggestSeasons } from '../js/added-dates.js';

test('a date in September to December is in that summer, then the next winter', () => {
  assert.deepEqual(seasonNames('2026-12-20'), ['Summer 2026/27', 'Winter 2027', 'Summer 2027/28']);
  assert.deepEqual(seasonNames('2026-09-01'), ['Summer 2026/27', 'Winter 2027', 'Summer 2027/28']);
});

test('a date in January to March is still in the summer that began the year before', () => {
  assert.deepEqual(seasonNames('2027-03-31'), ['Summer 2026/27', 'Winter 2027', 'Summer 2027/28']);
});

test('a date in April to August is in that winter, then the next summer', () => {
  assert.deepEqual(seasonNames('2027-04-01'), ['Winter 2027', 'Summer 2027/28', 'Winter 2028']);
  assert.deepEqual(seasonNames('2026-08-31'), ['Winter 2026', 'Summer 2026/27', 'Winter 2027']);
});

test('the summer that turns a century has a two-digit end year', () => {
  assert.deepEqual(seasonNames('2099-10-01').slice(0, 1), ['Summer 2099/00']);
});

test('the current season and the next are offered, or the next two when the current one has just ended', () => {
  assert.deepEqual(suggestSeasons('2026-12-20', null), ['Summer 2026/27', 'Winter 2027']);
  assert.deepEqual(suggestSeasons('2026-12-20', 'Winter 2026'), ['Summer 2026/27', 'Winter 2027']);
  assert.deepEqual(suggestSeasons('2027-03-30', 'summer 2026/27'), ['Winter 2027', 'Summer 2027/28']);
});
