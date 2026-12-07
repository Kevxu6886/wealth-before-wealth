"""
Independent reference model for the test case library (task 05).

Written in Python from the written method in docs/methodology.md, not by
translating js/engine.js, so that the two implementations can check each
other. It also computes a "pooled capacity" figure: the most a goal could
receive if every spare dollar before its deadline went to it, which is what
the pacing rule M-01 falls short of.

Usage:  python3 tests/reference.py  > tests/reference-output.json
"""
import json
import math
import os
import sys

EPS = 0.005


def income(p, m):
    return p["monthlyIncome"] * (1 + p.get("incomeGrowth", 0)) ** ((m - 1) // 12)


def commitments(p, m):
    total = 0.0
    for c in p.get("commitments", []):
        if c.get("startMonth", 1) <= m <= c.get("endMonth", 10 ** 9):
            total += c["amount"]
    return total


def essentials(p, m):
    """Essential expenses, stepped yearly by an optional change above inflation."""
    return p["essentialExpenses"] * (1 + p.get("essentialGrowth", 0)) ** ((m - 1) // 12)


def offset_cap(p, key, m):
    """Rule C-17: a saving that replaces part of essentials (rent, transport)
    removes at most that part; with no part stated, at most all essentials."""
    base = p["essentialExpenses"]
    part = p.get(key + "InEssentials")
    cap = base if part is None else min(part, base)
    return essentials(p, m) * cap / base if base > 0 else 0.0


def surplus(p, m):
    return income(p, m) - essentials(p, m) - p["debtPayment"] - commitments(p, m)


def floor_amount(p):
    mins = sum(d.get("minPayment", 0) for d in p.get("debts", []))
    return round(p["emergencyMonths"] * (p["essentialExpenses"] + p["debtPayment"] + mins), 2)


def level_payment(principal, annual, n):
    """Standard amortizing payment (methodology § 4, loan formula)."""
    if principal <= 0 or n <= 0:
        return 0.0
    i = annual / 12
    if i == 0:
        return round(principal / n, 2)
    return round(principal * i / (1 - (1 + i) ** -n), 2)


def ordered(goals, order=None):
    if order:
        rank = {gid: i for i, gid in enumerate(order)}
        return sorted(goals, key=lambda g: (rank.get(g["id"], len(order)), g.get("month") or 0))
    return sorted(goals, key=lambda g: (99 if g.get("priority") is None else g["priority"], g.get("month") or 0))


def run(p, goals, horizon=72, order=None, stress=None, shocks=None):
    """Monthly ledger, written from docs: methodology § 7 (order of a month)
    and the seven mechanisms of § 3. Effects start the month after a goal
    completes unless startOffset says otherwise (rule T-01)."""
    rate = p.get("annualRate", 0) / 12
    fl = floor_amount(p)
    goals = ordered(goals, order)
    bal = {g["id"]: 0.0 for g in goals}
    reached = {g["id"]: None for g in goals}
    done_at = {g["id"]: None for g in goals}
    topups = {g["id"]: 0.0 for g in goals}
    reserve = lambda g: g.get("kind") == "reserve"
    payoff = lambda g: g.get("kind") == "payoff"
    n_months = p.get("emergencyMonths", 0)
    fl_start = fl
    extra_paid = {g["id"]: 0.0 for g in goals}

    debts = [dict(id=d["id"], source="profile", bal=float(d["balance"]), i=d.get("annualRate", 0) / 12,
                  pay=d.get("minPayment", 0), start=1, n=None, interest=0.0, off=None,
                  covers=d.get("minPayment", 0) > d["balance"] * d.get("annualRate", 0) / 12 + EPS)
             for d in p.get("debts", [])]
    monthly_changes, income_changes, assets = [], [], []

    def targets(g):
        """Debts a payoff goal works on, in the order extra payments go (DEBT-02)."""
        ids = g.get("debts") or [d["id"] for d in debts if d["source"] == "profile"]
        lst = [d for i in ids for d in debts if d["id"] == i]
        start_bal = {d["id"]: d["bal"] for d in lst}
        method = g.get("method", "avalanche")
        if method == "snowball":
            lst.sort(key=lambda d: start_bal[d["id"]])
        elif method != "custom":
            lst.sort(key=lambda d: -d["i"])
        return lst
    plans = {}
    early_month = {}
    used_at = {}

    def pay_extra(g, available, m):
        """Extra payment plus rolled-over minimums, applied in target order (DEBT-02, DEBT-04)."""
        plan = plans.setdefault(g["id"], targets(g))
        rolled = sum(d["pay"] for d in plan if d["off"] is not None) if g.get("rollover", True) else 0.0
        budget = min(available, g.get("extraMonthly", 0) + rolled)
        used = 0.0
        for d in plan:
            if budget <= EPS:
                break
            if d["bal"] <= EPS:
                continue
            x = min(budget, d["bal"])
            d["bal"] -= x
            budget -= x
            used += x
            if d["bal"] <= EPS:
                d["bal"], d["off"] = 0.0, m
        extra_paid[g["id"]] += used
        return used

    cash = p.get("savings", 0.0)
    emergency = min(cash, fl)
    cash -= emergency
    for g in goals:
        if payoff(g):
            continue
        put = min(cash, g["amount"])
        bal[g["id"]] += put
        cash -= put
    long_term = cash
    floor_month = 0 if emergency >= fl - EPS else None
    short_month = None
    deficit = 0.0
    # Rule C-18: an unpaid shortfall becomes a card balance at the user's
    # rate, repaid first from later surplus, and counted as a liability.
    card_rate = p.get("shortfallRate", 0) / 12
    card = 0.0
    card_interest = 0.0
    first_draw = None
    deficit_first = None

    def complete(g, m):
        if g.get("runningCostMonthly"):
            monthly_changes.append((m + 1, 10 ** 9, g["runningCostMonthly"], None))
        for f in g.get("effects", []):
            start = m + f.get("startOffset", 1)
            end = start + f["durationMonths"] - 1 if f.get("durationMonths") else 10 ** 9
            if f["type"] == "recurring":
                monthly_changes.append((start, end, f["amount"], f.get("offsets")))
            elif f["type"] == "income":
                income_changes.append((start, end, f["amount"]))
            elif f["type"] == "loan" and f["principal"] > 0:
                defer = f.get("deferMonths", 0)
                debts.append(dict(id=g["id"] + ":" + f.get("id", "loan"), source=g["id"], bal=float(f["principal"]),
                                  i=f.get("annualRate", 0) / 12, apr=f.get("annualRate", 0), term=f["termMonths"],
                                  pay=None if defer else level_payment(f["principal"], f.get("annualRate", 0), f["termMonths"]),
                                  accrue_from=start, accrue=not f.get("subsidized", False),
                                  start=start + defer, n=f["termMonths"], interest=0.0, off=None, covers=True))
            elif f["type"] == "asset":
                assets.append((g["id"], f["value"], f.get("annualGrowth", 0), m, f.get("sellCostRate", 0)))

    # BUG-21: a goal due by month 0 and already funded completes before month 1
    for g in goals:
        if payoff(g) or g.get("month") is None or g["month"] > 0:
            continue
        if bal[g["id"]] >= g["amount"] - EPS:
            reached[g["id"]] = 0
            done_at[g["id"]] = 0
            bal[g["id"]] = g["amount"] if reserve(g) else 0.0
            complete(g, 0)

    for m in range(1, horizon + 1):
        inc = income(p, m)
        active = [c for c in income_changes if c[0] <= m <= c[1]]
        if active:
            inc = max(active, key=lambda c: c[0])[2]
        if stress and stress["startMonth"] <= m < stress["startMonth"] + stress["months"]:
            inc *= stress.get("incomeFactor", 0)
        if card > EPS:
            ci = card * card_rate
            card += ci
            card_interest += ci
        changes = 0.0
        used_off, used_all = {}, 0.0
        for (a0, a1, amt, key) in monthly_changes:
            if not (a0 <= m <= a1):
                continue
            if key and amt < 0:
                room = min(offset_cap(p, key, m) - used_off.get(key, 0.0), essentials(p, m) - used_all)
                cut = min(-amt, max(0.0, room))
                used_off[key] = used_off.get(key, 0.0) + cut
                used_all += cut
                changes -= cut
            elif amt < 0:
                # BUG-19: a cut never takes essentials below zero
                cut = min(-amt, max(0.0, essentials(p, m) - used_all))
                used_all += cut
                changes -= cut
            else:
                changes += amt
        paid_debt = 0.0
        for d in debts:
            if d["bal"] <= EPS:
                continue
            if m < d["start"]:
                # deferral: interest builds up on the balance, no payment yet
                if d.get("accrue_from") is not None and m >= d["accrue_from"] and d.get("accrue"):
                    a = d["bal"] * d["i"]
                    d["bal"] += a
                    d["interest"] += a
                continue
            if d["pay"] is None:
                d["pay"] = level_payment(d["bal"], d["apr"], d["term"])
            it = d["bal"] * d["i"]
            # final scheduled payment absorbs the rounding remainder
            due = d["bal"] + it if d["n"] == 1 else min(d["pay"], d["bal"] + it)
            if d["n"] is not None:
                d["n"] -= 1
            d["bal"] += it - due
            d["interest"] += it
            paid_debt += due
            if d["bal"] <= EPS:
                d["bal"], d["off"] = 0.0, m
        ess = essentials(p, m)
        bill = sum(x["amount"] for x in (shocks or []) if x["month"] == m)   # expense shock
        s = inc - ess - p["debtPayment"] - commitments(p, m) - changes - paid_debt - bill
        # dynamic floor: N months of this month's essential outflow
        prev = fl
        fl = round(n_months * max(0.0, ess + p["debtPayment"] + changes + paid_debt), 2)
        if fl < prev - EPS and emergency > fl:
            give = min(emergency - fl, prev - fl)
            emergency -= give
            long_term += give
        if s < 0:
            take = min(emergency, -s)
            if take > EPS and first_draw is None:
                first_draw = m
            emergency -= take
            s += take
            # C-30: long-term savings before borrowing; goal funds untouched.
            if s < 0 and long_term > EPS:
                lt = min(long_term, -s)
                long_term -= lt
                s += lt
            if s < -EPS and deficit_first is None:
                deficit_first = m
            if s < 0:
                deficit += -s
                card += -s
                s = 0.0
        if card > EPS and s > 0:
            back = min(s, card)
            card -= back
            s -= back
            if card <= EPS:
                card = 0.0
        # DEBT-03 lowered below the full floor: pay those debts once the floor
        # reaches the start point, then finish the floor, then the other goals.
        early = [g for g in goals if payoff(g) and reached[g["id"]] is None and n_months > 0
                 and g.get("startAfterMonths") is not None and g["startAfterMonths"] < n_months]
        part = min([fl] + [fl * max(0, g["startAfterMonths"]) / n_months for g in early])
        top_up = min(s, max(0.0, part - emergency))
        emergency += top_up
        s -= top_up
        if early and emergency >= part - EPS:
            for g in early:
                s -= pay_extra(g, s, m)
                early_month[g["id"]] = m
        top_up = min(s, max(0.0, fl - emergency))
        emergency += top_up
        s -= top_up
        if floor_month is None and emergency >= fl - EPS:
            floor_month = m
        for g in goals:
            gid = g["id"]
            if reached[gid] is not None or s <= 0:
                continue
            if payoff(g):
                if early_month.get(gid) == m:
                    continue
                start_at = n_months if g.get("startAfterMonths") is None else g["startAfterMonths"]
                if n_months > 0 and emergency < fl * min(1, start_at / n_months) - EPS:
                    continue
                s -= pay_extra(g, s, m)
                continue
            months_left = max(1, g["month"] - m + 1)
            need = g["amount"] - bal[gid]
            # C-30: whole dollars, rounded up; the last month takes the rest.
            pay = max(0.0, min(math.floor(s + 1e-9), math.ceil(need / months_left - 1e-9), need))
            bal[gid] += pay
            s -= pay
        long_term += s
        # Rule M-01: due and still short -> fill the gap from long-term savings,
        # highest priority first. The emergency fund is never touched.
        for g in goals:
            gid = g["id"]
            if payoff(g) or reached[gid] is not None or m < g["month"]:
                continue
            draw = max(0.0, min(g["amount"] - bal[gid], long_term))
            bal[gid] += draw
            topups[gid] += draw
            long_term -= draw
        emergency *= 1 + rate
        long_term *= 1 + rate
        if floor_month is None and emergency >= fl - EPS:
            floor_month = m   # BUG-36: interest can fill the fund
        if floor_month is not None and short_month is None and emergency < fl - 0.5:
            short_month = m   # BUG-35: the fund fell behind a rising target
        for g in goals:
            gid = g["id"]
            if payoff(g):
                plan = plans.setdefault(gid, targets(g))
                if reached[gid] is None and all(d["bal"] <= EPS for d in plan):
                    reached[gid] = m
                    done_at[gid] = m
                continue
            held = reserve(g) and done_at[gid] is not None and gid not in used_at
            spent = done_at[gid] is not None and (not reserve(g) or gid in used_at)
            if not spent:
                bal[gid] *= 1 + rate
            if held and g.get("useMonth") is not None and m >= g["useMonth"]:
                long_term += max(0.0, bal[gid] - g["amount"])
                bal[gid] = 0.0
                used_at[gid] = m
                continue
            if held:
                long_term += max(0.0, bal[gid] - g["amount"])
                bal[gid] = min(bal[gid], g["amount"])
            if reached[gid] is None and bal[gid] >= g["amount"] - EPS:
                reached[gid] = m
            if reached[gid] is not None and done_at[gid] is None and m >= g["month"]:
                long_term += max(0.0, bal[gid] - g["amount"])
                bal[gid] = g["amount"] if reserve(g) else 0.0
                done_at[gid] = m
                complete(g, m)

    out = {}
    for g in goals:
        r = reached[g["id"]]
        tgt = g.get("month") if g.get("month") is not None else 10 ** 9
        status = "notReached" if r is None else ("onTime" if r <= tgt else "late")
        out[g["id"]] = {"reachedMonth": r, "status": status, "topUp": round(topups[g["id"]], 2)}
        if payoff(g):
            out[g["id"]]["extraPaid"] = round(extra_paid[g["id"]], 2)
        if g["id"] in used_at:
            out[g["id"]]["usedMonth"] = used_at[g["id"]]
    asset_vals = [v * (1 + gr) ** ((horizon - start) / 12) * (1 - sc) for (_, v, gr, start, sc) in assets]
    held_total = sum(bal[g["id"]] for g in goals if not payoff(g) and g["id"] not in used_at
                     and (reserve(g) or done_at[g["id"]] is None))
    net = emergency + long_term + held_total + sum(asset_vals) - sum(d["bal"] for d in debts) - card
    return {
        "order": [g["id"] for g in goals],
        "floor": fl_start,
        "floorEnd": fl,
        "floorMonth": floor_month,
        "shortMonth": short_month,
        "deficit": round(deficit, 2),
        "longTerm": round(long_term, 2),
        "emergencyEnd": round(emergency, 2),
        "emergencyFirstDrawMonth": first_draw,
        "deficitFirstMonth": deficit_first,
        "shortfallDebt": round(card, 2),
        "shortfallInterest": round(card_interest, 2),
        "netWorth": round(net, 2),
        "debts": {d["id"]: {"payment": None if d["pay"] is None else round(d["pay"], 2), "interestPaid": round(d["interest"], 2),
                            "coversInterest": d["covers"],
                            "paidOffMonth": d["off"], "balanceEnd": round(d["bal"], 2)} for d in debts},
        "goals": out,
    }


def with_change(goals, gid, **changes):
    return [dict(g, **changes) if g["id"] == gid else g for g in goals]


def safe(r):
    """Rule C-04 (audit 2026-12-06): no unpaid bill and no emergency draw."""
    return r["deficit"] <= EPS and r["emergencyFirstDrawMonth"] is None


AFFORD_TAIL = 24


def reserve_ok(r):
    """The plan fills its reserve and keeps up with it (BUG-18, BUG-35)."""
    return not ((r["floor"] > EPS and r["floorMonth"] is None) or r["shortMonth"] is not None)


def adds_burden(with_r, without_r):
    """C-28: more unpaid, or the emergency fund drawn earlier, than without the goal."""
    fd, wd = with_r["emergencyFirstDrawMonth"], without_r["emergencyFirstDrawMonth"]
    earlier = fd is not None and (wd is None or fd < wd)
    return with_r["deficit"] > without_r["deficit"] + 0.5 or earlier


def max_value(p, build, gid, horizon=120, criterion="onTime", base_goals=None, order=None, min_reserve=0, hint=None,
              bounds=None):
    """Largest x for which build(x) keeps the goal on time.
    onTime: and the whole plan is safe.  noHarm: and no other goal later than
    in base_goals.  theory: no more shortfall and no earlier emergency draw
    than with the goal at zero (no safety claim).  None when nothing passes."""
    if criterion != "theory" and min_reserve and p.get("emergencyMonths", 0) < min_reserve:
        return None   # C-23: no budget is safe without the minimum reserve
    # BUG-18, BUG-35, BUG-46: the reserve is checked for every candidate in ok()
    zero = run(p, build(0), horizon, order) if criterion == "theory" else None
    without_t = None if criterion == "theory" else run(p, [g for g in build(0) if g["id"] != gid], horizon + AFFORD_TAIL, order)
    base = run(p, base_goals, horizon, order) if criterion == "noHarm" else None
    wish = {g["id"] for g in (base_goals or []) if g.get("importance") == "wish"}   # C-21

    def reached(r):
        return ",".join(sorted(k for k, g in r["goals"].items() if g["reachedMonth"] is not None))

    def check(x):
        """BUG-46 (round 2): every test is run and the result records why."""
        r = run(p, build(x), horizon, order)
        rt = None
        on_time = r["goals"][gid]["status"] == "onTime"
        if criterion == "theory":
            fd, zd = r["emergencyFirstDrawMonth"], zero["emergencyFirstDrawMonth"]
            flags = [on_time, not (r["deficit"] > zero["deficit"] + EPS),
                     not (fd is not None and (zd is None or fd < zd))]
        else:
            is_safe = safe(r)
            flags = [on_time, is_safe]
            # the months after the horizon only when the horizon passes
            if on_time and is_safe:
                # C-31: also affordable after purchase, over the horizon plus 24 months
                rt = run(p, build(x), horizon + AFFORD_TAIL, order)
                flags.append(not adds_burden(rt, without_t))
                # BUG-34: every candidate keeps an adequate reserve, after the horizon too
                flags.append(not min_reserve or (reserve_ok(r) and reserve_ok(rt)))
                harm_ok = True
                if criterion == "noHarm":
                    for other, b in base["goals"].items():
                        if other == gid or b["reachedMonth"] is None or other in wish:
                            continue
                        a2 = r["goals"].get(other, {}).get("reachedMonth")
                        if a2 is None or a2 > b["reachedMonth"]:
                            harm_ok = False
                            break
                flags.append(harm_ok)
        sig = "".join("1" if f else "0" for f in flags) + "|" + reached(r) + "|" + (reached(rt) if rt else "")
        return len(flags) >= 3 and all(flags), sig

    # BUG-58, BUG-59: only amounts the goal's own input accepts
    b = bounds or {}
    start = max(1 if criterion == "noHarm" else 0, math.ceil(b.get("min") or 0))
    cap = MAX_BUDGET if b.get("max") is None else min(MAX_BUDGET, math.floor(b["max"]))
    if start > cap:
        return None
    return search_max(check, start, hint, cap)


MAX_BUDGET = 100_000_000   # BUG-57: the largest goal amount the page accepts


def search_grid(start, hint=None, cap=None):
    """The engine's searchGrid: a 1/16-step ladder from 1 to MAX_BUDGET, 256 even
    steps to 2**20 and MAX_BUDGET itself, whole dollars from the start,
    integer arithmetic only."""
    top = MAX_BUDGET if cap is None else cap
    pts = {start, top}
    if hint is not None:
        pts.add(math.floor(hint))   # the plan's own amount (BUG-46, round 4)
    x = 1
    while x <= top:
        pts.add(x)
        x += max(1, x // 16)
    step = (2 ** 20 - start) / 256
    pts |= {math.floor(start + j * step) for j in range(1, 257)}
    return sorted(y for y in pts if start <= y <= top)


def search_max(check, start, hint=None, cap=None):
    """BUG-46: largest whole-dollar x for which check(x) passes, without
    assuming a single block of passing amounts. check returns (pass, sig) or a
    bool. From the top of the grid down, halve every gap whose ends differ in
    sig until it is $1 wide; amounts below the best found are not tried."""
    seen = {}
    best = [None]

    def at(x):
        if x not in seen:
            c = check(x)
            seen[x] = c if isinstance(c, tuple) else (bool(c), "1" if c else "0")
            if seen[x][0] and (best[0] is None or x > best[0]):
                best[0] = x
        return seen[x]

    pts = search_grid(start, hint, cap)
    gaps = [(pts[k], pts[k + 1]) for k in range(len(pts) - 1)]
    while gaps:
        lo, hi = gaps.pop()
        if best[0] is not None and hi <= best[0]:
            continue
        top = at(hi)
        if top[0] or hi - lo <= 1:
            continue
        if at(lo)[1] == top[1]:
            continue
        mid = (lo + hi) // 2
        gaps.append((lo, mid))
        gaps.append((mid, hi))
    if best[0] is None:
        at(start)
    return best[0]


def car_goal(c):
    """Car template, from methodology § 4: one-off payment (price × (down + fees)),
    optional loan, monthly ownership cost minus transit, optional asset."""
    loan = c.get("financing") == "loan"
    down = c.get("downShare", 0.2) if loan else 1.0
    fx = []
    if c.get("ownershipMonthly"):
        fx.append({"type": "recurring", "amount": c["ownershipMonthly"]})
    if c.get("transitMonthly"):
        fx.append({"type": "recurring", "amount": -c["transitMonthly"], "offsets": "transport"})
    if loan:
        fx.append({"type": "loan", "principal": round(c["price"] * (1 - down), 2),
                   "annualRate": c.get("annualRate", 0), "termMonths": c.get("termMonths", 60)})
    if c.get("depreciation") is not None:
        fx.append({"type": "asset", "value": c["price"], "annualGrowth": -c["depreciation"]})
    return {"id": c.get("id", "car"), "dimension": "life", "amount": round(c["price"] * (down + c.get("feeRate", 0)), 2),
            "month": c["month"], "priority": c.get("priority"), "effects": fx}


def grad_goal(t):
    """Graduate school template (methodology § 4): tuition less loan saved up;
    income while studying and after; loan deferred for study plus grace."""
    loan = min(t.get("loanAmount", 0), max(0, t["tuition"]))   # BUG-24: loan pays tuition only
    fx = [{"type": "income", "amount": t.get("studyIncome", 0), "durationMonths": t["months"]}]
    if t.get("postIncome") is not None:
        fx.append({"type": "income", "amount": t["postIncome"], "startOffset": t["months"] + 1})
    if loan > 0:
        fx.append({"type": "loan", "principal": loan, "annualRate": t.get("loanRate", 0), "termMonths": t.get("loanTerm", 120),
                   "deferMonths": t["months"] + t.get("graceMonths", 6), "subsidized": t.get("subsidized", False)})
    return {"id": t.get("id", "grad"), "dimension": "development", "amount": max(0, round(t["tuition"] - loan, 2)),
            "month": t["month"], "priority": t.get("priority"), "effects": fx}


def house_goal(t):
    """Home template: down payment and closing costs saved up; mortgage;
    rent stops and ownership costs start; the home as an asset."""
    down = t.get("downShare", 0.2)
    fx = []
    if t.get("ownershipMonthly"):
        fx.append({"type": "recurring", "amount": t["ownershipMonthly"]})
    if t.get("rentMonthly"):
        fx.append({"type": "recurring", "amount": -t["rentMonthly"], "offsets": "rent"})
    if down < 1:
        fx.append({"type": "loan", "id": "mortgage", "principal": round(t["price"] * (1 - down), 2),
                   "annualRate": t.get("mortgageRate", 0), "termMonths": t.get("termMonths", 360)})
    a = {"type": "asset", "value": t["price"], "annualGrowth": t.get("appreciation", 0)}
    if t.get("sellingCostRate"):
        a["sellCostRate"] = t["sellingCostRate"]
    fx.append(a)
    return {"id": t.get("id", "house"), "dimension": "wealth", "amount": round(t["price"] * (down + t.get("closingRate", 0)), 2),
            "month": t["month"], "priority": t.get("priority"), "effects": fx}


def earliest(p, goals, gid, horizon=72, order=None):
    for m in range(1, horizon + 1):
        if run(p, with_change(goals, gid, month=m), horizon, order)["goals"][gid]["status"] == "onTime":
            return m
    return None


def max_on_time(p, goals, gid, horizon=72, order=None, min_reserve=0):
    """The engine's maxAmountOnTime: max_value with the onTime criterion."""
    return max_value(p, lambda a: with_change(goals, gid, amount=a), gid, horizon, "onTime", order=order,
                     min_reserve=min_reserve, hint=next((g["amount"] for g in goals if g["id"] == gid), None))


def max_no_harm(p, goals, gid, horizon=72, order=None, min_reserve=0):
    """The engine's maxAmountNoHarm: on time, safe, and no other goal later
    than in the plan as given."""
    return max_value(p, lambda a: with_change(goals, gid, amount=a), gid, horizon, "noHarm", goals, order=order,
                     min_reserve=min_reserve, hint=next((g["amount"] for g in goals if g["id"] == gid), None))


def pooled_capacity_alone(p, goal):
    """Every spare dollar until the deadline, after the floor, zero interest."""
    fl = floor_amount(p)
    cash = p.get("savings", 0.0)
    need_floor = fl
    total = 0.0
    take = min(cash, need_floor)
    need_floor -= take
    total += cash - take
    for m in range(1, goal["month"] + 1):
        s = max(0.0, surplus(p, m))
        take = min(s, need_floor)
        need_floor -= take
        total += s - take
    return round(total, 2)


SCENARIOS = {"balanced": [], "life": ["life"], "family": ["family"],
             "development": ["development"], "wealth": ["wealth"]}


IMPORTANCE = {"must": 0, "important": 1, "wish": 2}


def scenario_order(goals, sid):
    """Rule C-21: importance first (must, important by default, wish), then
    the preset's dimension, then the earlier month."""
    first = SCENARIOS[sid]
    return [g["id"] for g in sorted(goals, key=lambda g: (IMPORTANCE.get(g.get("importance"), 1),
                                                          0 if g.get("dimension") in first else 1, g["month"]))]


def evaluate(case):
    p, goals = case["profile"], case["goals"]
    h = case.get("horizon", 72)
    kind = case["method"]
    args = case.get("args", {})
    # The same options the engine test passes to every method: order (or a
    # scenario's order) and the minimum reserve (QA-02, QA-03).
    order = args.get("order")
    if args.get("scenario"):
        order = scenario_order(goals, args["scenario"])
    mr = args.get("minReserveMonths", 0)
    if kind == "carPriceBudgets":
        c = args["car"]
        cid = c.get("id", "car")
        def build(price):
            g = car_goal(dict(c, price=price))
            return [g if x["id"] == cid else x for x in goals]
        hp = c["price"]
        return {"noHarm": max_value(p, build, cid, h, "noHarm", build(hp), order=order, min_reserve=mr, hint=hp),
                "onTime": max_value(p, build, cid, h, "onTime", order=order, min_reserve=mr, hint=hp),
                "alone": max_value(p, lambda x: [g for g in build(x) if g["id"] == cid], cid, h, "theory", order=order, hint=hp)}
    if kind == "loanPayment":
        return {"payment": level_payment(args["principal"], args["annualRate"], args["termMonths"])}
    if kind == "surplus":
        return {"surplus": {str(m): round(surplus(p, m), 2) for m in args["months"]}}
    if kind == "simulate":
        return run(p, goals, h, order, args.get("stress"), args.get("shocks"))
    if kind == "templateBudgets":
        build_goal = {"car": car_goal, "grad": grad_goal, "house": house_goal}[args["template"]]
        t = args["params"]
        tid = build_goal(t)["id"]
        def build(x):
            g = build_goal(dict(t, **{args["key"]: x}))
            return [g if y["id"] == tid else y for y in goals]
        hk, bd = t[args["key"]], args.get("bounds")
        return {"noHarm": max_value(p, build, tid, h, "noHarm", build(hk), order=order, min_reserve=mr, hint=hk, bounds=bd),
                "onTime": max_value(p, build, tid, h, "onTime", order=order, min_reserve=mr, hint=hk, bounds=bd),
                "alone": max_value(p, lambda x: [g for g in build(x) if g["id"] == tid], tid, h, "theory", order=order,
                                   hint=hk, bounds=bd)}
    if kind == "earliestMonth":
        return {"earliestMonth": earliest(p, goals, args["goal"], h, order)}
    if kind == "maxAmountOnTime":
        alone = args.get("alone")
        gs = [g for g in goals if g["id"] == args["goal"]] if alone else goals
        res = {"maxAmountOnTime": max_on_time(p, gs, args["goal"], h, order, mr)}
        if alone:
            res["pooledCapacity"] = pooled_capacity_alone(p, gs[0])
        return res
    if kind == "maxAmountNoHarm":
        return {"maxAmountNoHarm": max_no_harm(p, goals, args["goal"], h, order, mr)}
    if kind == "decisionImpact":
        before = run(p, goals, h, args.get("orderBefore"))
        after_goals = goals
        for gid, ch in args["changes"].items():
            after_goals = with_change(after_goals, gid, **ch)
        after = run(p, after_goals, h, args.get("orderAfter"))
        shifts = {}
        for gid in before["goals"]:
            b, a = before["goals"][gid]["reachedMonth"], after["goals"][gid]["reachedMonth"]
            shifts[gid] = None if a is None or b is None else a - b
        return {"before": before, "after": after, "shift": shifts,
                "longTermChange": round(after["longTerm"] - before["longTerm"], 2)}
    raise ValueError(kind)


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "cases.json"), encoding="utf-8") as f:
        cases = json.load(f)["cases"]
    json.dump({c["id"]: evaluate(c) for c in cases}, sys.stdout, ensure_ascii=False, indent=1)
