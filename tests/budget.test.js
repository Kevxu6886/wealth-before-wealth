// Reverse budgets on random plans whose goals interact (QA-01).
// 1. The engine returns the same amounts as the reference model.
// 2. Every amount returned passes every test (the promise in methodology 10.22).
// 3. No budget is above the largest goal amount the page accepts (BUG-57).
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const data = require('./budget-cases.json');

const passes = (c, x, criterion) => {
  const o = { horizon: c.horizon, minReserveMonths: c.minReserveMonths || undefined, order: c.order || undefined };
  const gs = E.withGoal(c.goals, c.goal, { amount: x });
  const r = E.simulate(c.profile, gs, o);
  if (E.findGoal(r, c.goal).status !== 'onTime' || !E.isSafe(r)) return false;
  const T = E.tailOptions(o);
  const rt = E.simulate(c.profile, gs, T);
  if (E.addsBurden(rt, E.simulate(c.profile, E.withoutGoal(c.goals, c.goal), T))) return false;
  if (o.minReserveMonths && !(E.reserveStatus(c.profile, r, o).ok && E.reserveStatus(c.profile, rt, o).ok)) return false;
  if (criterion === 'noHarm') {
    const base = E.simulate(c.profile, c.goals, o);
    for (const b of base.goals) {
      if (b.id === c.goal || b.reachedMonth === null) continue;
      const a = E.findGoal(r, b.id);
      if (!a || a.reachedMonth === null || a.reachedMonth > b.reachedMonth) return false;
    }
  }
  return true;
};

data.plans.forEach((c, i) => {
  test(`budget plan ${i + 1}: same as the reference model, and the amount passes`, () => {
    const o = { horizon: c.horizon, minReserveMonths: c.minReserveMonths || undefined, order: c.order || undefined };
    const onTime = E.maxAmountOnTime(c.profile, c.goals, c.goal, o);
    const noHarm = E.maxAmountNoHarm(c.profile, c.goals, c.goal, o);
    assert.equal(onTime, c.expected.onTime);
    assert.equal(noHarm, c.expected.noHarm);
    for (const [v, k] of [[onTime, 'onTime'], [noHarm, 'noHarm']]) {
      if (v === null) continue;
      assert.ok(Number.isInteger(v) && v >= 0 && v <= E.MAX_BUDGET);
      assert.ok(passes(c, v, k), `${k} budget ${v} must pass`);
    }
  });
});

test('no budget above the largest goal amount the page accepts (BUG-57)', () => {
  const p = { monthlyIncome: 1000000, incomeGrowth: 0, essentialExpenses: 1000, debtPayment: 0, savings: 100000000,
    emergencyMonths: 3, annualRate: 0, commitments: [] };
  const g = [{ id: 'A', dimension: 'life', amount: 0, month: 120, priority: 1 }];
  assert.equal(E.maxAmountOnTime(p, g, 'A', { horizon: 120 }), 100000000);
  assert.equal(E.maxAmountOnTime(p, g, 'A', { horizon: 120 }, 'theory'), 100000000);
});
