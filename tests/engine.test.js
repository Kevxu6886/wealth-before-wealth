// Run with: node --test tests/
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const BASE = require('../js/base-case.js');

const H = { horizon: BASE.horizon };

test('safety floor is emergency months × (essentials + minimum debt payment)', () => {
  assert.equal(E.emergencyFloor(BASE.profile), 3 * (3000 + 350));
});

test('surplus drops when a recurring commitment starts', () => {
  assert.equal(E.surplusAt(BASE.profile, 6), 4800 - 3350);
  assert.equal(E.surplusAt(BASE.profile, 7), 4800 - 3350 - 200);
});

test('income growth applies once per year', () => {
  const p = Object.assign({}, BASE.profile, { incomeGrowth: 0.1 });
  assert.equal(E.incomeAt(p, 12), 4800);
  assert.ok(Math.abs(E.incomeAt(p, 13) - 5280) < 1e-9);
});

test('forward, reverse and required-monthly formulas agree', () => {
  for (const rate of [0, 0.03]) {
    const monthly = E.requiredMonthly(10000, 1000, 24, rate);
    const reached = E.maxAffordable(24, 1000, monthly, rate);
    assert.ok(Math.abs(reached - 10000) < 1, `rate ${rate}: ${reached}`);
    assert.equal(E.monthsToReach(10000, 1000, monthly + 0.01, rate), 24);
  }
  assert.equal(E.monthsToReach(5000, 0, 0, 0), null);
});

test('benchmark case: first four goals on time, house one month late', () => {
  const r = E.simulate(BASE.profile, BASE.goals, H);
  const status = Object.fromEntries(r.goals.map((g) => [g.id, g.status]));
  assert.deepEqual(status, {
    travel: 'onTime', parentsFund: 'onTime', car: 'onTime', grad: 'onTime', house: 'late'
  });
  assert.equal(E.findGoal(r, 'house').reachedMonth, 61);
  assert.equal(r.emergencyFullMonth, 3);
  assert.equal(r.deficit, 0);
});

test('no money is created or lost (zero interest)', () => {
  const r = E.simulate(BASE.profile, BASE.goals, H);
  let inflow = BASE.profile.savings;
  for (let m = 1; m <= H.horizon; m++) inflow += E.surplusAt(BASE.profile, m);
  const last = r.timeline[r.timeline.length - 1];
  const unspent = Object.values(last.goals).reduce((a, b) => a + b, 0);
  const spent = BASE.goals
    // Paid out: completed and not a reserve (a reserve stays in its balance).
    .filter((g) => g.kind !== 'reserve' && E.findGoal(r, g.id).completedMonth !== null)
    .reduce((a, g) => a + g.amount, 0);
  const held = last.emergency + last.longTerm + unspent + spent;
  assert.ok(Math.abs(held - inflow) < 0.05, `inflow ${inflow}, held ${held}`);
});

test('the safety floor is filled before any goal', () => {
  const r = E.simulate(BASE.profile, BASE.goals, H);
  for (const row of r.timeline) {
    if (row.emergency < r.floor - 0.01) {
      const funded = Object.values(row.goals).some((b) => b > 0);
      assert.equal(funded, false, `month ${row.month}`);
    }
  }
});

test('priority order decides who waits: wealth-first delays the car', () => {
  const sc = E.compareScenarios(BASE.profile, BASE.goals, H);
  assert.equal(E.findGoal(sc.wealth, 'house').status, 'onTime');
  assert.equal(E.findGoal(sc.wealth, 'car').status, 'late');
  assert.equal(E.findGoal(sc.balanced, 'car').status, 'onTime');
});

test('a monthly shortfall is drawn from the emergency fund, then counted as deficit', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 3000, savings: 1000, commitments: [] });
  const r = E.simulate(p, [], { horizon: 3 });
  // Outflow 3350, income 3000: 350 short each month, 1000 in the fund.
  assert.equal(r.timeline[1].emergency, 300);
  assert.equal(r.deficit, 50);
});

test('reverse planning inside the plan: the max amount is the on-time boundary', () => {
  const max = E.maxAmountOnTime(BASE.profile, BASE.goals, 'car', H);
  const at = E.simulate(BASE.profile, E.withGoal(BASE.goals, 'car', { amount: max }), H);
  const over = E.simulate(BASE.profile, E.withGoal(BASE.goals, 'car', { amount: max + 50 }), H);
  assert.equal(E.findGoal(at, 'car').status, 'onTime');
  assert.notEqual(E.findGoal(over, 'car').status, 'onTime');
});

test('forward planning inside the plan: the earliest month is the on-time boundary', () => {
  const m = E.earliestMonth(BASE.profile, BASE.goals, 'car', H);
  const at = E.simulate(BASE.profile, E.withGoal(BASE.goals, 'car', { month: m }), H);
  const before = E.simulate(BASE.profile, E.withGoal(BASE.goals, 'car', { month: m - 1 }), H);
  assert.equal(E.findGoal(at, 'car').status, 'onTime');
  assert.notEqual(E.findGoal(before, 'car').status, 'onTime');
});

test('decision impact: buying the car first, earlier, pushes later goals back', () => {
  const after = E.withGoal(BASE.goals, 'car', { month: 18, priority: 0 });
  const d = E.decisionImpact(BASE.profile, BASE.goals, after, H);
  const shift = Object.fromEntries(d.changes.map((c) => [c.id, c.shift]));
  assert.ok(shift.car < 0, 'car comes earlier');
  assert.ok(d.changes.some((c) => c.id !== 'car' && c.shift > 0), 'another goal waits');
});

