'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { applyRules } = require('../src/rules');
const { computeStats, addDays } = require('../src/stats');

const TODAY = '2026-12-17';

const app = (overrides) => ({
  id: Math.random().toString(36).slice(2),
  company: 'Co',
  role: 'Dev',
  status: 'applied',
  followUpOn: null,
  ...overrides,
});

// ---------- rules ----------

test('moving out of the wishlist stamps today as the applied date', () => {
  const changes = applyRules({ status: 'wishlist', appliedOn: null }, { status: 'applied' }, TODAY);
  assert.equal(changes.appliedOn, TODAY);
});

test('an existing applied date is never overwritten', () => {
  const changes = applyRules({ status: 'wishlist', appliedOn: '2026-11-01' }, { status: 'interview' }, TODAY);
  assert.equal(changes.appliedOn, undefined);
});

test('wishlist items stay without an applied date', () => {
  assert.deepEqual(applyRules({}, { status: 'wishlist' }, TODAY), { status: 'wishlist' });
});

test('creating directly as applied also gets a date', () => {
  assert.equal(applyRules({}, { status: 'applied' }, TODAY).appliedOn, TODAY);
});

// ---------- stats ----------

test('addDays handles month and year boundaries', () => {
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
  assert.equal(addDays('2028-02-27', 2), '2028-02-29'); // leap year
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('empty pipeline yields zeros and null rates (no divide-by-zero)', () => {
  const stats = computeStats([], TODAY);
  assert.equal(stats.total, 0);
  assert.equal(stats.interviewRate, null);
  assert.equal(stats.offerRate, null);
  assert.deepEqual(stats.overdue, []);
});

test('counts by status and calculates rates over submitted applications only', () => {
  const apps = [
    app({ status: 'wishlist' }),
    app({ status: 'wishlist' }),
    app({ status: 'applied' }),
    app({ status: 'applied' }),
    app({ status: 'interview' }),
    app({ status: 'offer' }),
    app({ status: 'rejected' }),
    app({ status: 'rejected' }),
  ];
  const stats = computeStats(apps, TODAY);
  assert.equal(stats.total, 8);
  assert.equal(stats.submitted, 6);
  assert.deepEqual(stats.byStatus, { wishlist: 2, applied: 2, interview: 1, offer: 1, rejected: 2 });
  assert.equal(stats.interviewRate, 33); // (1 interview + 1 offer) / 6
  assert.equal(stats.offerRate, 17); // 1 / 6
});

test('overdue and upcoming follow-ups are split, windowed and sorted', () => {
  const apps = [
    app({ company: 'Late B', followUpOn: '2026-12-10' }),
    app({ company: 'Late A', followUpOn: '2026-12-01' }),
    app({ company: 'Today', followUpOn: TODAY }),
    app({ company: 'Edge', followUpOn: '2026-12-24' }), // exactly 7 days out
    app({ company: 'Too far', followUpOn: '2026-12-25' }),
  ];
  const stats = computeStats(apps, TODAY);
  assert.deepEqual(stats.overdue.map((a) => a.company), ['Late A', 'Late B']);
  assert.deepEqual(stats.upcoming.map((a) => a.company), ['Today', 'Edge']);
});

test('only applied and interview items are chased', () => {
  const apps = [
    app({ status: 'offer', followUpOn: '2026-12-01' }),
    app({ status: 'rejected', followUpOn: '2026-12-01' }),
    app({ status: 'wishlist', followUpOn: '2026-12-01' }),
    app({ status: 'interview', followUpOn: '2026-12-01', company: 'Chase me' }),
  ];
  assert.deepEqual(computeStats(apps, TODAY).overdue.map((a) => a.company), ['Chase me']);
});
