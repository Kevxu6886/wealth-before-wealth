// Task 05: runs every case in tests/cases.json against js/engine.js.
// Run with: node --test tests/cases.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const { cases } = require('./cases.json');

function summarize(sim) {
  const last = sim.timeline[sim.timeline.length - 1] || { emergency: 0 };
  const goals = {};
  sim.goals.forEach((g) => {
    goals[g.id] = { reachedMonth: g.reachedMonth, status: g.status, topUp: g.topUp };
    if (g.extraPaid !== undefined) goals[g.id].extraPaid = g.extraPaid;
    if (g.usedMonth !== undefined) goals[g.id].usedMonth = g.usedMonth;
  });
  return {
    floor: sim.floor,
    floorEnd: sim.floorEnd,
    floorMonth: sim.emergencyFullMonth,
    deficit: sim.deficit,
    longTerm: sim.longTermAtHorizon,
    emergencyEnd: last.emergency,
    emergencyFirstDrawMonth: sim.emergencyFirstDrawMonth,
    deficitFirstMonth: sim.deficitFirstMonth,
    netWorth: sim.netWorthAtHorizon,
    shortfallDebt: sim.shortfallDebtAtHorizon,
    shortfallInterest: sim.shortfallInterest,
    debts: Object.fromEntries(sim.debts.map((d) => [d.id, {
      payment: d.payment, coversInterest: d.coversInterest, interestPaid: d.interestPaid, paidOffMonth: d.paidOffMonth, balanceEnd: d.balanceAtHorizon
    }])),
    goals
  };
}

function evaluate(c) {
  const a = c.args || {};
  const opts = { horizon: c.horizon };
  if (a.order) opts.order = a.order;
  if (a.scenario) opts.order = E.scenarioOrder(c.goals, a.scenario);
  if (a.stress) opts.stress = a.stress;
  if (a.shocks) opts.shocks = a.shocks;
  if (a.minReserveMonths) opts.minReserveMonths = a.minReserveMonths;
  switch (c.method) {
    case 'surplus': {
      const out = {};
      a.months.forEach((m) => { out[m] = E.surplusAt(c.profile, m); });
      return { surplus: out };
    }
    case 'templateBudgets': {
      const t = { car: E.carGoal, grad: E.gradGoal, house: E.houseGoal }[a.template];
      return E.templateBudgets(c.profile, c.goals, t, a.params, a.key, opts, a.bounds);
    }
    case 'carPriceBudgets':
      return E.carPriceBudgets(c.profile, c.goals, a.car, opts);
    case 'loanPayment':
      return { payment: E.loanPayment(a.principal, a.annualRate, a.termMonths) };
    case 'simulate':
      return summarize(E.simulate(c.profile, c.goals, opts));
    case 'earliestMonth':
      return { earliestMonth: E.earliestMonth(c.profile, c.goals, a.goal, opts) };
    case 'maxAmountOnTime': {
      const goals = a.alone ? c.goals.filter((g) => g.id === a.goal) : c.goals;
      return { maxAmountOnTime: E.maxAmountOnTime(c.profile, goals, a.goal, opts) };
    }
    case 'maxAmountNoHarm':
      return { maxAmountNoHarm: E.maxAmountNoHarm(c.profile, c.goals, a.goal, opts) };
    case 'decisionImpact': {
      let after = c.goals;
      Object.keys(a.changes).forEach((id) => { after = E.withGoal(after, id, a.changes[id]); });
      const before = a.orderBefore ? { horizon: c.horizon, order: a.orderBefore } : opts;
      const afterOpts = a.orderAfter ? { horizon: c.horizon, order: a.orderAfter } : opts;
      const d = E.decisionImpact(c.profile, c.goals, after, before, afterOpts);
      const shift = {};
      d.changes.forEach((x) => { shift[x.id] = x.shift; });
      return { shift, longTermChange: d.longTermChange };
    }
    default:
      throw new Error('unknown method ' + c.method);
  }
}

function pick(obj, path) {
  // Keys may contain ':' (loan ids such as car:loan) but never '.'.
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function check(actual, expected, label) {
  Object.keys(expected).forEach((path) => {
    const want = expected[path];
    const got = pick(actual, path);
    if (typeof want === 'number' && typeof got === 'number') {
      assert.ok(Math.abs(got - want) < 0.01, `${label} ${path}: expected ${want}, got ${got}`);
    } else {
      assert.equal(got, want, `${label} ${path}`);
    }
  });
}

for (const c of cases) {
  const name = `${c.id} ${c.title_zh}`;
  if (c.status === 'knownGap') {
    // Locks in today's behaviour and keeps the gap visible until rule M-01 is decided.
    test(`${name} [known gap]`, () => {
      const actual = evaluate(c);
      check(actual, c.current, c.id + ' current');
      const gaps = Object.keys(c.expected).filter((p) => pick(actual, p) !== c.expected[p]);
      assert.ok(gaps.length > 0, `${c.id}: the gap has closed; move this case to active`);
    });
  } else {
    test(name, () => check(evaluate(c), c.expected, c.id));
  }
}