test('same inputs, same outputs', () => {
  const a = JSON.stringify(E.simulate(BASE.profile, BASE.goals, H));
  const b = JSON.stringify(E.simulate(BASE.profile, BASE.goals, H));
  assert.equal(a, b);
});

// Audit P0-04: a monthly ledger that balances, including running costs,
// top-ups from long-term savings and shortfalls (zero interest).
test('ledger balances with running costs, top-ups and shortfalls', () => {
  const variants = [
    { rc: 0 }, { rc: 450 }, { rc: 1250 }, { rc: 2000 },
    { rc: 0, income: 6000, parents: 2500, start: 25 },
    { rc: 0, income: 0 }
  ];
  for (const v of variants) {
    const p = JSON.parse(JSON.stringify(BASE.profile));
    if (v.income != null) p.monthlyIncome = v.income;
    if (v.parents != null) { p.commitments[0].amount = v.parents; p.commitments[0].startMonth = v.start; }
    const goals = BASE.goals.map((g) => (g.id === 'car' ? Object.assign({}, g, { runningCostMonthly: v.rc }) : g));
    const r = E.simulate(p, goals, H);
    let inflow = p.savings;
    let running = 0;
    r.timeline.forEach((row) => {
      inflow += E.surplusAt(p, row.month);
      running += E.surplusAt(p, row.month) - row.surplus;
    });
    const last = r.timeline[r.timeline.length - 1];
    const unspent = Object.values(last.goals).reduce((a, b) => a + b, 0);
    const spent = goals.filter((g) => g.kind !== 'reserve' && E.findGoal(r, g.id).completedMonth !== null).reduce((a, g) => a + g.amount, 0);
    const held = last.emergency + last.longTerm + unspent + spent + running;
    assert.ok(Math.abs(held - (inflow + r.deficit)) < 0.05, `${JSON.stringify(v)}: inflow+deficit ${inflow + r.deficit}, held ${held}`);
  }
});

test('conservative budget never delays another goal; null when nothing qualifies', () => {
  const amount = E.maxAmountNoHarm(BASE.profile, BASE.goals, 'car', H);
  const base = E.simulate(BASE.profile, BASE.goals, H);
  const r = E.simulate(BASE.profile, E.withGoal(BASE.goals, 'car', { amount }), H);
  for (const g of base.goals) {
    if (g.id === 'car' || g.reachedMonth === null) continue;
    assert.ok(E.findGoal(r, g.id).reachedMonth <= g.reachedMonth, g.id);
  }
  const broke = Object.assign({}, BASE.profile, { monthlyIncome: 3000 });
  assert.equal(E.maxAmountNoHarm(broke, BASE.goals, 'car', H), null);
});

// Methodology § 3: the ledger still balances with every mechanism at once
// (loan, monthly-cost change, income change, reserve, asset) and a stress test.
test('ledger balances with all seven mechanisms and a stress test', () => {
  const car = E.carGoal({ price: 15000, month: 30, priority: 3, financing: 'loan', downShare: 0.2,
    annualRate: 0.07, termMonths: 60, ownershipMonthly: 300, transitMonthly: 120, feeRate: 0.08, depreciation: 0.15 });
  let goals = E.replaceGoal(BASE.goals, car);
  goals = E.withGoal(goals, 'parentsFund', { kind: 'reserve' });
  goals = E.withGoal(goals, 'grad', { effects: [{ type: 'income', amount: 1500, durationMonths: 12 }] });
  const p = BASE.profile;
  for (const stress of [null, { startMonth: 31, months: 3, incomeFactor: 0 }]) {
    const r = E.simulate(p, goals, { horizon: 120, stress });
    let inflow = p.savings;
    let out = 0;
    r.timeline.forEach((row) => {
      inflow += row.income;
      out += p.essentialExpenses + p.debtPayment + E.commitmentsAt(p, row.month) + row.alloc.running + row.alloc.debt + row.alloc.shortfallRepay;
    });
    const last = r.timeline[r.timeline.length - 1];
    const balances = Object.values(last.goals).reduce((a, b) => a + b, 0);
    const spent = goals.filter((g) => g.kind !== 'reserve' && E.findGoal(r, g.id).completedMonth !== null)
      .reduce((a, g) => a + g.amount, 0);
    const held = last.emergency + last.longTerm + balances + spent + out;
    assert.ok(Math.abs(held - (inflow + r.deficit)) < 0.05, `stress ${!!stress}: inflow+deficit ${inflow + r.deficit}, held ${held}`);
    // Loan balance never negative and the loan is paid off within its term.
    const loan = r.debts.find((d) => d.source === 'car');
    assert.ok(loan.balanceAtHorizon >= 0);
    assert.equal(loan.paidOffMonth, loan.startMonth + 59);
  }
});

