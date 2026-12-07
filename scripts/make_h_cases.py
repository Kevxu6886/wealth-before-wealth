"""Adds the H category (debt module, DEBT-01 to DEBT-07) to tests/cases.json.
Expected values from tests/reference.py; H-01 also checked against the closed-form payoff formula."""
import json, copy, math, sys
sys.path.insert(0, '/home/claude/life-centered-planning/tests')
import reference as R

P = '/home/claude/life-centered-planning/tests/cases.json'
data = json.load(open(P, encoding='utf-8'))
cases = [c for c in data['cases'] if not c['id'].startswith('H-')]

CARD = {"id": "card", "balance": 3000, "annualRate": 0.24, "minPayment": 90}
LOAN = {"id": "student", "balance": 20000, "annualRate": 0.055, "minPayment": 220}
def profile(debts):
    return {"monthlyIncome": 4800, "incomeGrowth": 0, "essentialExpenses": 3000, "debtPayment": 0, "savings": 2000,
            "emergencyMonths": 3, "annualRate": 0, "commitments": [], "debts": copy.deepcopy(debts)}
def goals(payoff=None):
    gs = [{"id": "travel", "dimension": "life", "amount": 3000, "month": 12, "priority": 1},
          {"id": "house", "dimension": "wealth", "amount": 40000, "month": 60, "priority": 3}]
    if payoff: gs.insert(1, dict({"id": "payoff", "dimension": "security", "kind": "payoff", "priority": 2}, **payoff))
    return gs

def case(cid, zh, en, prof, gs, paths, derivation, rules, horizon=120, extra_profile=None):
    out = R.run(prof, gs, horizon)
    exp = {}
    for p in paths:
        o = out
        for k in p.split('.'): o = o[k]
        exp[p] = o
    return {"id": cid, "category": "H 债务管理", "title_zh": zh, "title_en": en, "method": "simulate", "args": {},
            "horizon": horizon, "profile": prof, "goals": gs, "expected": exp, "derivation": derivation,
            "rules": rules, "status": "active", "source": "参考模型复核"}

H = []
# Closed form: n = -ln(1 - rB/P) / ln(1 + r) months for B=6000, r=0.20/12, P=150
r = 0.20 / 12; n = -math.log(1 - r * 6000 / 150) / math.log(1 + r)
single = {"id": "card", "balance": 6000, "annualRate": 0.20, "minPayment": 150}
c = case("H-01", "一笔信用卡只还最低额", "One card, minimum payments only", profile([single]), goals(),
         ["debts.card.paidOffMonth", "debts.card.interestPaid", "floor"],
         f"公式 n = −ln(1 − rB/P) ÷ ln(1 + r) = {n:.2f}，即第 {math.ceil(n)} 个月还清", ["DEBT-01", "DEBT-02"])
assert c["expected"]["debts.card.paidOffMonth"] == math.ceil(n), (c["expected"], n)
H.append(c)
H.append(case("H-02", "每月多还 $200，应急金存满后开始", "Extra $200 a month once the emergency fund is full",
    profile([single]), goals({"extraMonthly": 200}),
    ["debts.card.paidOffMonth", "debts.card.interestPaid", "goals.payoff.reachedMonth", "goals.payoff.extraPaid", "goals.house.reachedMonth"],
    "额外还款在应急金达到目标（3 个月）后才开始", ["DEBT-02", "DEBT-03"]))
H.append(case("H-03", "两笔债，利率优先", "Two debts, highest rate first", profile([CARD, LOAN]),
    goals({"extraMonthly": 300, "method": "avalanche"}),
    ["debts.card.paidOffMonth", "debts.student.paidOffMonth", "debts.card.interestPaid", "debts.student.interestPaid", "goals.payoff.reachedMonth"],
    "额外还款先还 24% 的信用卡，还清后它的 $90 最低还款转给学贷", ["DEBT-02", "DEBT-04"]))
H.append(case("H-04", "两笔债，余额优先", "Two debts, smallest balance first", profile([CARD, LOAN]),
    goals({"extraMonthly": 300, "method": "snowball"}),
    ["debts.card.paidOffMonth", "debts.student.paidOffMonth", "debts.card.interestPaid", "debts.student.interestPaid", "goals.payoff.reachedMonth"],
    "本例中余额最小的也是利率最高的，两种顺序结果相同，用来核对两种排序都正确", ["DEBT-02"]))
H.append(case("H-05", "两笔债，自定顺序先还学贷", "Two debts, student loan first by choice", profile([CARD, LOAN]),
    goals({"extraMonthly": 300, "method": "custom", "debts": ["student", "card"]}),
    ["debts.card.paidOffMonth", "debts.student.paidOffMonth", "debts.card.interestPaid", "debts.student.interestPaid"],
    "与 H-03 对比：先还低利率的学贷，总利息更高", ["DEBT-02", "DEBT-07"]))
H.append(case("H-06", "还清后不转移最低还款", "Cleared minimums do not roll over", profile([CARD, LOAN]),
    goals({"extraMonthly": 300, "rollover": False}),
    ["debts.student.paidOffMonth", "debts.student.interestPaid", "goals.house.reachedMonth"],
    "关掉 DEBT-04 后，信用卡还清省下的 $90 回到每月分配", ["DEBT-04"]))
H.append(case("H-07", "应急金存 1 个月就开始多还", "Extra payments start at one month of emergency fund",
    profile([CARD, LOAN]), goals({"extraMonthly": 300, "startAfterMonths": 1}),
    ["debts.card.paidOffMonth", "debts.card.interestPaid", "emergencyFirstDrawMonth"],
    "额外还款起点调低为 1 个月（DEBT-03 的默认假设可改）", ["DEBT-03"]))
low = {"id": "card", "balance": 6000, "annualRate": 0.24, "minPayment": 100}
H.append(case("H-08", "最低还款不够付利息", "Minimum payment below the monthly interest", profile([low]), goals(),
    ["debts.card.coversInterest", "debts.card.paidOffMonth", "debts.card.balanceEnd"],
    "6000 × 2% = 120 > 100，余额只会越来越大（DEBT-05 提示）", ["DEBT-05"]))
H.append(case("H-09", "还清后应急金目标下降，多出部分转入长期储蓄", "Floor falls after payoff and the excess moves to long-term savings",
    profile([single]), goals({"extraMonthly": 200}), ["floor", "floorEnd", "longTerm"],
    "应急金目标从 3 × (3000 + 150) 降到 3 × 3000", ["动态应急金"]))
data['cases'] = cases + H
json.dump(data, open(P, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
for h in H: print(h['id'], h['expected'])
