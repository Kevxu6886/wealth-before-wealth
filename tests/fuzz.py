"""
Random cross-check (methodology § 8, item 2): builds 1,000 random plans that
combine every mechanism, runs them through the independent Python model and
writes the results to tests/fuzz-cases.json. tests/fuzz.test.js runs the same
plans through js/engine.js and compares every figure.

The seed is fixed, so the file is reproducible:  python3 tests/fuzz.py
"""
import json
import os
import random

import reference as R

N_CASES = 1000
rng = random.Random(20261206)


def money(lo, hi, step=50):
    return round(rng.uniform(lo, hi) / step) * step


def effects(horizon):
    fx = []
    if rng.random() < 0.4:
        fx.append({"type": "recurring", "amount": money(-300, 800, 10),
                   **({"durationMonths": rng.randint(1, 48)} if rng.random() < 0.4 else {})})
    if rng.random() < 0.2:
        e = {"type": "income", "amount": money(0, 9000)}
        if rng.random() < 0.6:
            e["durationMonths"] = rng.randint(1, 36)
        if rng.random() < 0.3:
            e["startOffset"] = rng.randint(0, 12)
        fx.append(e)
    if rng.random() < 0.3:
        e = {"type": "loan", "principal": money(1000, 60000, 100), "annualRate": round(rng.uniform(0, 0.25), 4),
             "termMonths": rng.choice([12, 24, 36, 48, 60, 72, 120])}
        if rng.random() < 0.3:
            e["deferMonths"] = rng.randint(1, 30)
            e["subsidized"] = rng.random() < 0.3
        fx.append(e)
    if rng.random() < 0.2:
        a = {"type": "asset", "value": money(1000, 300000, 100), "annualGrowth": round(rng.uniform(-0.2, 0.05), 3)}
        if rng.random() < 0.5:
            a["sellCostRate"] = round(rng.uniform(0, 0.1), 3)
        fx.append(a)
    return fx


def plan(i):
    horizon = rng.choice([24, 36, 60, 72, 96, 120])
    p = {
        "monthlyIncome": money(2000, 9000), "incomeGrowth": round(rng.uniform(-0.02, 0.06), 3),
        "essentialExpenses": money(1200, 5000), "debtPayment": money(0, 500, 10), "savings": money(0, 30000, 100),
        "emergencyMonths": rng.randint(0, 6), "annualRate": round(rng.choice([0, 0, rng.uniform(0, 0.04)]), 4),
        "essentialGrowth": round(rng.choice([0, 0, rng.uniform(-0.01, 0.05)]), 4),
        "commitments": [],
    }
    if rng.random() < 0.4:
        p["commitments"].append({"id": "c1", "amount": money(50, 800, 10), "startMonth": rng.randint(1, 24),
                                 **({"endMonth": rng.randint(25, max(25, horizon))} if rng.random() < 0.5 else {})})
    debts = []
    for k in range(rng.choice([0, 0, 1, 2])):
        bal = money(500, 30000, 100)
        rate = round(rng.uniform(0, 0.29), 4)
        debts.append({"id": "d%d" % k, "balance": bal, "annualRate": rate,
                      "minPayment": max(10, money(bal * rate / 12 * rng.uniform(0.8, 3), bal * 0.05, 5))})
    if debts:
        p["debts"] = debts
    goals = []
    for k in range(rng.randint(1, 6)):
        g = {"id": "g%d" % k, "dimension": rng.choice(["life", "family", "development", "wealth"]),
             "amount": money(500, 60000), "month": rng.randint(1, horizon), "priority": rng.randint(1, 6)}
        if rng.random() < 0.2:
            g["kind"] = "reserve"
            if rng.random() < 0.5:
                g["useMonth"] = rng.randint(1, horizon)
        if rng.random() < 0.15:
            g["runningCostMonthly"] = money(50, 600, 10)
        fx = effects(horizon)
        if fx:
            g["effects"] = fx
        goals.append(g)
    if debts and rng.random() < 0.7:
        po = {"id": "payoff", "kind": "payoff", "dimension": "security", "priority": rng.randint(1, 6),
              "extraMonthly": money(0, 800, 10), "method": rng.choice(["avalanche", "snowball", "custom"])}
        if po["method"] == "custom":
            ids = [d["id"] for d in debts]
            rng.shuffle(ids)
            po["debts"] = ids
        if rng.random() < 0.4:
            po["startAfterMonths"] = rng.randint(0, 6)
        if rng.random() < 0.3:
            po["rollover"] = False
        goals.append(po)
    args = {}
    if rng.random() < 0.3:
        args["stress"] = {"startMonth": rng.randint(1, horizon), "months": rng.randint(1, 6),
                          "incomeFactor": rng.choice([0, 0, 0.5])}
    if rng.random() < 0.3:
        args["shocks"] = [{"month": rng.randint(1, horizon), "amount": money(500, 20000)} for _ in range(rng.randint(1, 3))]
    if rng.random() < 0.3:
        ids = [g["id"] for g in goals]
        rng.shuffle(ids)
        args["order"] = ids
    # Added 2026-12-06 (audit P0-02, P1-04): drawn last so the plans above
    # keep their earlier random values.
    if rng.random() < 0.5:
        p["shortfallRate"] = round(rng.uniform(0, 0.3), 4)
    for key in ("rent", "transport"):
        if rng.random() < 0.4:
            p[key + "InEssentials"] = money(0, p["essentialExpenses"] * 1.2, 10)
    for g in goals:
        for f in g.get("effects", []):
            if f["type"] == "recurring" and f["amount"] < 0 and rng.random() < 0.6:
                f["offsets"] = rng.choice(["rent", "transport"])
                f["amount"] = -money(50, 3000, 10)
    return {"id": "Z-%04d" % i, "horizon": horizon, "profile": p, "goals": goals, "args": args}


if __name__ == "__main__":
    out = []
    for i in range(N_CASES):
        c = plan(i)
        res = R.run(c["profile"], c["goals"], c["horizon"], c["args"].get("order"), c["args"].get("stress"), c["args"].get("shocks"))
        res.pop("order", None)
        c["expected"] = res
        out.append(c)
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "fuzz-cases.json"), "w", encoding="utf-8") as f:
        json.dump({"seed": 20261206, "cases": out}, f, ensure_ascii=False, separators=(",", ":"))
    print(len(out), "cases written")