// Debt module and dynamic floor: the ledger still balances, extra payments
// never exceed the debt, and the floor follows the essential outflow.
test('ledger balances with debts, payoff goal, early start and a car loan', () => {
  const p = Object.assign({}, BASE.profile, {
    debts: [{ id: 'card', balance: 3000, annualRate: 0.24, minPayment: 90 },
            { id: 'student', balance: 20000, annualRate: 0.055, minPayment: 220 }]
  });
  const car = E.carGoal({ price: 15000, month: 30, priority: 3, financing: 'loan', downShare: 0.2,
    annualRate: 0.07, termMonths: 60, ownershipMonthly: 300, feeRate: 0.08 });
  for (const startAfterMonths of [undefined, 1]) {
    let goals = E.replaceGoal(BASE.goals, car);
    goals = goals.concat([{ id: 'payoff', kind: 'payoff', dimension: 'security', priority: 2, extraMonthly: 250, startAfterMonths }]);
    const r = E.simulate(p, goals, { horizon: 120 });
    let inflow = p.savings;
    let out = 0;
    r.timeline.forEach((row) => {
      inflow += row.income;
      out += p.essentialExpenses + p.debtPayment + E.commitmentsAt(p, row.month) + row.alloc.running + row.alloc.debt + row.alloc.extraDebt + row.alloc.shortfallRepay;
      const due = row.alloc.debt;
      const expectFloor = Math.round(p.emergencyMonths * Math.max(0, p.essentialExpenses + p.debtPayment + row.alloc.running + due) * 100) / 100;
      assert.ok(Math.abs(row.floor - expectFloor) < 0.02, `month ${row.month} floor`);
    });
    const last = r.timeline[r.timeline.length - 1];
    const balances = Object.entries(last.goals).filter(([id]) => id !== 'payoff').reduce((a, [, v]) => a + v, 0);
    const spent = goals.filter((g) => g.kind !== 'reserve' && g.kind !== 'payoff' && E.findGoal(r, g.id).completedMonth !== null)
      .reduce((a, g) => a + g.amount, 0);
    const held = last.emergency + last.longTerm + balances + spent + out;
    assert.ok(Math.abs(held - (inflow + r.deficit)) < 0.05, `start ${startAfterMonths}: inflow+deficit ${inflow + r.deficit}, held ${held}`);
    r.debts.forEach((d) => assert.ok(d.balanceAtHorizon >= 0, d.id));
    assert.ok(E.findGoal(r, 'payoff').reachedMonth !== null, 'all profile debts cleared');
  }
});

// Templates are only mechanism combinations (rule T-02): each template builds
// exactly the goal written out by hand in the G cases.
test('templates build the same goals as the hand-written G cases', () => {
  const { cases } = require('./cases.json');
  const byId = (id) => cases.find((c) => c.id === id);
  const grad = E.gradGoal({ tuition: 40000, month: 36, months: 24, studyIncome: 1500, postIncome: 6500,
    loanAmount: 30000, loanRate: 0.065, loanTerm: 120, graceMonths: 6, priority: 4 });
  const g11 = byId('G-11').goals.find((g) => g.id === 'grad');
  assert.equal(grad.amount, g11.amount);
  assert.deepEqual(grad.effects, g11.effects);
  const house = E.houseGoal({ price: 300000, month: 60, downShare: 0.2, closingRate: 0.03, mortgageRate: 0.065,
    termMonths: 360, rentMonthly: 1500, ownershipMonthly: 600, priority: 5 });
  const g12 = byId('G-12').goals.find((g) => g.id === 'house');
  assert.equal(house.amount, g12.amount);
  assert.deepEqual(house.effects, g12.effects);
});

test('sensitivity reports the shift caused by one change', () => {
  const s = E.sensitivity(BASE.profile, BASE.goals, H, (p, gs) => { p.monthlyIncome += 100; return { profile: p, goals: gs }; });
  const none = E.sensitivity(BASE.profile, BASE.goals, H, (p, gs) => ({ profile: p, goals: gs }));
  assert.ok(s.longTermChange > 0);
  assert.equal(none.longTermChange, 0);
  none.goals.forEach((g) => assert.equal(g.shift, 0));
});

// Comparison helpers are thin wrappers: their figures equal the simulate cases.
test('rentVsBuy and debtVsSave agree with the I and H cases', () => {
  const { cases } = require('./cases.json');
  const byId = (id) => cases.find((c) => c.id === id);
  const i4 = byId('I-04');
  const hp = { price: 250000, month: 72, priority: 5, downShare: 0.1, closingRate: 0.03, mortgageRate: 0.065,
    termMonths: 360, rentMonthly: 1400, ownershipMonthly: 650, appreciation: 0.01, sellingCostRate: 0.06 };
  const rvb = E.rentVsBuy(i4.profile, byId('I-05').goals.concat([{ id: 'house', amount: 0, month: 60 }]), hp, { horizon: 120 });
  assert.ok(Math.abs(rvb.buy.netWorthAtHorizon - i4.expected.netWorth) < 0.01);
  assert.ok(Math.abs(rvb.rent.netWorthAtHorizon - byId('I-05').expected.netWorth) < 0.01);
  assert.ok(Math.abs(rvb.netWorthDifference - (i4.expected.netWorth - byId('I-05').expected.netWorth)) < 0.01);
  const i6 = byId('I-06');
  const h3 = byId('H-03');
  const payoff = h3.goals.find((g) => g.kind === 'payoff');
  const dvs = E.debtVsSave(i6.profile, i6.goals, payoff, { horizon: 120 });
  assert.ok(Math.abs(dvs.save.interest - (i6.expected['debts.card.interestPaid'] + i6.expected['debts.student.interestPaid'])) < 0.01);
  assert.ok(Math.abs(dvs.payDebt.interest - (h3.expected['debts.card.interestPaid'] + h3.expected['debts.student.interestPaid'])) < 0.01);
  assert.equal(dvs.payDebt.debtFreeMonth, h3.expected['debts.student.paidOffMonth']);
  assert.ok(dvs.interestSaved > 0);
});

