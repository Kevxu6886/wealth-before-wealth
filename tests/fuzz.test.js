// Random cross-check: 1,000 plans from tests/fuzz.py, each combining the
// mechanisms at random, must give the same figures in js/engine.js as in the
// independent Python model. Run with: node --test tests/fuzz.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const { cases } = require('./fuzz-cases.json');

// Dollars; float order differs between the two languages. Balances that
// compound for years (a card balance at 30%) get one part in a million.
const TOL = 0.02;
const REL = 1e-6;

function same(a, b, label, fails) {
  if (typeof b === 'number' && typeof a === 'number') {
    if (Math.abs(a - b) > Math.max(TOL, REL * Math.abs(b))) fails.push(`${label}: js ${a}, py ${b}`);
  } else if ((a === undefined ? null : a) !== (b === undefined ? null : b)) {
    fails.push(`${label}: js ${a}, py ${b}`);
  }
}

test('engine matches the Python model on 1,000 random plans', () => {
  const fails = [];
  for (const c of cases) {
    const opts = { horizon: c.horizon };
    if (c.args.order) opts.order = c.args.order;
    if (c.args.stress) opts.stress = c.args.stress;
    if (c.args.shocks) opts.shocks = c.args.shocks;
    const r = E.simulate(c.profile, c.goals, opts);
    const x = c.expected;
    same(r.floor, x.floor, `${c.id} floor`, fails);
    same(r.floorEnd, x.floorEnd, `${c.id} floorEnd`, fails);
    same(r.emergencyFullMonth, x.floorMonth, `${c.id} floorMonth`, fails);
    same(r.deficit, x.deficit, `${c.id} deficit`, fails);
    same(r.longTermAtHorizon, x.longTerm, `${c.id} longTerm`, fails);
    same(r.emergencyEnd, x.emergencyEnd, `${c.id} emergencyEnd`, fails);
    same(r.emergencyFirstDrawMonth, x.emergencyFirstDrawMonth, `${c.id} firstDraw`, fails);
    same(r.deficitFirstMonth, x.deficitFirstMonth, `${c.id} deficitFirst`, fails);
    same(r.netWorthAtHorizon, x.netWorth, `${c.id} netWorth`, fails);
    same(r.shortfallDebtAtHorizon, x.shortfallDebt, `${c.id} shortfallDebt`, fails);
    same(r.shortfallInterest, x.shortfallInterest, `${c.id} shortfallInterest`, fails);
    for (const g of r.goals) {
      const y = x.goals[g.id];
      same(g.reachedMonth, y.reachedMonth, `${c.id} ${g.id} reached`, fails);
      same(g.status, y.status, `${c.id} ${g.id} status`, fails);
      same(g.topUp, y.topUp, `${c.id} ${g.id} topUp`, fails);
      same(g.extraPaid, y.extraPaid, `${c.id} ${g.id} extraPaid`, fails);
      same(g.usedMonth, y.usedMonth, `${c.id} ${g.id} usedMonth`, fails);
    }
    for (const d of r.debts) {
      const y = x.debts[d.id];
      same(d.payment, y.payment, `${c.id} ${d.id} payment`, fails);
      same(d.interestPaid, y.interestPaid, `${c.id} ${d.id} interest`, fails);
      same(d.paidOffMonth, y.paidOffMonth, `${c.id} ${d.id} paidOff`, fails);
      same(d.balanceAtHorizon, y.balanceEnd, `${c.id} ${d.id} balanceEnd`, fails);
      same(d.coversInterest, y.coversInterest, `${c.id} ${d.id} covers`, fails);
    }
    assert.equal(r.debts.length, Object.keys(x.debts).length, `${c.id} debt count`);
  }
  assert.equal(cases.length, 1000);
  assert.ok(fails.length === 0, `${fails.length} mismatches, first: ${fails.slice(0, 8).join(' | ')}`);
});

test('every random plan with zero interest keeps a balanced ledger', () => {
  let checked = 0;
  for (const c of cases) {
    if (c.profile.annualRate) continue;
    const opts = { horizon: c.horizon };
    if (c.args.order) opts.order = c.args.order;
    if (c.args.stress) opts.stress = c.args.stress;
    if (c.args.shocks) opts.shocks = c.args.shocks;
    const r = E.simulate(c.profile, c.goals, opts);
    const p = c.profile;
    let inflow = p.savings;
    let out = 0;
    r.timeline.forEach((row) => {
      inflow += row.income;
      out += row.alloc.essentials + p.debtPayment + E.commitmentsAt(p, row.month) + row.alloc.shock + row.alloc.running + row.alloc.debt + row.alloc.extraDebt + row.alloc.shortfallRepay;
    });
    const last = r.timeline[r.timeline.length - 1];
    let held = last.emergency + last.longTerm + out;
    for (const g of c.goals) {
      if (g.kind === 'payoff') continue;
      const res = E.findGoal(r, g.id);
      held += last.goals[g.id];
      if (res.completedMonth !== null && (g.kind !== 'reserve' || res.usedMonth !== undefined)) held += g.amount;
    }
    // Row figures are rounded to cents, so allow a cent of drift per month.
    assert.ok(Math.abs(held - (inflow + r.deficit)) < 0.01 * c.horizon, `${c.id}: inflow+deficit ${inflow + r.deficit}, held ${held}`);
    checked++;
  }
  assert.ok(checked > 500, `only ${checked} zero-interest plans`);
});
