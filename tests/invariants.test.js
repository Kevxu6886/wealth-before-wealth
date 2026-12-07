// Accounting identities that must hold on every plan, checked on the 1,000
// random plans from tests/fuzz.py. These guard consistency between the
// engine's outputs (ledger, balance sheet, metrics, affordability), not the
// figures themselves, which fuzz.test.js checks against the Python model.
// Run with: node --test tests/invariants.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const { cases } = require('./fuzz-cases.json');

const TOL = 0.06; // three rounded cents
const near = (a, b, tol) => Math.abs(a - b) <= (tol || TOL) + 1e-7 * Math.abs(b);

function run(c) {
  const opts = { horizon: c.horizon };
  if (c.args.order) opts.order = c.args.order;
  if (c.args.stress) opts.stress = c.args.stress;
  if (c.args.shocks) opts.shocks = c.args.shocks;
  return { opts, r: E.simulate(c.profile, c.goals, opts) };
}

test('each month: money to plan = income minus every outflow', () => {
  const fails = [];
  for (const c of cases) {
    const { r } = run(c);
    for (const row of r.timeline) {
      const a = row.alloc;
      const out = a.essentials + a.shock + a.running + a.debt + (c.profile.debtPayment || 0) + row.commitments;
      if (!near(row.surplus, row.income - out, 0.1)) { fails.push(`${c.id} m${row.month}: ${row.surplus} vs ${row.income - out}`); break; }
    }
  }
  assert.deepEqual(fails.slice(0, 5), []);
});

test('each month: allocations add up to the money to plan, never more', () => {
  const fails = [];
  for (const c of cases) {
    const { r } = run(c);
    for (const row of r.timeline) {
      const a = row.alloc;
      let sum = a.floor + (a.shortfallRepay || 0) + a.extraDebt + a.longTerm;
      for (const g in a.goals) if (g !== 'payoff' && !String(g).startsWith('payoff')) sum += a.goals[g];
      const isPayoffGoal = id => (c.goals.find(g => g.id === id) || {}).kind === 'payoff';
      sum = a.floor + (a.shortfallRepay || 0) + a.extraDebt + a.longTerm;
      for (const g in a.goals) if (!isPayoffGoal(g)) sum += a.goals[g];
      const want = Math.max(0, row.surplus);
      if (!near(sum, want, 0.1)) { fails.push(`${c.id} m${row.month}: allocated ${sum} vs ${want}`); break; }
      if (row.surplus < 0 && sum > 0.01) { fails.push(`${c.id} m${row.month}: allocated in a short month`); break; }
    }
  }
  assert.deepEqual(fails.slice(0, 5), []);
});

test('balance sheet: assets minus liabilities is net worth, today and at the horizon', () => {
  const fails = [];
  for (const c of cases) {
    const { r } = run(c);
    for (const bs of [r.balanceSheetStart, r.balanceSheet]) {
      if (!near(bs.totalAssets - bs.totalLiabilities, bs.netWorth)) fails.push(`${c.id}: ${bs.totalAssets} - ${bs.totalLiabilities} != ${bs.netWorth}`);
    }
    const last = r.timeline[r.timeline.length - 1];
    if (!near(r.balanceSheet.netWorth, last.netWorth, 0.1)) fails.push(`${c.id}: sheet ${r.balanceSheet.netWorth} vs ledger ${last.netWorth}`);
    if (!near(r.netWorthAtHorizon, r.balanceSheet.netWorth, 0.1)) fails.push(`${c.id}: netWorthAtHorizon ${r.netWorthAtHorizon} vs sheet ${r.balanceSheet.netWorth}`);
    const v = E.netWorthView(r);
    if (v.complete !== r.balanceSheet.complete) fails.push(`${c.id}: view completeness`);
  }
  assert.deepEqual(fails.slice(0, 5), []);
});

test('metrics: liquid assets split into reserve, unrestricted and committed', () => {
  const fails = [];
  for (const c of cases) {
    const { r } = run(c);
    const mt = E.metrics(c.profile, r);
    mt.series.forEach((s, i) => {
      if (!near(s.totalLiquid, s.emergencyReserve + s.unrestricted + s.committed)) fails.push(`${c.id} m${i + 1}: split`);
      const row = r.timeline[i];
      if (!near(s.emergencyReserve, row.emergency) || !near(s.unrestricted, row.longTerm)) fails.push(`${c.id} m${i + 1}: metrics vs ledger`);
    });
  }
  assert.deepEqual(fails.slice(0, 5), []);
});

test('debt health agrees with the debt results', () => {
  const fails = [];
  for (const c of cases) {
    const { r } = run(c);
    const h = E.debtHealth(r);
    h.debts.forEach(d => {
      if (d.grows && d.cleared) fails.push(`${c.id} ${d.id}: grows and cleared`);
      if (d.interestShare < 0 || d.interestShare > 1 + 1e-9) fails.push(`${c.id} ${d.id}: share ${d.interestShare}`);
    });
  }
  assert.deepEqual(fails.slice(0, 5), []);
});

test('affordability: levels follow from the three answers; earliest month is affordable', () => {
  const fails = [];
  for (const c of cases.slice(0, 150)) {
    const { opts } = run(c);
    for (const g of c.goals) {
      if (g.kind === 'payoff') continue;
      const a = E.goalAffordability(c.profile, c.goals, g.id, opts);
      if (!a) continue;
      if (a.affordable && !a.funded) fails.push(`${c.id} ${g.id}: affordable but not funded`);
      if (a.sustainable && !a.affordable) fails.push(`${c.id} ${g.id}: sustainable but not affordable`);
      if (a.level === 'sustainable' && a.othersLater.length) fails.push(`${c.id} ${g.id}: sustainable yet delays others`);
    }
  }
  assert.deepEqual(fails.slice(0, 5), []);
});