test('debt ratios: DTI on gross income against CFPB, burden on take-home kept apart (C-15, C-20)', () => {
  const car = E.carGoal({ price: 15000, month: 30, priority: 3, financing: 'loan', downShare: 0.2,
    annualRate: 0.07, termMonths: 60, ownershipMonthly: 537, feeRate: 0.0753 });
  const r = E.simulate(BASE.profile, E.replaceGoal(BASE.goals, car), H);
  const noGross = E.debtRatios(BASE.profile, r, { renter: 0.20, homeowner: 0.36 });
  assert.equal(noGross.grossKnown, false);
  assert.equal(noGross.dtiMax, null);
  assert.equal(noGross.monthsAbove, null);
  const m31 = noGross.series.find((x) => x.month === 31);
  // Debt service burden: (350 student loan + 237.61 car loan) ÷ 4,800 take-home = 12.24%
  assert.ok(Math.abs(m31.debtService - (350 + 237.61) / 4800) < 1e-6);
  const p = Object.assign({}, BASE.profile, { grossMonthlyIncome: 6400 });
  const b = E.debtRatios(p, r, { renter: 0.20, homeowner: 0.36 });
  const g31 = b.series.find((x) => x.month === 31);
  // DTI: the same payments ÷ 6,400 gross = 9.18%
  assert.ok(Math.abs(g31.dti - (350 + 237.61) / 6400) < 1e-6);
  assert.equal(g31.homeowner, false);
  assert.equal(b.monthsAbove, 0);
  const house = E.houseGoal({ price: 300000, month: 60, downShare: 0.2, mortgageRate: 0.065, termMonths: 360, priority: 5 });
  const rh = E.simulate(p, E.replaceGoal(BASE.goals, house), H);
  const bh = E.debtRatios(p, rh, { renter: 0.20, homeowner: 0.36 });
  const owned = bh.series.find((x) => x.month === rh.debts[0].startMonth);
  assert.equal(owned.homeowner, true);
  // (1,516.96 + 350) ÷ 6,400 = 29.2%: under the 36% homeowner guideline on gross income.
  assert.ok(Math.abs(owned.dti - (1516.96 + 350) / 6400) < 1e-6);
  assert.ok(owned.dti < 0.36);
});

test('metrics: savings ratio, liquidity and monthly net worth follow their definitions (C-20)', () => {
  const r = E.simulate(BASE.profile, BASE.goals, H);
  const mt = E.metrics(BASE.profile, r);
  const row = r.timeline[9];
  const x = mt.series[9];
  let saved = row.alloc.floor + row.alloc.longTerm + row.alloc.extraDebt + row.alloc.shortfallRepay;
  for (const k in row.alloc.goals) saved += row.alloc.goals[k];
  assert.ok(Math.abs(x.savingsRatio - saved / row.income) < 1e-9);
  const outflow = row.alloc.essentials + row.commitments + row.alloc.running + row.alloc.debt + BASE.profile.debtPayment;
  assert.ok(Math.abs(x.liquidity - (row.emergency + row.longTerm) / outflow) < 1e-9);
  // C-25: money set aside for goals is committed, reported apart, never counted as a reserve.
  assert.equal(x.committed, row.reserves);
  assert.ok(Math.abs(x.totalLiquid - (x.emergencyReserve + x.unrestricted + x.committed)) < 1e-9);
  assert.equal(mt.series[mt.series.length - 1].netWorth, r.netWorthAtHorizon);
  assert.equal(r.balanceSheet.netWorth, r.netWorthAtHorizon);
});

test('expense shocks and expense growth keep the ledger balanced', () => {
  const p = Object.assign({}, BASE.profile, { essentialGrowth: 0.03 });
  const r = E.simulate(p, BASE.goals, { horizon: 120, shocks: [{ month: 20, amount: 15000 }, { month: 80, amount: 4000 }] });
  let inflow = p.savings;
  let out = 0;
  r.timeline.forEach((row) => {
    inflow += row.income;
    out += row.alloc.essentials + p.debtPayment + E.commitmentsAt(p, row.month) + row.alloc.shock + row.alloc.running + row.alloc.debt + row.alloc.shortfallRepay;
  });
  const last = r.timeline[r.timeline.length - 1];
  let held = last.emergency + last.longTerm + out;
  for (const g of BASE.goals) {
    const res = E.findGoal(r, g.id);
    held += last.goals[g.id];
    if (res.completedMonth !== null && g.kind !== 'reserve') held += g.amount;
  }
  assert.ok(Math.abs(held - (inflow + r.deficit)) < 1.2, `inflow+deficit ${inflow + r.deficit}, held ${held}`);
  assert.ok(Math.abs(E.essentialsAt(p, 13) - 3090) < 1e-9);
});

test('importance orders goals and limits what the conservative budget protects (C-21)', () => {
  const gs = BASE.goals.map((g) => (g.id === 'house' ? Object.assign({}, g, { importance: 'must' }) : g));
  assert.equal(E.scenarioOrder(gs, 'balanced')[0], 'house');
  const wish = BASE.goals.map((g) => (g.id === 'house' ? Object.assign({}, g, { importance: 'wish' }) : g));
  const base = E.maxAmountNoHarm(BASE.profile, BASE.goals, 'car', H);
  const loose = E.maxAmountNoHarm(BASE.profile, wish, 'car', H);
  assert.ok(loose >= base, `wish budget ${loose} vs ${base}`);
  // Every goal still protected: important ones are never later than in the baseline.
  const r0 = E.simulate(BASE.profile, wish, H);
  const r1 = E.simulate(BASE.profile, E.withGoal(wish, 'car', { amount: loose }), H);
  for (const g of r0.goals) {
    if (g.id === 'car' || g.id === 'house' || g.reachedMonth === null) continue;
    assert.ok(E.findGoal(r1, g.id).reachedMonth <= g.reachedMonth, g.id);
  }
});

