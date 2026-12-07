/*
 * Life-Centered Financial Planning — calculation engine
 *
 * Deterministic, dependency-free functions. The same inputs always give the
 * same outputs. All amounts are monthly, after-tax, in nominal dollars.
 * Months are counted from 1 (next month) to `horizon`.
 *
 * The engine only does arithmetic on cash, savings and debt. It never
 * recommends securities or asset allocations.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.LCFPEngine = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EPS = 0.005;
  // Engine version, printed on every report (rules up to C-21).
  var VERSION = '2026-12-06';

  function round2(x) {
    return Math.round(x * 100) / 100;
  }

  /* ---------- Cash flow ---------- */

  // Take-home income in month m, with an optional yearly raise.
  function incomeAt(profile, m) {
    var g = profile.incomeGrowth || 0;
    var years = Math.floor((m - 1) / 12);
    return profile.monthlyIncome * Math.pow(1 + g, years);
  }

  // Recurring commitments (e.g. supporting parents) active in month m.
  function commitmentsAt(profile, m) {
    var list = profile.commitments || [];
    var total = 0;
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var start = c.startMonth || 1;
      var end = c.endMonth || Infinity;
      if (m >= start && m <= end) total += c.amount;
    }
    return total;
  }

  // Non-negotiable outflow: essentials + minimum debt payment + commitments.
  // Essential expenses in month m, with an optional yearly change above
  // inflation (e.g. rent rising faster than prices), stepped like the raise.
  function essentialsAt(profile, m) {
    var g = profile.essentialGrowth || 0;
    return profile.essentialExpenses * Math.pow(1 + g, Math.floor((m - 1) / 12));
  }

  // A saving that replaces part of essentials (rent after buying a home,
  // transit after buying a car) can remove at most that part, as it stands in
  // month m (rule C-17). Without a stated part, the cap is all of essentials.
  function offsetCap(profile, key, m) {
    var part = profile[key + 'InEssentials'];
    var base = profile.essentialExpenses || 0;
    var cap = part == null ? base : Math.min(part, base);
    return base > 0 ? essentialsAt(profile, m) * cap / base : 0;
  }

  function fixedOutflow(profile, m) {
    return essentialsAt(profile, m) + profile.debtPayment + commitmentsAt(profile, m);
  }

  function surplusAt(profile, m) {
    return incomeAt(profile, m) - fixedOutflow(profile, m);
  }

  // Safety floor: N months of essentials and minimum debt payments.
  function debtMinimums(profile) {
    var list = profile.debts || [];
    var t = 0;
    for (var i = 0; i < list.length; i++) t += list[i].minPayment || 0;
    return t;
  }

  function emergencyFloor(profile) {
    return round2(profile.emergencyMonths * (profile.essentialExpenses + profile.debtPayment + debtMinimums(profile)));
  }

  /* ---------- Single-goal formulas (ignore other goals) ---------- */

  // Forward: months needed to grow `current` to `target` saving `monthly`.
  function monthsToReach(target, current, monthly, annualRate, maxMonths) {
    var r = (annualRate || 0) / 12;
    var cap = maxMonths || 600;
    var bal = current;
    if (bal >= target - EPS) return 0;
    for (var m = 1; m <= cap; m++) {
      bal = bal * (1 + r) + monthly;
      if (bal >= target - EPS) return m;
    }
    return null;
  }

  // Reverse: the most you can have after `months`, saving `monthly`.
  function maxAffordable(months, current, monthly, annualRate) {
    var r = (annualRate || 0) / 12;
    if (r === 0) return round2(current + monthly * months);
    var f = Math.pow(1 + r, months);
    return round2(current * f + monthly * (f - 1) / r);
  }

  // Monthly saving needed to reach `target` in `months`.
  function requiredMonthly(target, current, months, annualRate) {
    if (months <= 0) return Math.max(0, target - current);
    var r = (annualRate || 0) / 12;
    if (r === 0) return Math.max(0, round2((target - current) / months));
    var f = Math.pow(1 + r, months);
    return Math.max(0, round2((target - current * f) * r / (f - 1)));
  }

  // Standard level payment on an amortizing loan (rule: loan mechanism).
  function loanPayment(principal, annualRate, termMonths) {
    if (!(principal > 0) || !(termMonths > 0)) return 0;
    var r = (annualRate || 0) / 12;
    if (r === 0) return round2(principal / termMonths);
    return round2(principal * r / (1 - Math.pow(1 + r, -termMonths)));
  }

  /* ---------- Multi-goal simulation ---------- */

  function orderGoals(goals, order) {
    var copy = goals.slice();
    if (order && order.length) {
      copy.sort(function (a, b) {
        var ia = order.indexOf(a.id);
        var ib = order.indexOf(b.id);
        if (ia === -1) ia = order.length;
        if (ib === -1) ib = order.length;
        return ia - ib || (a.month || 0) - (b.month || 0);
      });
    } else {
      var p = function (g) { return g.priority == null ? 99 : g.priority; };
      copy.sort(function (a, b) {
        return p(a) - p(b) || (a.month || 0) - (b.month || 0);
      });
    }
    return copy;
  }

  /*
   * Each month:
   *   1. Income for the month, from the income schedule (base pay and raises,
   *      overridden by any active income-change mechanism).
   *   2. Pay the fixed outflow: essentials, commitments, monthly-cost changes
   *      of goals already completed, and every loan payment. A shortfall is
   *      drawn from the emergency fund, then recorded as a deficit.
   *   3. Fill the emergency fund up to its floor (the non-negotiable layer).
   *   4. Fund goals in priority order, each at the pace that reaches its
   *      amount by its target month ("save up by a date").
   *   5. Whatever is left goes to long-term savings.
   *   6. A goal that is due and still short draws the gap from long-term
   *      savings (rule M-01), never from the emergency fund.
   *   7. Completion: a goal that is reached and due is completed. Its savings
   *      mechanism decides what happens to the money ("spend": paid out;
   *      "reserve": kept, earmarked, no longer allocated). Its effects start:
   *      monthly-cost change, loan, income change, asset (methodology § 3).
   * Effects begin the month after completion unless `startOffset` says
   * otherwise (rule T-01).
   */
  function simulate(profile, goals, options) {
    var opts = options || {};
    var horizon = opts.horizon || 72;
    var r = (profile.annualRate || 0) / 12;
    var floor = emergencyFloor(profile);
    var floorStart = floor;
    var N = profile.emergencyMonths || 0;
    var ordered = orderGoals(goals, opts.order);
    var isPayoff = function (g) { return g.kind === 'payoff'; };

    var state = ordered.map(function (g) {
      return { goal: g, balance: 0, reachedMonth: null, spent: false, spentMonth: null, held: false, topUp: 0 };
    });

    // Loans and debts share one ledger: existing debts from the profile and
    // loans created when a goal completes.
    var loans = (profile.debts || []).map(function (d) {
      return { id: d.id, source: 'profile', balance: d.balance, startBalance: d.balance, annualRate: d.annualRate || 0, rate: (d.annualRate || 0) / 12,
               payment: d.minPayment || 0, startMonth: 1, left: null, interestPaid: 0, paidOffMonth: null,
               // DEBT-05: a minimum payment at or below the first month's interest never shrinks the debt.
               coversInterest: (d.minPayment || 0) > d.balance * (d.annualRate || 0) / 12 + EPS };
    });
    function loanById(id) {
      for (var x = 0; x < loans.length; x++) if (loans[x].id === id) return loans[x];
      return null;
    }
    // Debt payoff mechanism (DEBT-02 to DEBT-04): which debts, in what order.
    function payoffTargets(g) {
      var ids = g.debts || loans.filter(function (ln) { return ln.source === 'profile'; }).map(function (ln) { return ln.id; });
      var list = ids.map(loanById).filter(Boolean);
      var initial = {};
      list.forEach(function (ln) { initial[ln.id] = ln.balance; });
      if (g.method === 'snowball') {
        list.sort(function (a, b) { return initial[a.id] - initial[b.id]; });
      } else if (g.method !== 'custom') {
        list.sort(function (a, b) { return b.rate - a.rate; });   // avalanche (default)
      }
      return list;
    }
    var payoffPlans = {};
    // DEBT-02 and DEBT-04: spend up to the extra payment (plus minimums of
    // debts already cleared) on the targets in order. Returns the amount used.
    function payExtra(st, available, m) {
      var plan = payoffPlans[st.goal.id] || (payoffPlans[st.goal.id] = { targets: payoffTargets(st.goal) });
      var rolled = 0;
      if (st.goal.rollover !== false) {
        plan.targets.forEach(function (ln) { if (ln.paidOffMonth !== null) rolled += ln.payment; });
      }
      var budget = Math.min(available, (st.goal.extraMonthly || 0) + rolled);
      var used = 0;
      for (var tg = 0; tg < plan.targets.length && budget > EPS; tg++) {
        var tl = plan.targets[tg];
        if (tl.balance <= EPS) continue;
        var x = Math.min(budget, tl.balance);
        tl.balance -= x;
        budget -= x;
        used += x;
        if (tl.balance <= EPS) { tl.balance = 0; tl.paidOffMonth = m; }
      }
      st.balance += used;   // cumulative extra paid, for the ledger
      return used;
    }
    // Value of an asset in month m (P1-05): growth or depreciation from the
    // month it was bought; a home counts after its selling costs.
    function assetValue(as, m) {
      return as.value * Math.pow(1 + as.growth, (m - as.startMonth) / 12) * (1 - as.sellCost);
    }
    var recurring = [];   // { goalId, amount, startMonth, endMonth, offsets }
    var incomeFx = [];    // { goalId, amount, startMonth, endMonth }
    var assets = [];      // { goalId, value, growth, startMonth }

    var emergency = 0;
    var longTerm = 0;
    var deficit = 0;
    // Rule C-18: what the plan cannot pay is borrowed (a card balance at the
    // user's rate), repaid first from later surplus, and counted as a debt.
    var shortfallRate = (profile.shortfallRate || 0) / 12;
    var shortfallDebt = 0;
    var longTermDrawn = 0, longTermFirstDrawMonth = null;
    var reserveShortMonth = null;
    var shortfallInterest = 0;
    var shortfallClearedMonth = null;
    var emergencyFullMonth = null;

    // Month 0: existing savings fill the floor first, then goals, then long-term.
    var cash = profile.savings || 0;
    var e0 = Math.min(cash, floor);
    emergency += e0;
    cash -= e0;
    for (var i = 0; i < state.length; i++) {
      if (isPayoff(state[i].goal)) continue;
      var put = Math.min(cash, state[i].goal.amount);
      state[i].balance += put;
      cash -= put;
    }
    longTerm += cash;
    if (emergency >= floor - EPS) emergencyFullMonth = 0;
    // The basic minimum payment (profile.debtPayment) carries no balance.
    var unknownDebt = profile.debtPayment > 0 ? profile.debtPayment : 0;
    // Balance sheet today (month 0, CFP step 1), before any month runs.
    var startHeld = 0;
    state.forEach(function (x) { startHeld += x.balance; });
    var startLoans = loans.map(function (ln) { return { id: ln.id, source: ln.source, balance: round2(ln.balance) }; });
    var startDebt = 0;
    loans.forEach(function (ln) { startDebt += ln.balance; });
    var balanceSheetStart = {
      month: 0,
      assets: { emergency: round2(emergency), longTerm: round2(longTerm), reserves: round2(startHeld), property: [] },
      liabilities: { loans: startLoans, shortfall: 0 },
      totalAssets: round2(emergency + longTerm + startHeld),
      totalLiabilities: round2(startDebt),
      netWorth: round2(emergency + longTerm + startHeld - startDebt),
      complete: unknownDebt === 0,
      unknownDebtPayment: unknownDebt
    };

    var timeline = [];
    // Safety status over time, not only the month the floor first fills.
    var firstDrawMonth = null;
    var deficitFirstMonth = null;
    var emergencyMin = null;

    function startEffects(st, m) {
      var g = st.goal;
      if (g.runningCostMonthly) {
        recurring.push({ goalId: g.id, amount: g.runningCostMonthly, startMonth: m + 1, endMonth: Infinity });
      }
      var fx = g.effects || [];
      for (var e = 0; e < fx.length; e++) {
        var f = fx[e];
        var start = m + (f.startOffset == null ? 1 : f.startOffset);
        var end = f.durationMonths ? start + f.durationMonths - 1 : Infinity;
        if (f.type === 'recurring') {
          recurring.push({ goalId: g.id, amount: f.amount, startMonth: start, endMonth: end, offsets: f.offsets || null });
        } else if (f.type === 'income') {
          incomeFx.push({ goalId: g.id, amount: f.amount, startMonth: start, endMonth: end });
        } else if (f.type === 'loan' && f.principal > 0) {
          // Deferral (e.g. a student loan while in school): no payments for
          // `deferMonths`; interest accrues monthly unless `subsidized`, and the
          // payment is set on the balance when repayment starts.
          var defer = f.deferMonths || 0;
          loans.push({ id: g.id + (f.id ? ':' + f.id : ':loan'), source: g.id, balance: f.principal, startBalance: f.principal,
                       rate: (f.annualRate || 0) / 12, annualRate: f.annualRate || 0, term: f.termMonths,
                       payment: defer ? null : loanPayment(f.principal, f.annualRate, f.termMonths),
                       accrueStart: start, accrue: !f.subsidized, startMonth: start + defer, left: f.termMonths,
                       interestPaid: 0, paidOffMonth: null, coversInterest: true });
        } else if (f.type === 'asset') {
          assets.push({ goalId: g.id, kind: f.kind || g.template || 'asset', value: f.value, growth: f.annualGrowth || 0, sellCost: f.sellCostRate || 0, startMonth: m });
        }
      }
    }

    // BUG-21: a goal due by month 0 and already funded (a monthly support
    // goal that starts in month 1) completes before the first month, so its
    // effects begin in month 1.
    state.forEach(function (st) {
      if (isPayoff(st.goal) || st.goal.month == null || st.goal.month > 0) return;
      if (st.balance < st.goal.amount - EPS) return;
      st.reachedMonth = 0;
      st.spentMonth = 0;
      if (st.goal.kind === 'reserve') st.held = true;
      else { st.balance = 0; st.spent = true; }
      startEffects(st, 0);
    });

    for (var m = 1; m <= horizon; m++) {
      // 1. Income: the latest-starting active income change wins.
      var income = incomeAt(profile, m);
      var fxStart = -1;
      for (var n = 0; n < incomeFx.length; n++) {
        var ie = incomeFx[n];
        if (m >= ie.startMonth && m <= ie.endMonth && ie.startMonth > fxStart) {
          income = ie.amount;
          fxStart = ie.startMonth;
        }
      }
      // Stress test: income cut by a factor for a run of months (rule CAR-05).
      var stx = opts.stress;
      if (stx && m >= stx.startMonth && m < stx.startMonth + stx.months) {
        income *= stx.incomeFactor == null ? 0 : stx.incomeFactor;
      }

      // Interest on any unpaid shortfall carried from earlier months.
      if (shortfallDebt > EPS) {
        var si = shortfallDebt * shortfallRate;
        shortfallDebt += si;
        shortfallInterest += si;
      }

      // 2. Fixed outflow.
      var running = 0;
      var offUsed = {};
      var offTotal = 0;
      for (var q = 0; q < recurring.length; q++) {
        var rc = recurring[q];
        if (m < rc.startMonth || m > rc.endMonth) continue;
        if (rc.offsets && rc.amount < 0) {
          // C-17: a saving never removes more than the part of essentials it replaces.
          var room = Math.min(offsetCap(profile, rc.offsets, m) - (offUsed[rc.offsets] || 0),
                              essentialsAt(profile, m) - offTotal);
          var cut = Math.min(-rc.amount, Math.max(0, room));
          offUsed[rc.offsets] = (offUsed[rc.offsets] || 0) + cut;
          offTotal += cut;
          running -= cut;
        } else if (rc.amount < 0) {
          // BUG-19: spending less never takes essentials below zero; a cut
          // cannot create income.
          var roomAll = essentialsAt(profile, m) - offTotal;
          var cutAll = Math.min(-rc.amount, Math.max(0, roomAll));
          offTotal += cutAll;
          running -= cutAll;
        } else {
          running += rc.amount;
        }
      }
      var debtPaid = 0;
      for (var l = 0; l < loans.length; l++) {
        var ln = loans[l];
        if (ln.balance <= EPS) continue;
        if (m < ln.startMonth) {
          if (ln.accrueStart != null && m >= ln.accrueStart && ln.accrue) {
            var acc = ln.balance * ln.rate;
            ln.balance += acc;
            ln.interestPaid += acc;
          }
          continue;
        }
        if (ln.payment === null) ln.payment = loanPayment(ln.balance, ln.annualRate, ln.term);
        var interest = ln.balance * ln.rate;
        // The last scheduled payment clears the cents left by rounding.
        var due = ln.left === 1 ? ln.balance + interest : Math.min(ln.payment, ln.balance + interest);
        if (ln.left !== null) ln.left -= 1;
        ln.balance = ln.balance + interest - due;
        ln.interestPaid += interest;
        debtPaid += due;
        if (ln.balance <= EPS) { ln.balance = 0; ln.paidOffMonth = m; }
      }
      var essentials = essentialsAt(profile, m);
      // Expense shock (stress test): a one-off bill in a given month.
      var shock = 0;
      (opts.shocks || []).forEach(function (sh) { if (sh.month === m) shock += sh.amount; });
      var s = income - essentials - profile.debtPayment - commitmentsAt(profile, m) - running - debtPaid - shock;
      var available = s;

      // Dynamic floor (decided 2026-12-05): N months of the essential outflow
      // as it stands this month, including ownership costs of completed goals
      // and every scheduled loan payment.
      var floorPrev = floor;
      floor = round2(N * Math.max(0, essentials + profile.debtPayment + running + debtPaid));
      if (floor < floorPrev - EPS && emergency > floor) {
        // The floor fell (a loan ended): the part no longer needed joins long-term savings.
        var release = Math.min(emergency - floor, floorPrev - floor);
        emergency -= release;
        longTerm += release;
      }

      if (s < 0) {
        var draw = Math.min(emergency, -s);
        if (draw > EPS && firstDrawMonth === null) firstDrawMonth = m;
        emergency -= draw;
        s += draw;
        // C-30: unrestricted long-term savings cover what the emergency fund
        // cannot, before anything is borrowed. Goal funds are not touched.
        if (s < 0 && longTerm > EPS) {
          var fromLt = Math.min(longTerm, -s);
          if (longTermFirstDrawMonth === null) longTermFirstDrawMonth = m;
          longTerm -= fromLt;
          longTermDrawn += fromLt;
          s += fromLt;
        }
        if (s < -EPS && deficitFirstMonth === null) deficitFirstMonth = m;
        if (s < 0) {
          deficit += -s;
          shortfallDebt += -s;
          s = 0;
        }
      }

      // C-18: repay the shortfall balance before anything else.
      var repay = 0;
      if (shortfallDebt > EPS && s > 0) {
        repay = Math.min(s, shortfallDebt);
        shortfallDebt -= repay;
        s -= repay;
        if (shortfallDebt <= EPS) { shortfallDebt = 0; shortfallClearedMonth = m; }
      }

      // 3. Floor. A payoff goal whose start point is below the full floor
      // (DEBT-03 lowered by the user) is paid once the floor reaches that
      // point, before the rest of the floor and before every other goal.
      var paid = {};
      var extraDebt = 0;
      var early = state.filter(function (x) {
        return isPayoff(x.goal) && x.reachedMonth === null && N > 0 &&
          x.goal.startAfterMonths != null && x.goal.startAfterMonths < N;
      });
      var floorA = floor;
      early.forEach(function (x) { floorA = Math.min(floorA, floor * Math.max(0, x.goal.startAfterMonths) / N); });
      var toFloor = Math.min(s, Math.max(0, floorA - emergency));
      emergency += toFloor;
      s -= toFloor;
      if (early.length && emergency >= floorA - EPS) {
        early.forEach(function (x) {
          var u = payExtra(x, s, m);
          x.earlyMonth = m;
          paid[x.goal.id] = round2(u);
          extraDebt += u;
          s -= u;
        });
      }
      var toFloor2 = Math.min(s, Math.max(0, floor - emergency));
      emergency += toFloor2;
      s -= toFloor2;
      toFloor += toFloor2;
      if (emergencyFullMonth === null && emergency >= floor - EPS) emergencyFullMonth = m;

      // 4. Goals. Where this month's pay went, for the paycheck ledger.
      for (var j = 0; j < state.length; j++) {
        var st = state[j];
        if (paid[st.goal.id] === undefined) paid[st.goal.id] = 0;
        if (st.reachedMonth !== null || s <= 0) continue;
        if (isPayoff(st.goal)) {
          if (st.earlyMonth === m) continue;   // already paid before the rest of the floor
          var startAt = st.goal.startAfterMonths == null ? N : st.goal.startAfterMonths;
          if (N > 0 && emergency < floor * Math.min(1, startAt / N) - EPS) continue;
          var usedP = payExtra(st, s, m);
          paid[st.goal.id] = round2(usedP);
          extraDebt += usedP;
          s -= usedP;
          continue;
        }
        var need = st.goal.amount - st.balance;
        var left = Math.max(1, st.goal.month - m + 1);
        // C-30: whole dollars, rounded up so the goal is funded exactly by
        // its month; the last month takes what is left.
        var pay = Math.min(Math.floor(s + 1e-9), Math.ceil(need / left - 1e-9), need);
        if (pay < 0) pay = 0;
        st.balance += pay;
        paid[st.goal.id] = round2(pay);
        s -= pay;
      }
      var toLongTerm = s;

      // 5. Long-term savings.
      longTerm += s;

      // 6. Rule M-01: a goal that is due (or overdue) and still short may draw on
      // long-term savings, in priority order. The emergency fund is never used.
      for (var u = 0; u < state.length; u++) {
        var su = state[u];
        if (isPayoff(su.goal) || su.reachedMonth !== null || m < su.goal.month || longTerm <= 0) continue;
        var take = Math.min(su.goal.amount - su.balance, longTerm);
        if (take > 0) {
          su.balance += take;
          su.topUp += take;
          longTerm -= take;
        }
      }

      emergency *= 1 + r;
      longTerm *= 1 + r;
      // BUG-36: interest can be what fills the fund, so check after it too.
      if (emergencyFullMonth === null && emergency >= floor - EPS) emergencyFullMonth = m;
      // BUG-35: once full, the fund must keep up with a target that rises.
      if (emergencyFullMonth !== null && reserveShortMonth === null && emergency < floor - 0.5) reserveShortMonth = m;
      if (emergencyFullMonth !== null) {
        emergencyMin = emergencyMin === null ? emergency : Math.min(emergencyMin, emergency);
      }

      // 7. Completion.
      var balances = {};
      for (var k = 0; k < state.length; k++) {
        var sk = state[k];
        if (isPayoff(sk.goal)) {
          var pl = payoffPlans[sk.goal.id] || (payoffPlans[sk.goal.id] = { targets: payoffTargets(sk.goal) });
          if (sk.reachedMonth === null && pl.targets.every(function (ln) { return ln.balance <= EPS; })) {
            sk.reachedMonth = m;
            sk.spentMonth = m;
          }
          balances[sk.goal.id] = round2(sk.balance);
          continue;
        }
        if (!sk.spent) sk.balance *= 1 + r;
        if (sk.held && sk.goal.useMonth != null && m >= sk.goal.useMonth) {
          // The user marks the reserve as used: it is paid out like a one-off payment.
          longTerm += Math.max(0, sk.balance - sk.goal.amount);
          sk.balance = 0;
          sk.held = false;
          sk.spent = true;
          sk.usedMonth = m;
          balances[sk.goal.id] = 0;
          continue;
        }
        if (sk.held) {
          // A reserve stays at its amount; interest on it joins long-term savings.
          longTerm += Math.max(0, sk.balance - sk.goal.amount);
          sk.balance = Math.min(sk.balance, sk.goal.amount);
        }
        if (sk.reachedMonth === null && sk.balance >= sk.goal.amount - EPS) {
          sk.reachedMonth = m;
        }
        if (sk.reachedMonth !== null && !sk.spent && !sk.held && m >= sk.goal.month) {
          // Interest earned beyond the goal amount stays with the household.
          longTerm += Math.max(0, sk.balance - sk.goal.amount);
          if (sk.goal.kind === 'reserve') {
            sk.balance = sk.goal.amount;
            sk.held = true;
          } else {
            sk.balance = 0;
            sk.spent = true;
          }
          sk.spentMonth = m;
          startEffects(sk, m);
        }
        balances[sk.goal.id] = round2(sk.balance);
      }

      var debtTotal = shortfallDebt;
      for (var d2 = 0; d2 < loans.length; d2++) debtTotal += loans[d2].balance;
      var heldNow = 0;
      state.forEach(function (x) { if (!x.spent && !isPayoff(x.goal)) heldNow += x.balance; });
      var assetNow = 0;
      assets.forEach(function (as) { assetNow += assetValue(as, m); });

      timeline.push({
        month: m,
        income: round2(income),
        surplus: round2(available),
        floor: floor,
        alloc: { essentials: round2(essentials), shock: round2(shock), running: round2(running), debt: round2(debtPaid), extraDebt: round2(extraDebt), shortfallRepay: round2(repay), floor: round2(toFloor), goals: paid, longTerm: round2(toLongTerm) },
        commitments: round2(commitmentsAt(profile, m)),
        emergency: round2(emergency),
        longTerm: round2(longTerm),
        reserves: round2(heldNow),
        shortfallDebt: round2(shortfallDebt),
        debt: round2(debtTotal),
        netWorth: round2(emergency + longTerm + heldNow + assetNow - debtTotal),
        goals: balances
      });
    }

    var results = state.map(function (st) {
      var reached = st.reachedMonth;
      var target = st.goal.month == null ? Infinity : st.goal.month;
      var status = reached === null ? 'notReached' : reached <= target ? 'onTime' : 'late';
      return {
        id: st.goal.id,
        kind: st.goal.kind || 'spend',
        targetMonth: st.goal.month,
        reachedMonth: reached,
        completedMonth: st.spentMonth,
        delay: reached === null || target === Infinity ? null : Math.max(0, reached - st.goal.month),
        status: status,
        topUp: round2(st.topUp),
        fundedAtHorizon: round2(st.spent ? st.goal.amount : st.balance),
        extraPaid: isPayoff(st.goal) ? round2(st.balance) : undefined,
        usedMonth: st.usedMonth == null ? undefined : st.usedMonth
      };
    });

    var debtsOut = loans.map(function (ln) {
      return { id: ln.id, source: ln.source, startMonth: ln.startMonth, payment: ln.payment === null ? null : round2(ln.payment),
               coversInterest: ln.coversInterest, startBalance: round2(ln.startBalance || 0), annualRate: ln.annualRate || 0,
               balanceAtHorizon: round2(ln.balance), interestPaid: round2(ln.interestPaid), paidOffMonth: ln.paidOffMonth };
    });
    var assetsOut = assets.map(function (as) {
      var months = horizon - as.startMonth;
      var v = as.value * Math.pow(1 + as.growth, months / 12);
      // Net worth counts what the asset would bring after selling costs.
      return { goalId: as.goalId, kind: as.kind, value: round2(as.value), valueAtHorizon: round2(v), netValueAtHorizon: round2(v * (1 - as.sellCost)) };
    });
    var held = 0;
    state.forEach(function (st) { if (!st.spent && !isPayoff(st.goal)) held += st.balance; });
    // One balance sheet (P1-05, rule C-19): what is owned minus what is owed,
    // from unrounded figures; only the totals are rounded.
    var assetTotal = 0;
    assets.forEach(function (as) { assetTotal += assetValue(as, horizon); });
    var loanTotal = 0;
    loans.forEach(function (ln) { loanTotal += ln.balance; });
    var totalAssets = emergency + longTerm + held + assetTotal;
    var totalLiabilities = loanTotal + shortfallDebt;
    var net = totalAssets - totalLiabilities;
    var balanceSheet = {
      month: horizon,
      assets: { emergency: round2(emergency), longTerm: round2(longTerm), reserves: round2(held),
                property: assetsOut.map(function (a) { return { goalId: a.goalId, kind: a.kind, value: a.netValueAtHorizon }; }) },
      liabilities: { loans: debtsOut.filter(function (d) { return d.balanceAtHorizon > 0; }).map(function (d) { return { id: d.id, source: d.source, balance: d.balanceAtHorizon }; }),
                     shortfall: round2(shortfallDebt) },
      totalAssets: round2(totalAssets),
      totalLiabilities: round2(totalLiabilities),
      netWorth: round2(net),
      // C-22: a payment with no balance behind it is an unknown liability, not zero.
      complete: unknownDebt === 0,
      unknownDebtPayment: unknownDebt
    };

    return {
      order: ordered.map(function (g) { return g.id; }),
      floor: floorStart,
      floorEnd: floor,
      emergencyFullMonth: emergencyFullMonth,
      reserveShortMonth: reserveShortMonth,
      emergencyFirstDrawMonth: firstDrawMonth,
      emergencyMin: emergencyMin === null ? null : round2(emergencyMin),
      emergencyEnd: round2(emergency),
      deficit: round2(deficit),
      deficitFirstMonth: deficitFirstMonth,
      shortfallDebtAtHorizon: round2(shortfallDebt),
      shortfallInterest: round2(shortfallInterest),
      shortfallClearedMonth: shortfallClearedMonth,
      longTermDrawn: round2(longTermDrawn), longTermFirstDrawMonth: longTermFirstDrawMonth,
      balanceSheet: balanceSheet,
      balanceSheetStart: balanceSheetStart,
      longTermAtHorizon: round2(longTerm),
      debts: debtsOut,
      assets: assetsOut,
      netWorthAtHorizon: round2(net),
      goals: results,
      timeline: timeline
    };
  }

  function findGoal(result, id) {
    for (var i = 0; i < result.goals.length; i++) {
      if (result.goals[i].id === id) return result.goals[i];
    }
    return null;
  }

  function withGoal(goals, id, changes) {
    return goals.map(function (g) {
      if (g.id !== id) return g;
      var copy = {};
      for (var key in g) copy[key] = g[key];
      for (var c in changes) copy[c] = changes[c];
      return copy;
    });
  }

  /* ---------- Forward and reverse planning inside the full plan ---------- */

  // Earliest target month at which this goal is reached on time,
  // keeping every other goal and the priority order as they are.
  function earliestMonth(profile, goals, goalId, options) {
    var horizon = (options && options.horizon) || 72;
    for (var m = 1; m <= horizon; m++) {
      var res = simulate(profile, withGoal(goals, goalId, { month: m }), options);
      if (findGoal(res, goalId).status === 'onTime') return m;
    }
    return null;
  }

  // A plan is safe (audit 2026-12-06, P0-03; rule C-04) when it never leaves
  // a bill unpaid and never draws the emergency fund. Being no worse than an
  // unsafe plan is not safe.
  function isSafe(res) {
    return res.deficit <= EPS && res.emergencyFirstDrawMonth === null;
  }

  // One risk status (audit 2026-12-06 round 2, rule C-23). Three things kept
  // apart: the user's goals, the baseline cash flow, and resilience (an
  // emergency reserve of at least options.minReserveMonths months). A plan is
  // called safe only when the cash flow holds and the reserve is there.
  // One reserve test for every module (BUG-34): the target meets the
  // minimum, the plan fills it, and once full it keeps up with the target
  // as that rises (BUG-35).
  function reserveStatus(profile, res, options) {
    var min = (options && options.minReserveMonths) || 0;
    var months = profile.emergencyMonths || 0;
    var targetOk = months >= min;
    var filled = !(res.floor > EPS) || res.emergencyFullMonth !== null;
    var kept = res.reserveShortMonth == null;
    return { min: min, months: months, targetOk: targetOk, filled: filled, kept: kept,
             funded: filled && kept, ok: targetOk && filled && kept };
  }

  function riskStatus(profile, res, options) {
    var rs = reserveStatus(profile, res, options);
    var goalsOk = res.goals.every(function (g) { return g.kind === 'payoff' || g.status === 'onTime'; });
    var cashflow = isSafe(res);
    return { goalsOk: goalsOk, cashflow: cashflow, reserveMonths: rs.months, reserveMin: rs.min,
             reserveTargetOk: rs.targetOk, reserveFunded: rs.funded, reserveFilled: rs.filled, reserveKept: rs.kept,
             reserveFundedMonth: res.emergencyFullMonth, reserveShortMonth: res.reserveShortMonth,
             reserveNow: res.balanceSheetStart.assets.emergency,
             reserve: rs.ok, safe: cashflow && rs.ok };
  }


  // Earliest affordable date (C-24): the first target month at which the
  // goal is reached on time and the plan's cash flow stays safe, ownership
  // costs and loans included. Planned date = goal.month; projected purchase
  // date = the result's completedMonth.
  // Affordability is judged past the planning horizon (C-24, revised): a
  // purchase in the last months would otherwise look affordable only because
  // its running costs fall after the horizon.
  var AFFORD_TAIL = 24;
  function tailOptions(options) {
    var o = {};
    for (var k in (options || {})) o[k] = options[k];
    o.horizon = ((options && options.horizon) || 72) + AFFORD_TAIL;
    return o;
  }
  function addsBurden(withRes, withoutRes) {
    var drawEarlier = withRes.emergencyFirstDrawMonth != null &&
      (withoutRes.emergencyFirstDrawMonth == null || withRes.emergencyFirstDrawMonth < withoutRes.emergencyFirstDrawMonth);
    return withRes.deficit > withoutRes.deficit + 0.5 || drawEarlier;
  }

  function earliestAffordable(profile, goals, goalId, options) {
    var horizon = (options && options.horizon) || 72;
    // BUG-34: the same reserve test as the budgets and riskStatus.
    var needReserve = !!(options && options.minReserveMonths);
    if (needReserve && (profile.emergencyMonths || 0) < options.minReserveMonths) return null;
    var tail = tailOptions(options);
    var without = simulate(profile, withoutGoal(goals, goalId), tail);
    for (var m = 1; m <= horizon; m++) {
      var gs = withGoal(goals, goalId, { month: m });
      var res = simulate(profile, gs, options);
      if (findGoal(res, goalId).status !== 'onTime' || !isSafe(res)) continue;
      if (needReserve && !reserveStatus(profile, res, options).ok) continue;
      var resT = simulate(profile, gs, tail);
      if (addsBurden(resT, without)) continue;
      if (needReserve && !reserveStatus(profile, resT, options).ok) continue;   // BUG-34: after the horizon too
      return m;
    }
    return null;
  }

  // Three questions about one goal (C-28):
  //   funded     - is the money there by the purchase? (reachedMonth)
  //   affordable - once bought, do its running costs and loan payments fit
  //                the cash flow? No added shortfall and no earlier
  //                emergency draw than without the goal, over the horizon
  //                plus AFFORD_TAIL months.
  //   sustainable - affordable, the emergency fund target meets the minimum,
  //                and no other goal is later than without this one.
  // level: 'notFunded' | 'unaffordable' | 'strained' | 'sustainable'.
  function goalAffordability(profile, goals, goalId, options) {
    var res = simulate(profile, goals, options);
    var g = findGoal(res, goalId);
    if (!g) return null;
    var tail = tailOptions(options);
    var rest = withoutGoal(goals, goalId);
    var withT = simulate(profile, goals, tail);
    var withoutT = simulate(profile, rest, tail);
    var without = simulate(profile, rest, options);
    var funded = g.completedMonth != null;
    var affordable = funded && !addsBurden(withT, withoutT);
    var hurt = res.goals.filter(function (x) {
      if (x.id === goalId || x.kind === 'payoff') return false;
      var y = findGoal(without, x.id);
      if (!y) return false;
      if (x.completedMonth == null) return y.completedMonth != null;
      return y.completedMonth != null && x.completedMonth > y.completedMonth;
    }).map(function (x) { return x.id; });
    // BUG-34: the same test as riskStatus, over the horizon and after it.
    var reserveOk = reserveStatus(profile, res, options).ok && reserveStatus(profile, withT, options).ok;
    var sustainable = affordable && reserveOk && !hurt.length;
    return {
      fundedMonth: g.reachedMonth, purchaseMonth: g.completedMonth,
      funded: funded, affordable: affordable, sustainable: sustainable,
      // Shown amounts stay within the horizon so they match the rest of the page.
      addedShortfall: Math.max(0, round2(res.deficit - without.deficit)),
      addedShortfallTail: Math.max(0, round2(withT.deficit - withoutT.deficit)),
      othersLater: hurt, reserveOk: reserveOk,
      level: !funded ? 'notFunded' : !affordable ? 'unaffordable' : !sustainable ? 'strained' : 'sustainable'
    };
  }


  // Generic reverse planning (methodology § 5, question 2): the largest value
  // x for which build(x) still passes. `build(x)` returns the goal list with
  // the goal rebuilt at x (an amount, a car price, a house price ...).
  //   criterion 'onTime' (trade-off budget): the goal is reached by its
  //     month and the whole plan is safe.
  //   criterion 'noHarm' (conservative budget): as 'onTime', and no other goal
  //     later than in `baseGoals`.
  //   criterion 'theory' (this goal's money alone): on time, and no more
  //     shortfall or earlier emergency draw than with the goal at zero. It
  //     makes no safety claim.
  // Returns null when no value qualifies.
  //
  // BUG-46 (round 3): what the result promises. Goals interact, so the
  // amounts that pass need not form one block; they can be windows a few
  // dollars wide. Only trying every dollar would find the largest one for
  // sure. The search promises less: the amount it returns passes every test
  // (it was simulated), and no amount at a grid point above it passes. See
  // budgetFragility for a check of the amounts just below.
  // hint (optional): the amount now in the plan. It is tried as well, so an
  // amount the forward check shows passing is never missed (BUG-46, round 4):
  // the budget is then at least that amount.
  //
  // bounds (optional) { min, max }: the amounts the goal's own input accepts
  // (BUG-58, BUG-59). A budget is always one you can enter: for study, no
  // tuition below the loan; for monthly support, no more than $100,000 a month.
  function maxValue(profile, build, goalId, options, criterion, baseGoals, hint, bounds) {
    var check = budgetCheck(profile, build, goalId, options, criterion, baseGoals);
    var r = searchRange(criterion, bounds);
    return check && r.start <= r.cap ? searchMax(check, r.start, hint, r.cap) : null;
  }
  function searchRange(criterion, bounds) {
    var b = bounds || {};
    var start = Math.max(criterion === 'noHarm' ? 1 : 0, Math.ceil(b.min || 0));
    var cap = b.max == null ? MAX_BUDGET : Math.min(MAX_BUDGET, Math.floor(b.max));
    return { start: start, cap: cap };
  }

  // The test for one candidate amount x behind maxValue: returns a function
  // x -> { pass, sig }, or null when no amount can pass.
  function budgetCheck(profile, build, goalId, options, criterion, baseGoals) {
    // C-23: without the minimum reserve no budget is safe, whatever the amount.
    // C-23, BUG-18, BUG-34: no safe budget without an adequate reserve.
    if (criterion !== 'theory' && options && options.minReserveMonths) {
      if ((profile.emergencyMonths || 0) < options.minReserveMonths) return null;
      // Whether the plan fills and keeps the reserve is checked for every
      // candidate amount below, not only at $0 (BUG-46).
    }
    var base = criterion === 'noHarm' ? simulate(profile, baseGoals, options) : null;
    // C-21: the conservative budget protects must and important goals; a wish may slip.
    var wish = {};
    (baseGoals || []).forEach(function (g) { if (g.importance === 'wish') wish[g.id] = true; });
    var zero = criterion === 'theory' ? simulate(profile, build(0), options) : null;
    // C-31: a safe budget must also be affordable after the purchase, judged
    // over the horizon plus AFFORD_TAIL months, the same test as C-28.
    var tail = criterion === 'theory' ? null : tailOptions(options);
    var needReserve = !!(options && options.minReserveMonths);
    var withoutT = tail ? simulate(profile, withoutGoal(build(0), goalId), tail) : null;
    // BUG-46 (round 2): each candidate returns whether it passes and a record
    // of why: the result of each test and which goals are reached within the
    // horizon (and within the tail, when it is simulated). searchMax narrows
    // any gap where this record changes, so a window of passing amounts
    // between two failures for different reasons is found.
    var reached = function (r) {
      return r.goals.filter(function (g) { return g.reachedMonth !== null; })
        .map(function (g) { return g.id; }).sort().join(',');
    };
    var check = function (x) {
      var gs = build(x);
      var res = simulate(profile, gs, options);
      var flags, rt = null;
      var onTime = findGoal(res, goalId).status === 'onTime';
      if (criterion === 'theory') {
        var deficitOk = !(res.deficit > zero.deficit + EPS);
        var drawOk = !(res.emergencyFirstDrawMonth !== null &&
          (zero.emergencyFirstDrawMonth === null || res.emergencyFirstDrawMonth < zero.emergencyFirstDrawMonth));
        flags = [onTime, deficitOk, drawOk];
      } else {
        var safe = isSafe(res);
        flags = [onTime, safe];
        // The months after the horizon are simulated only when the horizon
        // passes; otherwise the remaining tests are not run and read as unknown.
        if (onTime && safe) {
          rt = simulate(profile, gs, tail);
          // C-31: affordable after the purchase too.
          flags.push(!addsBurden(rt, withoutT));
          // BUG-34: every candidate amount, not only zero, must keep an
          // adequate reserve, over the horizon and the months after it.
          flags.push(!needReserve || (reserveStatus(profile, res, options).ok && reserveStatus(profile, rt, options).ok));
          var harmOk = true;
          if (criterion === 'noHarm') {
            for (var i = 0; i < base.goals.length; i++) {
              var bg = base.goals[i];
              if (bg.id === goalId || bg.reachedMonth === null || wish[bg.id]) continue;
              var a = findGoal(res, bg.id);
              if (!a || a.reachedMonth === null || a.reachedMonth > bg.reachedMonth) { harmOk = false; break; }
            }
          }
          flags.push(harmOk);
        }
      }
      return {
        pass: flags.length >= 3 && flags.every(Boolean),
        sig: flags.map(function (f) { return f ? '1' : '0'; }).join('') + '|' + reached(res) + '|' + (rt ? reached(rt) : '')
      };
    };
    return check;
  }

  // BUG-46 (round 3): a budget is fragile when spending somewhat less fails,
  // because a smaller amount moves other goals' months into a worse place.
  // Tries a fixed set of smaller amounts (amount - 1, - 10, - 100, - 1,000,
  // 99%, 95%, 90%, 75% and 50% of it, and the smallest amount searched) and
  // returns the largest one that fails, or null when they all pass. It is a
  // sample: a pass here does not prove every smaller amount passes.
  function budgetFragility(profile, build, goalId, options, criterion, baseGoals, amount, bounds) {
    if (amount == null) return null;
    var check = budgetCheck(profile, build, goalId, options, criterion, baseGoals);
    if (!check) return null;
    var start = searchRange(criterion, bounds).start;
    var probes = [amount - 1, amount - 10, amount - 100, amount - 1000,
      Math.floor(amount * 0.99), Math.floor(amount * 0.95), Math.floor(amount * 0.9),
      Math.floor(amount * 0.75), Math.floor(amount * 0.5), start];
    var seen = {};
    probes = probes.filter(function (x) { if (x < start || x >= amount || seen[x]) return false; seen[x] = true; return true; })
      .sort(function (p, q) { return q - p; });
    for (var i = 0; i < probes.length; i++) if (!check(probes[i]).pass) return probes[i];
    return null;
  }

  // BUG-46: the largest whole-dollar x for which check(x) passes, without
  // assuming that amounts pass or fail in one block. Goals interact (a bigger
  // goal can finish later and shift other goals), so a window of passing
  // amounts can sit between two failures.
  // check(x) returns { pass, sig }: sig records the result of each test, so
  // two amounts with the same sig failed (or passed) for the same reasons. A
  // plain true/false is accepted too.
  //   1. Grid: searchGrid(start, hint), which includes the plan's own amount.
  //   2. From the top down, every gap between neighbouring grid points whose
  //      ends differ in sig is halved until it is $1 wide. Amounts below the
  //      best one found are not tried.
  // Limit: a window is missed only if both ends of its grid gap fail with
  // exactly the same record (the same tests fail and the same goals are
  // reached). The grid points are at most 1/16 (6.25%) apart, and at most
  // $4,096 apart below $1,048,576.
  function searchMax(check, start, hint, cap) {
    var seen = {};
    var best = null;
    var at = function (x) {
      if (!(x in seen)) {
        var c = check(x);
        seen[x] = (c && typeof c === 'object') ? c : { pass: !!c, sig: c ? '1' : '0' };
        if (seen[x].pass && (best === null || x > best)) best = x;
      }
      return seen[x];
    };
    var pts = searchGrid(start, hint, cap);
    // Gaps in ascending order; pop() takes the highest first. Amounts below
    // the best one found are never tried.
    var gaps = [];
    for (var k = 0; k + 1 < pts.length; k++) gaps.push([pts[k], pts[k + 1]]);
    while (gaps.length) {
      var g = gaps.pop(), lo = g[0], hi = g[1];
      if (best !== null && hi <= best) continue;
      var top = at(hi);
      if (top.pass || hi - lo <= 1) continue;
      if (at(lo).sig === top.sig) continue;
      var mid = Math.floor((lo + hi) / 2);
      gaps.push([lo, mid]);
      gaps.push([mid, hi]);
    }
    if (best === null) at(start);
    return best;
  }
  // BUG-57: no budget above what a goal amount box accepts ($100,000,000).
  var MAX_BUDGET = 100000000;
  // The amounts tried first, whole dollars from the start: a ladder from $1
  // to $100m where each step is 1/16 above the last (about 11 steps per
  // doubling), 256 even steps up to $1,048,576 ($4,096 apart), and $100m
  // itself. Integer arithmetic only, so the reference model builds the same list.
  function searchGrid(start, hint, cap) {
    var top = cap == null ? MAX_BUDGET : cap;
    var pts = [start, top], x, j;
    // The plan's own amount, in whole dollars, when one is given.
    if (typeof hint === 'number' && isFinite(hint)) pts.push(Math.floor(hint));
    for (x = 1; x <= top; x += Math.max(1, Math.floor(x / 16))) pts.push(x);
    var step = (1048576 - start) / 256;
    for (j = 1; j <= 256; j++) pts.push(Math.floor(start + j * step));
    var seen = {};
    return pts.filter(function (y) { if (y < start || y > top || seen[y]) return false; seen[y] = true; return true; })
      .sort(function (p, q) { return p - q; });
  }

  // Largest amount for this goal that is still reached on time with the plan
  // safe, keeping every other goal and the priority order as they are.
  // criterion 'theory' gives the money-only ceiling instead.
  function currentAmount(goals, goalId) {
    var g = goals.filter(function (q) { return q.id === goalId; })[0];
    return g ? g.amount : null;
  }
  function maxAmountOnTime(profile, goals, goalId, options, criterion) {
    return maxValue(profile, function (x) { return withGoal(goals, goalId, { amount: x }); }, goalId, options, criterion || 'onTime',
      undefined, currentAmount(goals, goalId));
  }

  // Conservative budget: the largest amount for this goal that is reached on
  // time, keeps the plan safe (no unpaid bill, no emergency draw) and delays
  // no other goal beyond its baseline month. Returns null when not even $1
  // qualifies, for example when the plan is already unsafe.
  function maxAmountNoHarm(profile, goals, goalId, options) {
    return maxValue(profile, function (x) { return withGoal(goals, goalId, { amount: x }); }, goalId, options, 'noHarm', goals,
      currentAmount(goals, goalId));
  }

  /* ---------- Scenarios and decision impact ---------- */

  // Value-based priority presets. The safety floor always comes first and
  // long-term savings always take what is left; only goal order changes.
  var SCENARIOS = {
    balanced: [],
    life: ['life'],
    family: ['family'],
    development: ['development'],
    wealth: ['wealth']
  };

  // Importance (rule C-21, CFP step 2): must, important (the default) or
  // wish. It ranks before the value preset; within a rank, the preset's
  // dimension first, then the earlier month.
  var IMPORTANCE = { must: 0, important: 1, wish: 2 };
  function importanceRank(g) { var r = IMPORTANCE[g.importance]; return r == null ? 1 : r; }

  function scenarioOrder(goals, scenarioId) {
    var first = SCENARIOS[scenarioId] || [];
    var copy = goals.slice().sort(function (a, b) {
      var fa = first.indexOf(a.dimension) === -1 ? 1 : 0;
      var fb = first.indexOf(b.dimension) === -1 ? 1 : 0;
      return importanceRank(a) - importanceRank(b) || fa - fb || a.month - b.month;
    });
    return copy.map(function (g) { return g.id; });
  }

  function compareScenarios(profile, goals, options) {
    var out = {};
    for (var id in SCENARIOS) {
      var opts = {};
      for (var k in options) opts[k] = options[k];
      opts.order = scenarioOrder(goals, id);
      out[id] = simulate(profile, goals, opts);
    }
    return out;
  }

  // How a change to the plan shifts every goal and long-term savings.
  // `optionsAfter` lets the change include a new priority order.
  function decisionImpact(profile, goalsBefore, goalsAfter, options, optionsAfter) {
    var a = simulate(profile, goalsBefore, options);
    var b = simulate(profile, goalsAfter, optionsAfter || options);
    var ids = {};
    a.goals.forEach(function (g) { ids[g.id] = true; });
    b.goals.forEach(function (g) { ids[g.id] = true; });
    var changes = Object.keys(ids).map(function (id) {
      var ga = findGoal(a, id);
      var gb = findGoal(b, id);
      return {
        id: id,
        before: ga ? ga.reachedMonth : null,
        after: gb ? gb.reachedMonth : null,
        shift: ga && gb && ga.reachedMonth !== null && gb.reachedMonth !== null
          ? gb.reachedMonth - ga.reachedMonth
          : null
      };
    });
    return {
      before: a,
      after: b,
      changes: changes,
      longTermChange: round2(b.longTermAtHorizon - a.longTermAtHorizon)
    };
  }


  /* ---------- Templates (methodology § 4) ---------- */

  // Car: one-off payment (full price, or down payment plus fees), an optional
  // loan, a monthly-cost change (ownership cost minus the transit it
  // replaces), and the car as an asset when `depreciation` is given.
  function carGoal(p) {
    var fee = p.feeRate || 0;
    var loan = p.financing === 'loan';
    var down = loan ? (p.downShare == null ? 0.2 : p.downShare) : 1;
    var effects = [];
    if (p.ownershipMonthly) effects.push({ type: 'recurring', amount: p.ownershipMonthly });
    // The transit a car replaces comes out of essentials, never more than the transport in them (C-17).
    if (p.transitMonthly) effects.push({ type: 'recurring', amount: -p.transitMonthly, offsets: 'transport' });
    if (loan) effects.push({ type: 'loan', principal: round2(p.price * (1 - down)), annualRate: p.annualRate || 0, termMonths: p.termMonths || 60 });
    if (p.depreciation != null) effects.push({ type: 'asset', value: p.price, annualGrowth: -p.depreciation });
    return {
      id: p.id || 'car', dimension: p.dimension || 'life', kind: 'spend',
      amount: round2(p.price * (down + fee)), month: p.month, priority: p.priority,
      template: 'car', effects: effects
    };
  }


  // Three budgets for any template, solved for one of its inputs (a car's
  // or a home's price, a program's tuition), so loans, fees and monthly costs
  // move with it (rules CAR-03, C-04).
  function templateBudgets(profile, goals, template, params, key, options, bounds) {
    var id = template(params).id;
    var build = function (x) {
      var p = {};
      for (var k in params) p[k] = params[k];
      p[key] = x;
      return replaceGoal(goals, template(p));
    };
    var alone = function (x) { return build(x).filter(function (g) { return g.id === id; }); };
    return {
      noHarm: maxValue(profile, build, id, options, 'noHarm', build(params[key]), params[key], bounds),
      onTime: maxValue(profile, build, id, options, 'onTime', undefined, params[key], bounds),
      alone: maxValue(profile, alone, id, options, 'theory', undefined, params[key], bounds)
    };
  }

  function carPriceBudgets(profile, goals, params, options) {
    return templateBudgets(profile, goals, carGoal, params, 'price', options);
  }

  // Rent or buy (housing module): the same plan with the home bought, and
  // with it left out (rent continues inside essential expenses).
  function rentVsBuy(profile, goals, houseParams, options) {
    var h = houseGoal(houseParams);
    var buy = simulate(profile, replaceGoal(goals, h), options);
    var rent = simulate(profile, withoutGoal(goals, h.id), options);
    var bought = findGoal(buy, h.id);
    var mort = buy.debts.filter(function (d) { return d.source === h.id; })[0];
    var asset = buy.assets.filter(function (a) { return a.goalId === h.id; })[0];
    var after = bought && bought.completedMonth !== null && bought.completedMonth < buy.timeline.length
      ? buy.timeline[bought.completedMonth].surplus : null;
    var rentAfter = bought && bought.completedMonth !== null && bought.completedMonth < rent.timeline.length
      ? rent.timeline[bought.completedMonth].surplus : null;
    return {
      buy: { result: buy, purchaseMonth: bought ? bought.completedMonth : null, fundedMonth: bought ? bought.reachedMonth : null, monthlyAfter: after,
             homeEquity: asset ? round2(asset.netValueAtHorizon - (mort ? mort.balanceAtHorizon : 0)) : null,
             mortgageInterest: mort ? mort.interestPaid : 0, netWorthAtHorizon: buy.netWorthAtHorizon },
      rent: { result: rent, monthlyAfter: rentAfter, netWorthAtHorizon: rent.netWorthAtHorizon },
      netWorthDifference: round2(buy.netWorthAtHorizon - rent.netWorthAtHorizon)
    };
  }

  // Pay debt faster or save (debt module, question 4): the plan with the
  // payoff goal, and the same plan without it, where that money follows the
  // normal order (other goals, then long-term savings).
  function debtVsSave(profile, goals, payoffGoal, options) {
    var withPay = simulate(profile, goals.concat([payoffGoal]), options);
    var without = simulate(profile, goals, options);
    var sum = function (res) {
      var targets = res.debts.filter(function (d) { return d.source === 'profile' &&
        (!payoffGoal.debts || payoffGoal.debts.indexOf(d.id) !== -1); });
      var interest = 0;
      var freeMonth = 0;
      targets.forEach(function (d) {
        interest += d.interestPaid;
        freeMonth = d.paidOffMonth === null || freeMonth === null ? null : Math.max(freeMonth, d.paidOffMonth);
      });
      return { result: res, interest: round2(interest), debtFreeMonth: targets.length ? freeMonth : null,
               longTermAtHorizon: res.longTermAtHorizon, netWorthAtHorizon: res.netWorthAtHorizon, deficit: res.deficit };
    };
    var a = sum(withPay);
    var b = sum(without);
    return { payDebt: a, save: b, interestSaved: round2(b.interest - a.interest),
             netWorthDifference: round2(a.netWorthAtHorizon - b.netWorthAtHorizon) };
  }

  /* ---------- Metrics dictionary (audit 2026-12-06, P1-06; rule C-20) ----------
   * One definition per metric, used by every module.
   *   dti            Debt-to-income: scheduled debt payments ÷ gross (pre-tax)
   *                  income. Needs profile.grossMonthlyIncome; gross moves with
   *                  take-home in the same proportion. Compared with the CFPB
   *                  guidelines, which use gross income.
   *   debtService    Debt service burden: scheduled debt payments ÷ take-home
   *                  income. A cash-flow measure; no outside benchmark.
   *   savingsRatio   Money set aside this month (emergency fund, goals,
   *                  long-term savings, extra and shortfall repayments) ÷
   *                  take-home income.
   *   liquidity      Uncommitted liquid savings (emergency reserve plus
   *                  unrestricted long-term savings; money already set aside
   *                  for goals is excluded) ÷ this month's essential outflow
   *                  (essentials, commitments, running costs, scheduled debt
   *                  payments): months the household could pay essentials.
   *                  The series also reports totalLiquid, emergencyReserve,
   *                  unrestricted and committed separately.
   *   netWorth       Total assets (savings, reserves, property at its value
   *                  after selling costs) − total liabilities (loans, debts,
   *                  unpaid shortfall).
   * Scheduled payments only; extra payments are a choice, not a burden. */
  var METRICS = ['dti', 'debtService', 'savingsRatio', 'liquidity', 'netWorth'];

  function metrics(profile, result) {
    var payoffIds = {};
    result.goals.forEach(function (g) { if (g.kind === 'payoff') payoffIds[g.id] = true; });
    var mortgages = result.debts.filter(function (d) { return /mortgage/.test(d.id); });
    var grossShare = profile.grossMonthlyIncome > 0 && profile.monthlyIncome > 0
      ? profile.grossMonthlyIncome / profile.monthlyIncome : null;
    var series = result.timeline.map(function (row) {
      var a = row.alloc;
      var scheduled = a.debt + profile.debtPayment;
      var owner = mortgages.some(function (d) { return row.month >= d.startMonth && (d.paidOffMonth === null || row.month <= d.paidOffMonth); });
      var gross = grossShare === null ? null : row.income * grossShare;
      var saved = a.floor + a.longTerm + a.extraDebt + (a.shortfallRepay || 0);
      // BUG-15: a payoff goal's money is already in extraDebt.
      for (var g in a.goals) if (!payoffIds[g]) saved += a.goals[g];
      var outflow = a.essentials + row.commitments + a.running + scheduled;
      // C-25: money set aside for goals is committed, not a reserve.
      var liquid = row.emergency + row.longTerm;
      return {
        month: row.month, homeowner: owner,
        dti: gross === null ? null : (gross > 0 ? scheduled / gross : (scheduled > 0 ? Infinity : 0)),
        debtService: row.income > 0 ? scheduled / row.income : (scheduled > 0 ? Infinity : 0),
        savingsRatio: row.income > 0 ? saved / row.income : null,
        liquidity: outflow > 0 ? liquid / outflow : null,
        totalLiquid: row.emergency + row.longTerm + row.reserves,
        emergencyReserve: row.emergency,
        unrestricted: row.longTerm,
        committed: row.reserves,
        netWorth: row.netWorth
      };
    });
    return { series: series, grossKnown: grossShare !== null };
  }

  // One net-worth view for every module (C-26). When a debt balance is
  // unknown the figure is only known assets minus known liabilities and is
  // never presented as a complete net worth.
  function netWorthView(result, at) {
    var bs = at === 'start' ? result.balanceSheetStart : result.balanceSheet;
    return { complete: !!bs.complete, value: bs.netWorth, unknownDebtPayment: bs.unknownDebtPayment || 0 };
  }

  // Debt health (C-27): a low payment-to-income ratio can hide a debt that
  // never shrinks. For each debt: whether the minimum payment covers the
  // first month's interest, whether the balance is larger at the horizon than
  // at the start (negative amortization in this plan), and the share of all
  // money paid on it that went to interest.
  function debtHealth(result) {
    var list = result.debts.map(function (d) {
      var start = d.startBalance || 0;
      // interestPaid in the results is interest charged (accrued). What was
      // actually paid in cash is the fall in balance plus that interest; any
      // interest above the cash paid was added to the balance (BUG-07).
      var paid = Math.max(0, start - d.balanceAtHorizon + d.interestPaid);
      return {
        interestAccrued: d.interestPaid, cashPaid: round2(paid),
        interestCapitalized: round2(Math.max(0, d.interestPaid - paid)),
        id: d.id, source: d.source, annualRate: d.annualRate || 0,
        startBalance: start, balanceAtHorizon: d.balanceAtHorizon,
        paysInterest: d.coversInterest !== false,
        grows: d.balanceAtHorizon > start + 0.5,
        cleared: d.paidOffMonth != null, paidOffMonth: d.paidOffMonth,
        interestPaid: d.interestPaid,
        interestShare: paid > 0 ? Math.min(d.interestPaid, paid) / paid : 0
      };
    });
    return {
      debts: list,
      growing: list.filter(function (d) { return d.grows; }),
      notCovering: list.filter(function (d) { return !d.paysInterest; }),
      uncleared: list.filter(function (d) { return !d.cleared && d.balanceAtHorizon > 0.5; })
    };
  }

  // Debt ratios against the CFPB guidelines (DEBT question 5, rule C-15).
  // The guideline is a share of gross income, so only the DTI is compared
  // with it; the take-home burden is reported beside it, never compared.
  // thresholds = { renter, homeowner }; a mortgage in the month makes the
  // homeowner guideline apply.
  function debtRatios(profile, result, thresholds) {
    var mt = metrics(profile, result);
    var maxOf = function (key) { return mt.series.reduce(function (x, r) { return r[key] == null ? x : Math.max(x, r[key]); }, 0); };
    var above = mt.grossKnown ? mt.series.filter(function (r) {
      return r.dti > (r.homeowner ? thresholds.homeowner : thresholds.renter) + 1e-9;
    }).length : null;
    return { grossKnown: mt.grossKnown, dtiMax: mt.grossKnown ? maxOf('dti') : null, monthsAbove: above,
             debtServiceMax: maxOf('debtService'), series: mt.series };
  }

  // Graduate school or training: tuition (minus any student loan) is the
  // one-off payment; income changes while studying and, optionally, after;
  // the loan is deferred while studying plus a grace period.
  function gradGoal(p) {
    // BUG-24: the loan pays tuition only, so it is never larger than tuition.
    var loanAmt = Math.min(p.loanAmount || 0, Math.max(0, p.tuition || 0));
    var effects = [{ type: 'income', amount: p.studyIncome || 0, durationMonths: p.months }];
    if (p.postIncome != null) effects.push({ type: 'income', amount: p.postIncome, startOffset: p.months + 1 });
    if (loanAmt > 0) {
      effects.push({ type: 'loan', principal: loanAmt, annualRate: p.loanRate || 0, termMonths: p.loanTerm || 120,
                     deferMonths: p.months + (p.graceMonths == null ? 6 : p.graceMonths), subsidized: !!p.subsidized });
    }
    return { id: p.id || 'grad', dimension: p.dimension || 'development', kind: 'spend', template: 'grad',
             amount: Math.max(0, round2(p.tuition - loanAmt)), month: p.month, priority: p.priority, effects: effects };
  }

  // Home purchase: down payment plus closing costs is the one-off payment;
  // a mortgage; rent stops and ownership costs start; the home is an asset.
  function houseGoal(p) {
    var down = p.downShare == null ? 0.2 : p.downShare;
    var effects = [];
    if (p.ownershipMonthly) effects.push({ type: 'recurring', amount: p.ownershipMonthly });
    // Rent stops, but never more rent than essentials contain (C-17).
    if (p.rentMonthly) effects.push({ type: 'recurring', amount: -p.rentMonthly, offsets: 'rent' });
    if (down < 1) effects.push({ type: 'loan', id: 'mortgage', principal: round2(p.price * (1 - down)),
                                 annualRate: p.mortgageRate || 0, termMonths: p.termMonths || 360 });
    var asset = { type: 'asset', value: p.price, annualGrowth: p.appreciation || 0 };
    if (p.sellingCostRate) asset.sellCostRate = p.sellingCostRate;
    effects.push(asset);
    return { id: p.id || 'house', dimension: p.dimension || 'wealth', kind: 'spend', template: 'house',
             amount: round2(p.price * (down + (p.closingRate || 0))), month: p.month, priority: p.priority, effects: effects };
  }

  // Sensitivity (methodology § 2): how the key results move when one input
  // changes. `change(profile, goals)` returns { profile, goals } with the change applied.
  function sensitivity(profile, goals, options, change) {
    var a = simulate(profile, goals, options);
    var c = change(JSON.parse(JSON.stringify(profile)), JSON.parse(JSON.stringify(goals)));
    var b = simulate(c.profile, c.goals, options);
    return {
      goals: a.goals.map(function (g) {
        var h = findGoal(b, g.id);
        return { id: g.id, before: g.reachedMonth, after: h ? h.reachedMonth : null,
                 shift: h && g.reachedMonth !== null && h.reachedMonth !== null ? h.reachedMonth - g.reachedMonth : null };
      }),
      longTermChange: round2(b.longTermAtHorizon - a.longTermAtHorizon),
      netWorthChange: round2(b.netWorthAtHorizon - a.netWorthAtHorizon),
      deficitChange: round2(b.deficit - a.deficit)
    };
  }

  function withoutGoal(goals, id) {
    return goals.filter(function (g) { return g.id !== id; });
  }

  function replaceGoal(goals, goal) {
    return goals.map(function (g) { return g.id === goal.id ? goal : g; });
  }

  // Run several variants that each change one thing, and report the same
  // figures for each (rule CAR-04). A variant is { label, goals, profile?, options? }.
  function compareVariants(profile, variants, options, focusId) {
    return variants.map(function (v) {
      var o = {};
      var k;
      for (k in options) o[k] = options[k];
      for (k in (v.options || {})) o[k] = v.options[k];
      var res = simulate(v.profile || profile, v.goals, o);
      var focus = focusId ? findGoal(res, focusId) : null;
      var after = null;
      if (focus && focus.completedMonth !== null && focus.completedMonth < res.timeline.length) {
        after = res.timeline[focus.completedMonth].surplus;
      }
      var interest = 0;
      res.debts.forEach(function (d) { if (focusId && d.source === focusId) interest += d.interestPaid; });
      return {
        label: v.label,
        result: res,
        focusMonth: focus ? focus.reachedMonth : null,
        focusPurchaseMonth: focus ? focus.completedMonth : null,
        focusStatus: focus ? focus.status : null,
        monthlyAfter: after,
        loanInterest: round2(interest),
        longTermAtHorizon: res.longTermAtHorizon,
        netWorthAtHorizon: res.netWorthAtHorizon,
        goals: res.goals
      };
    });
  }

  /* ---------- Reference rules (soft checks) ---------- */

  // Share of take-home income that a recurring cost would use.
  function shareOfIncome(profile, monthlyCost) {
    if (!profile.monthlyIncome) return null;
    return monthlyCost / profile.monthlyIncome;
  }

  return {
    incomeAt: incomeAt,
    commitmentsAt: commitmentsAt,
    fixedOutflow: fixedOutflow,
    surplusAt: surplusAt,
    emergencyFloor: emergencyFloor,
    monthsToReach: monthsToReach,
    maxAffordable: maxAffordable,
    requiredMonthly: requiredMonthly,
    loanPayment: loanPayment,
    debtMinimums: debtMinimums,
    orderGoals: orderGoals,
    simulate: simulate,
    findGoal: findGoal,
    withGoal: withGoal,
    earliestMonth: earliestMonth,
    maxAmountOnTime: maxAmountOnTime,
    maxAmountNoHarm: maxAmountNoHarm,
    SCENARIOS: SCENARIOS,
    scenarioOrder: scenarioOrder,
    importanceRank: importanceRank,
    VERSION: VERSION,
    compareScenarios: compareScenarios,
    decisionImpact: decisionImpact,
    shareOfIncome: shareOfIncome,
    carGoal: carGoal,
    gradGoal: gradGoal,
    houseGoal: houseGoal,
    carPriceBudgets: carPriceBudgets,
    templateBudgets: templateBudgets,
    rentVsBuy: rentVsBuy,
    debtVsSave: debtVsSave,
    debtRatios: debtRatios,
    debtHealth: debtHealth,
    goalAffordability: goalAffordability,
    netWorthView: netWorthView,
    metrics: metrics,
    METRICS: METRICS,
    isSafe: isSafe,
    riskStatus: riskStatus,
    reserveStatus: reserveStatus,
    searchMax: searchMax, budgetFragility: budgetFragility, MAX_BUDGET: MAX_BUDGET,
    tailOptions: tailOptions, addsBurden: addsBurden,
    earliestAffordable: earliestAffordable,
    offsetCap: offsetCap,
    essentialsAt: essentialsAt,
    maxValue: maxValue,
    sensitivity: sensitivity,
    withoutGoal: withoutGoal,
    replaceGoal: replaceGoal,
    compareVariants: compareVariants
  };
});
