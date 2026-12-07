// Methodology § 9: the assumption library is complete and not out of date.
// Run with: node --test tests/assumptions.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../js/assumptions.js');

// Rule A-02. TODAY can be pinned for reproducible runs: LCFP_TODAY=2026-12-05.
const TODAY = new Date(process.env.LCFP_TODAY || Date.now());

test('every assumption carries value, unit, scope, source, as-of date and review period', () => {
  for (const a of A.items) {
    for (const k of ['id', 'value', 'unit', 'scope', 'source', 'url', 'asOf', 'cadenceMonths', 'graceDays', 'cadence']) {
      assert.ok(a[k] !== undefined && a[k] !== '', `${a.id} is missing ${k}`);
    }
    assert.match(a.url, /^https:\/\//, `${a.id} url`);
  }
});

// Rule A-02: update as often as the source publishes.
function dueDate(a) {
  // A source without a publishing schedule is checked again from the day it was last verified.
  const due = new Date(a.periodic === false ? a.verifiedOn : a.asOf);
  due.setMonth(due.getMonth() + a.cadenceMonths);
  due.setDate(due.getDate() + a.graceDays);
  return due;
}

test('no assumption is older than its source\'s next release (rule A-02)', () => {
  for (const a of A.items) {
    const due = dueDate(a);
    assert.ok(TODAY <= due, `${a.id}: the source has a newer figure; update by ${due.toISOString().slice(0, 10)}`);
  }
});

test('update cadence matches the source', () => {
  const want = { 'car.salesTaxRate': 6, 'car.insuranceAnnual': 12, 'car.fuelPerMile': 12,
    'car.maintenancePerMile': 12, 'car.milesPerYear': 12, 'car.depreciationAnnual': 12, 'reserve.minMonths': 12, 'debt.burdenRenter': 12, 'debt.burdenHomeowner': 12 };
  for (const a of A.items) assert.equal(a.cadenceMonths, want[a.id], a.id);
});

test('no inflation rate: every amount is in today\'s dollars (rule C-01)', () => {
  assert.ok(!A.items.some((a) => /inflation|cpi/i.test(a.id)));
});

test('fast-changing rates have no default (rule A-03)', () => {
  const banned = /loan|mortgage|apr|interest/i;
  for (const a of A.items) assert.ok(!banned.test(a.id), `${a.id} should be a user fact, not a default`);
});

test('derived car ownership cost matches its parts', () => {
  // (2098 + 15000 × (0.173 + 0.117)) ÷ 12 = 537.33
  assert.equal(A.carOwnershipMonthly(), 537);
  assert.equal(A.carOwnershipMonthly(8000), Math.round((2098 + 8000 * 0.29) / 12));
});