test('the balance sheet today is the savings before month 1, less the debts (C-19)', () => {
  const p = Object.assign({}, BASE.profile, { debts: [{ id: 'card', balance: 3000, annualRate: 0.24, minPayment: 90 }] });
  const r = E.simulate(p, BASE.goals, H);
  const s0 = r.balanceSheetStart;
  assert.equal(s0.totalAssets, p.savings);
  assert.equal(s0.totalLiabilities, 3000);
  assert.equal(s0.netWorth, p.savings - 3000);
});

test('risk status keeps goals, cash flow and reserve apart (C-23)', () => {
  const zero = Object.assign({}, BASE.profile, { emergencyMonths: 0 });
  const r = E.simulate(zero, BASE.goals, H);
  const st = E.riskStatus(zero, r, { minReserveMonths: 3 });
  assert.equal(st.cashflow, true);
  assert.equal(st.reserve, false);
  assert.equal(st.safe, false);
  // With no reserve no budget is safe; the money-only ceiling still answers.
  assert.equal(E.maxAmountNoHarm(zero, BASE.goals, 'car', Object.assign({}, H, { minReserveMonths: 3 })), null);
  assert.equal(E.maxAmountOnTime(zero, BASE.goals, 'car', Object.assign({}, H, { minReserveMonths: 3 })), null);
  assert.ok(E.maxAmountOnTime(zero, BASE.goals, 'car', Object.assign({}, H, { minReserveMonths: 3 }), 'theory') > 0);
});

test('three dates for a purchase: earliest affordable, planned, projected (C-24)', () => {
  const p = Object.assign({}, BASE.profile, { savings: 100000 });
  const later = E.withGoal(BASE.goals, 'car', { month: 42 });
  const r = E.simulate(p, later, H);
  const car = E.findGoal(r, 'car');
  assert.equal(car.reachedMonth, 1);       // the money is ready at once
  assert.equal(car.completedMonth, 42);    // the purchase happens on the planned date
  assert.equal(E.earliestAffordable(p, later, 'car', H), 1);
  const v = E.compareVariants(p, [{ label: 'later', goals: later }], H, 'car')[0];
  assert.equal(v.focusPurchaseMonth, 42);
});

test('a minimum payment with no balance makes the balance sheet incomplete (C-22)', () => {
  const r = E.simulate(BASE.profile, BASE.goals, H);
  assert.equal(r.balanceSheetStart.complete, false);
  assert.equal(r.balanceSheetStart.unknownDebtPayment, BASE.profile.debtPayment);
  const p = Object.assign({}, BASE.profile, { debtPayment: 0, debts: [{ id: 'student', balance: 20000, annualRate: 0.055, minPayment: 350 }] });
  assert.equal(E.simulate(p, BASE.goals, H).balanceSheet.complete, true);
});

test('a payment below the interest grows the debt: negative amortization (C-27)', () => {
  const p = { monthlyIncome: 4800, essentials: 3000, debtPayment: 100, savings: 6000, emergencyMonths: 3,
              debts: [{ id: 'd1', balance: 10000, annualRate: 0.24, minPayment: 100 }] };
  const h = E.debtHealth(E.simulate(p, [], { horizon: 120 }));
  const d = h.debts[0];
  assert.equal(d.paysInterest, false);
  assert.equal(d.grows, true);
  assert.equal(d.cleared, false);
  assert.ok(d.balanceAtHorizon > 58000 && d.balanceAtHorizon < 59500);
  assert.ok(Math.abs(d.interestPaid - 60825.82) < 1);
  assert.equal(h.growing.length, 1);
});

test('funded is not affordable: running costs that break the cash flow (C-28)', () => {
  const costly = BASE.goals.map(g => g.id !== 'car' ? g : Object.assign({}, g, { effects: [{ type: 'recurring', amount: 2000 }] }));
  const a = E.goalAffordability(BASE.profile, costly, 'car', H);
  assert.equal(a.funded, true);
  assert.equal(a.purchaseMonth, 30);
  assert.equal(a.affordable, false);
  assert.equal(a.level, 'unaffordable');
  assert.ok(a.addedShortfall > 0);
  // No month in the plan makes it affordable, the last months included.
  assert.equal(E.earliestAffordable(BASE.profile, costly, 'car', H), null);
  const plain = E.goalAffordability(BASE.profile, BASE.goals, 'travel', H);
  assert.equal(plain.affordable, true);
});

test('a purchase at the horizon is judged on the months after it (C-24 revised)', () => {
  const cheap = BASE.goals.map(g => g.id !== 'car' ? g : Object.assign({}, g, { effects: [{ type: 'recurring', amount: 200 }] }));
  const m = E.earliestAffordable(BASE.profile, cheap, 'car', H);
  assert.ok(m != null && m <= 30);
});

test('one net-worth view for every module (C-26)', () => {
  const r = E.simulate(BASE.profile, BASE.goals, H);
  const v = E.netWorthView(r);
  assert.equal(v.complete, false);
  assert.equal(v.value, r.balanceSheet.netWorth);
  assert.equal(v.unknownDebtPayment, BASE.profile.debtPayment);
});


test('long-term savings cover a shortfall before anything is borrowed (C-30)', () => {
  const p = Object.assign({}, BASE.profile, { savings: 100000, shortfallRate: 0.24 });
  const r = E.simulate(p, BASE.goals, Object.assign({}, H, { stress: { startMonth: 31, months: 3, incomeFactor: 0 } }));
  assert.equal(r.deficit, 0);
  assert.equal(r.shortfallInterest, 0);
  assert.ok(r.longTermDrawn > 0);
  assert.equal(r.longTermFirstDrawMonth, 33);   // after the emergency fund runs out
  assert.ok(r.emergencyFirstDrawMonth === 31);   // the emergency fund still goes first
});

test('goal savings are whole dollars and reach the amount exactly (C-30)', () => {
  const r = E.simulate(BASE.profile, BASE.goals, H);
  for (const g of BASE.goals) {
    let total = 0;
    r.timeline.forEach(row => {
      const x = row.alloc.goals[g.id] || 0;
      assert.equal(x, Math.round(x), `${g.id} month ${row.month}: ${x}`);
      total += x;
    });
    const res = E.findGoal(r, g.id);
    if (res.reachedMonth != null && !res.topUp) assert.equal(total, g.amount, g.id);
  }
});

test('no safe budget for a goal that is unaffordable after the horizon (C-31)', () => {
  const p = Object.assign({}, BASE.profile, { savings: 100000 });
  const late = BASE.goals.map(g => g.id !== 'car' ? g : Object.assign({}, g, { month: 120, effects: [{ type: 'recurring', amount: 2000 }] }));
  const o = Object.assign({}, H, { minReserveMonths: 3 });
  assert.equal(E.maxAmountOnTime(p, late, 'car', o), null);
  assert.equal(E.maxAmountNoHarm(p, late, 'car', o), null);
  assert.ok(E.maxAmountOnTime(p, late, 'car', o, 'theory') > 0);   // the money is there; affording it is another question
  assert.equal(E.goalAffordability(p, late, 'car', o).level, 'unaffordable');
  // Without running costs the same purchase has a safe budget.
  const plain = BASE.goals.map(g => g.id !== 'car' ? g : Object.assign({}, g, { month: 120 }));
  assert.ok(E.maxAmountOnTime(p, plain, 'car', o) > 0);
});

test('savings ratio counts an extra debt payment once (BUG-15)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 4000, essentialExpenses: 2000, debtPayment: 0, savings: 100000, emergencyMonths: 3, commitments: [],
              debts: [{ id: 'd1', balance: 100000, annualRate: 0.05, minPayment: 100 }] });
  const goals = [{ id: 'payoff', kind: 'payoff', dimension: 'security', extraMonthly: 500 }];
  const r = E.simulate(p, goals, { horizon: 12 });
  const s = E.metrics(p, r).series[0];
  const a = r.timeline[0].alloc;
  assert.equal(a.extraDebt, 500);
  // Saved = floor + long-term + extra debt (+ shortfall repay): the money to plan, $1,900.
  assert.ok(Math.abs(s.savingsRatio - 1900 / 4000) < 1e-9, String(s.savingsRatio));
});

test('a reserve target the plan never fills is not a reserve (BUG-18)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 1000, essentialExpenses: 1000, debtPayment: 0, savings: 0, emergencyMonths: 3, commitments: [] });
  const r = E.simulate(p, [], { horizon: 120 });
  const rs = E.riskStatus(p, r, { minReserveMonths: 3 });
  assert.equal(rs.reserveTargetOk, true);
  assert.equal(rs.reserveFunded, false);
  assert.equal(rs.reserve, false);
  assert.equal(rs.safe, false);
  assert.equal(E.maxAmountOnTime(p, [{ id: 'x', dimension: 'life', amount: 100, month: 12 }], 'x', { horizon: 120, minReserveMonths: 3 }), null);
});

test('spending less never creates income (BUG-19)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 4000, essentialExpenses: 2000, debtPayment: 0, savings: 0, emergencyMonths: 0, commitments: [] });
  const g = { id: 'c', dimension: 'life', amount: 0, month: 1, effects: [{ type: 'recurring', amount: -10000 }] };
  const r = E.simulate(p, [g], { horizon: 6 });
  r.timeline.slice(2).forEach(row => assert.equal(row.surplus, 4000));   // essentials cut to 0, not below
});

test('a grad loan never exceeds tuition (BUG-24)', () => {
  const g = E.gradGoal({ tuition: 10000, loanAmount: 20000, months: 12, month: 24, loanRate: 0.06 });
  const loan = g.effects.find(f => f.type === 'loan');
  assert.equal(loan.principal, 10000);
  assert.equal(g.amount, 0);
});

test('support that starts in month 1 is paid in month 1 (BUG-21)', () => {
  const p = Object.assign({}, BASE.profile, { commitments: [] });
  const g = { id: 'sup', dimension: 'family', amount: 0, month: 0, effects: [{ type: 'recurring', amount: 200, startOffset: 1 }] };
  const r = E.simulate(p, [g], { horizon: 3 });
  r.timeline.forEach(row => assert.equal(row.alloc.running, 200, `month ${row.month}`));
  assert.equal(E.findGoal(r, 'sup').status, 'onTime');
});

test('one reserve test for budgets, earliest date and goal affordability (BUG-34)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 4000, essentialExpenses: 2000, debtPayment: 0, savings: 0, emergencyMonths: 0, commitments: [] });
  const goals = [{ id: 'car', dimension: 'life', amount: 1000, month: 12 }];
  const o = { horizon: 120, minReserveMonths: 3 };
  assert.equal(E.riskStatus(p, E.simulate(p, goals, o), o).safe, false);
  assert.equal(E.maxAmountOnTime(p, goals, 'car', o), null);
  assert.equal(E.earliestAffordable(p, goals, 'car', o), null);
  assert.equal(E.goalAffordability(p, goals, 'car', o).sustainable, false);
  const q = Object.assign({}, p, { monthlyIncome: 1000, essentialExpenses: 1000, emergencyMonths: 3 });
  const g0 = [{ id: 'x', dimension: 'life', amount: 0, month: 12 }];
  assert.equal(E.goalAffordability(q, g0, 'x', o).sustainable, false);
});

test('a fund that falls behind a rising target is not adequate (BUG-35)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 1200, essentialExpenses: 1000, debtPayment: 0, savings: 3000,
    emergencyMonths: 3, commitments: [], essentialGrowth: 0.2 });
  const r = E.simulate(p, [], { horizon: 24 });
  assert.equal(r.emergencyFullMonth, 0);
  assert.ok(r.reserveShortMonth != null, 'the target outgrows the fund');
  const rs = E.riskStatus(p, r, { minReserveMonths: 3 });
  assert.equal(rs.reserve, false);
  assert.equal(rs.safe, false);
});

test('interest that fills the fund counts that month (BUG-36)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 100, essentialExpenses: 100, debtPayment: 0, savings: 299,
    emergencyMonths: 3, commitments: [], annualRate: 0.2 });
  const r = E.simulate(p, [], { horizon: 1 });
  assert.ok(r.timeline[0].emergency >= 300);
  assert.equal(r.emergencyFullMonth, 1);
});

test('every budget amount keeps an adequate reserve (BUG-34, round 2)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 2000, essentialExpenses: 1000, debtPayment: 0, savings: 3000,
    emergencyMonths: 3, commitments: [] });
  const car = (q) => E.carGoal(Object.assign({ id: 'car', price: 1000, month: 1, financing: 'loan', downShare: 0, annualRate: 0, termMonths: 36, feeRate: 0 }, q));
  const o = { horizon: 120, minReserveMonths: 3 };
  const b = E.templateBudgets(p, [car({})], car, { price: 1000 }, 'price', o);
  assert.ok(b.onTime != null && b.onTime < 36000, String(b.onTime));
  for (const x of [b.noHarm, b.onTime]) {
    const r = E.simulate(p, [car({ price: x })], o);
    assert.equal(E.riskStatus(p, r, o).safe, true, `budget ${x} must be safe`);
  }
  const over = E.simulate(p, [car({ price: 36000 })], o);
  assert.equal(E.riskStatus(p, over, o).safe, false);
  // A purchase in the last month is judged on the months after it too.
  const late = [car({ price: 30000, month: 120 })];
  const m = E.earliestAffordable(p, late, 'car', o);
  if (m != null) assert.equal(E.reserveStatus(p, E.simulate(p, E.withGoal(late, 'car', { month: m }), { horizon: 144, minReserveMonths: 3 }), o).ok, true);
});

test('budget search does not assume a failure at zero means no budget (BUG-46)', () => {
  // The GPT case: a window of feasible amounts that does not include $0.
  assert.equal(E.searchMax((x) => x >= 6000 && x <= 12000, 0), 12000);
  assert.equal(E.searchMax((x) => x <= 5000, 0), 5000);            // the ordinary case is unchanged
  assert.equal(E.searchMax((x) => x >= 1 && x <= 250, 1), 250);   // conservative budgets start at $1
  assert.equal(E.searchMax(() => false, 0), null);
  // A narrow window between powers of two is found by the even-step scan.
  assert.equal(E.searchMax((x) => x >= 300000 && x <= 305000, 0), 305000);
});

test('budget search finds a narrow window between two different failures (BUG-46, round 2)', () => {
  // GPT's round-2 case: $11,000 to $12,000 pass, no grid point lands there.
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 2000, incomeGrowth: 0, essentialExpenses: 1000, debtPayment: 0,
    savings: 3000, emergencyMonths: 3, annualRate: 0, commitments: [] });
  const goals = [
    { id: 'A', dimension: 'life', amount: 0, month: 12, priority: 1 },
    { id: 'B', dimension: 'life', amount: 132001, month: 120, priority: 2, runningCostMonthly: 2000 }
  ];
  const o = { horizon: 120, minReserveMonths: 3 };
  assert.equal(E.maxAmountOnTime(p, goals, 'A', o), 12000);
  assert.equal(E.maxAmountNoHarm(p, goals, 'A', o), 12000);
  // The answer passes every test, one dollar more does not.
  const ok = (x) => {
    const gs = E.withGoal(goals, 'A', { amount: x });
    const r = E.simulate(p, gs, o);
    return r.goals.find((g) => g.id === 'A').status === 'onTime' && E.riskStatus(p, r, o).safe;
  };
  assert.equal(ok(12000), true);
  assert.equal(ok(12001), false);
  // The search itself: two failures with different reasons around a $1,001 window.
  const why = (x) => ({ pass: x >= 11000 && x <= 12000, sig: x < 11000 ? 'low' : x <= 12000 ? 'ok' : 'high' });
  assert.equal(E.searchMax(why, 0), 12000);
  assert.equal(E.searchMax((x) => x <= 12000, 0), 12000);   // whole dollars: the edge itself, not $11,999
});

test('a budget that only works in a narrow window is marked fragile (BUG-46, round 3)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 2000, incomeGrowth: 0, essentialExpenses: 1000, debtPayment: 0,
    savings: 3000, emergencyMonths: 3, annualRate: 0, commitments: [] });
  const goals = [
    { id: 'A', dimension: 'life', amount: 0, month: 12, priority: 1 },
    { id: 'B', dimension: 'life', amount: 132001, month: 120, priority: 2, runningCostMonthly: 2000 }
  ];
  const o = { horizon: 120, minReserveMonths: 3 };
  const build = (x) => E.withGoal(goals, 'A', { amount: x });
  const b = E.maxAmountOnTime(p, goals, 'A', o);
  assert.equal(b, 12000);
  // Spending 10% less ($10,800) fails: B is then funded soon after the horizon.
  assert.equal(E.budgetFragility(p, build, 'A', o, 'onTime', null, b), 10800);
  // The benchmark's car budgets are not fragile.
  const H = { horizon: 120, minReserveMonths: 3 };
  const car = (x) => E.withGoal(BASE.goals, 'car', { amount: x });
  assert.equal(E.budgetFragility(BASE.profile, car, 'car', H, 'noHarm', BASE.goals, E.maxAmountNoHarm(BASE.profile, BASE.goals, 'car', H)), null);
  assert.equal(E.budgetFragility(BASE.profile, car, 'car', H, 'onTime', null, E.maxAmountOnTime(BASE.profile, BASE.goals, 'car', H)), null);
  // GPT's round-3 case: a $10 window ($11,951 to $11,960) between two failures
  // with the same record. The search may miss it; what it promises is that
  // any amount it returns passes.
  const g3 = [
    { id: 'A', dimension: 'life', amount: 0, month: 12, priority: 1 },
    { id: 'B', dimension: 'life', amount: 30050, month: 12, priority: 2, effects: [{ type: 'recurring', amount: 2000, durationMonths: 1 }] },
    { id: 'C', dimension: 'life', amount: 990, month: 12, priority: 3, effects: [{ type: 'income', amount: 7000, durationMonths: 1 }] }
  ];
  const r = E.maxAmountOnTime(p, g3, 'A', { horizon: 120 });
  if (r != null) {
    const res = E.simulate(p, E.withGoal(g3, 'A', { amount: r }), { horizon: 120 });
    assert.equal(res.goals.find((g) => g.id === 'A').status, 'onTime');
    assert.equal(E.isSafe(res), true);
  }
});

test('the amount now in the plan is tried, so a passing amount is never missed (BUG-46, round 4)', () => {
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 2000, incomeGrowth: 0, essentialExpenses: 1000, debtPayment: 0,
    savings: 3000, emergencyMonths: 3, annualRate: 0, commitments: [] });
  const goals = (a) => [
    { id: 'A', dimension: 'life', amount: a, month: 12, priority: 1 },
    { id: 'B', dimension: 'life', amount: 30050, month: 12, priority: 2, effects: [{ type: 'recurring', amount: 2000, durationMonths: 1 }] },
    { id: 'C', dimension: 'life', amount: 990, month: 12, priority: 3, effects: [{ type: 'income', amount: 9000, durationMonths: 1 }] }
  ];
  const o = { horizon: 120, minReserveMonths: 3 };
  // $11,960 passes the forward check: on time, safe, reserve kept.
  const r = E.simulate(p, goals(11960), o);
  assert.equal(E.findGoal(r, 'A').status, 'onTime');
  assert.equal(E.isSafe(r), true);
  assert.equal(E.reserveStatus(p, r, o).ok, true);
  // So neither budget can be below it.
  assert.equal(E.maxAmountNoHarm(p, goals(11960), 'A', o), 11960);
  assert.equal(E.maxAmountOnTime(p, goals(11960), 'A', o), 11960);
  // It sits in a $10 window: spending $11,950 fails, and the page says so.
  const build = (x) => E.withGoal(goals(11960), 'A', { amount: x });
  assert.equal(E.budgetFragility(p, build, 'A', o, 'onTime', null, 11960), 11950);
  // With an amount outside the window, the window may still be missed (methodology 10.22).
});

test('budgets stay inside what the goal input accepts (BUG-58, BUG-59)', () => {
  // BUG-58: the loan stays as entered; tuition never below it.
  const p = Object.assign({}, BASE.profile, { monthlyIncome: 2000, incomeGrowth: 0, essentialExpenses: 1000, debtPayment: 0,
    savings: 3000, emergencyMonths: 3, annualRate: 0, commitments: [] });
  const t = { id: 'grad', tuition: 40000, loanAmount: 15000, loanRate: 0, loanTerm: 120, months: 24, studyIncome: 2000, graceMonths: 6, month: 12, priority: 1 };
  const o = { horizon: 120, minReserveMonths: 3 };
  const b = E.templateBudgets(p, [E.gradGoal(t)], E.gradGoal, t, 'tuition', o, { min: 15000, max: 100000000 });
  for (const k of ['noHarm', 'onTime', 'alone']) assert.ok(b[k] === null || b[k] >= 15000, k);
  const t20 = Object.assign({}, t, { loanAmount: 20000, loanTerm: 12 });
  assert.deepEqual(E.templateBudgets(p, [E.gradGoal(t20)], E.gradGoal, t20, 'tuition', o, { min: 20000, max: 100000000 }),
    { noHarm: null, onTime: null, alone: null });
  // BUG-59: a smaller cap (monthly support: $100,000) is never exceeded.
  const rich = { monthlyIncome: 1000000, incomeGrowth: 0, essentialExpenses: 1000, debtPayment: 0, savings: 100000000,
    emergencyMonths: 3, annualRate: 0, commitments: [] };
  const g = [{ id: 'A', dimension: 'family', amount: 0, month: 1, priority: 1 }];
  const build = (x) => E.withGoal(g, 'A', { amount: x });
  assert.equal(E.maxValue(rich, build, 'A', { horizon: 120 }, 'onTime', null, 0, { max: 100000 }), 100000);
  assert.equal(E.maxValue(rich, build, 'A', { horizon: 120 }, 'theory', null, 0, { max: 100000 }), 100000);
  // A range with nothing in it (minimum above the cap) gives no budget.
  assert.equal(E.maxValue(rich, build, 'A', { horizon: 120 }, 'onTime', null, 0, { min: 200, max: 100 }), null);
});

