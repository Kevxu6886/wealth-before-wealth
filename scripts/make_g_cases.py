"""Adds the G category (car module and the new mechanisms) to tests/cases.json.
Expected values come from tests/reference.py (the independent Python model);
G-01 and G-04 are also checked by hand in their derivation."""
import json, copy, sys
sys.path.insert(0, '/home/claude/life-centered-planning/tests')
import reference as R

P = '/home/claude/life-centered-planning/tests/cases.json'
data = json.load(open(P, encoding='utf-8'))
cases = [c for c in data['cases'] if not c['id'].startswith('G-')]
base = next(c for c in cases if c['id'] == 'R-08')
PROFILE = copy.deepcopy(base['profile']); PROFILE['monthlyIncome'] = 4800
GOALS = copy.deepcopy(base['goals'])

def goals_with(car=None, extra=None):
    gs = copy.deepcopy(GOALS)
    if car is not None:
        gs = [car if g['id'] == 'car' else g for g in gs]
    for g in gs:
        if extra and g['id'] in extra: g.update(extra[g['id']])
    return gs

def car_goal(amount, effects):
    return {"id": "car", "dimension": "life", "amount": amount, "month": 30, "priority": 3, "effects": effects}

def sim_case(cid, zh, en, goals, horizon, paths, derivation, rules, args=None, profile=None):
    prof = profile or PROFILE
    out = R.run(prof, goals, horizon, None, (args or {}).get('stress'))
    exp = {}
    for p in paths:
        o = out
        for k in p.split('.'): o = o[k]
        exp[p] = o
    return {"id": cid, "category": "G 计算机制与买车", "title_zh": zh, "title_en": en, "method": "simulate",
            "args": args or {}, "horizon": horizon, "profile": prof, "goals": goals, "expected": exp,
            "derivation": derivation, "rules": rules, "status": "active", "source": "参考模型复核"}

G = []
G.append({"id": "G-01", "category": "G 计算机制与买车", "title_zh": "等额本息月供", "title_en": "Level loan payment",
          "method": "loanPayment", "args": {"principal": 12000, "annualRate": 0.06, "termMonths": 60}, "horizon": 0,
          "profile": PROFILE, "goals": [], "expected": {"payment": R.level_payment(12000, 0.06, 60)},
          "derivation": "r = 0.005，12000 × 0.005 ÷ (1 − 1.005^−60) = 231.99（手算与公式一致）",
          "rules": ["CAR-01"], "status": "active", "source": "手算"})
assert G[0]["expected"]["payment"] == 231.99

loan = car_goal(4200, [{"type": "recurring", "amount": 300},
                       {"type": "loan", "principal": 12000, "annualRate": 0.07, "termMonths": 60}])
cash = car_goal(16200, [{"type": "recurring", "amount": 300}])
G.append(sim_case("G-02", "全款买车，持有成本每月 $300", "Car paid in cash with $300 monthly ownership cost",
    goals_with(cash), 120, ["goals.car.reachedMonth", "goals.grad.reachedMonth", "goals.house.reachedMonth", "longTerm", "netWorth"],
    "车价 15000 含 8% 税费共 16200；第 31 个月起每月固定支出加 300", ["T-01", "CAR-02"]))
G.append(sim_case("G-03", "贷款买车：首付 20% 加税费，年利率 7%，60 期", "Car loan: 20% down plus fees, 7% APR, 60 months",
    goals_with(loan), 120, ["goals.car.reachedMonth", "goals.house.reachedMonth", "debts.car:loan.payment",
                            "debts.car:loan.interestPaid", "debts.car:loan.paidOffMonth", "longTerm", "netWorth"],
    "存钱目标 15000 × (0.2 + 0.08) = 4200；贷款 12000，第 31 个月起还款", ["CAR-01", "CAR-03"]))
G.append(sim_case("G-04", "零利率车贷", "Zero-rate car loan",
    goals_with(car_goal(4200, [{"type": "loan", "principal": 12000, "annualRate": 0, "termMonths": 60}])), 120,
    ["debts.car:loan.payment", "debts.car:loan.interestPaid", "debts.car:loan.paidOffMonth"],
    "12000 ÷ 60 = 200，利息 0，第 31 至 90 个月还清（手算）", ["CAR-01"]))
G.append(sim_case("G-05", "贷款买车后断薪 3 个月", "Income stops for 3 months after a car loan",
    goals_with(loan), 120, ["emergencyFirstDrawMonth", "deficit", "deficitFirstMonth", "goals.grad.reachedMonth", "goals.house.reachedMonth"],
    "压力测试：第 31 至 33 个月收入为 0；底线层仍先拿，不足先动用应急金再记赤字", ["CAR-05"],
    args={"stress": {"startMonth": 31, "months": 3, "incomeFactor": 0}}))
G.append(sim_case("G-06", "买车后停掉每月 $120 交通费", "Car replaces $120 monthly transit",
    goals_with(car_goal(16200, [{"type": "recurring", "amount": 300}, {"type": "recurring", "amount": -120}])), 120,
    ["goals.house.reachedMonth", "longTerm"], "每月净增支出 300 − 120 = 180", ["CAR-02"]))
G.append(sim_case("G-07", "父母医疗储备作为储备金，不花掉", "Parents' medical fund held as a reserve",
    goals_with(None, {"parentsFund": {"kind": "reserve"}}), 120,
    ["goals.parentsFund.reachedMonth", "goals.house.reachedMonth", "longTerm", "netWorth"],
    "第 24 个月存满 5000 后留在账户，不再参与分配；净值包含这 5000", ["储备金机制"]))
G.append(sim_case("G-08", "车作为资产，每年折旧 15%", "Car recorded as an asset, 15% yearly depreciation",
    goals_with(car_goal(16200, [{"type": "recurring", "amount": 300}, {"type": "asset", "value": 15000, "annualGrowth": -0.15}])), 120,
    ["netWorth", "longTerm"], "资产只影响净值，不影响现金；现金结果应与 G-02 相同", ["新增资产机制"]))
G.append(sim_case("G-09", "读研两年无收入，毕业后到手 $6,000", "Two years of school without pay, then $6,000 take-home",
    goals_with(None, {"grad": {"effects": [{"type": "income", "amount": 0, "durationMonths": 24},
                                          {"type": "income", "amount": 6000, "startOffset": 25}]}}), 120,
    ["emergencyFirstDrawMonth", "deficit", "deficitFirstMonth", "goals.house.reachedMonth", "longTerm"],
    "第 37 至 60 个月收入为 0，第 61 个月起 6000；最新开始的收入变化生效", ["收入变化机制", "T-01"]))
G.append(sim_case("G-10", "不买车基准线", "Baseline without the car",
    [g for g in goals_with() if g['id'] != 'car'], 120, ["goals.grad.reachedMonth", "goals.house.reachedMonth", "longTerm"],
    "去掉买车目标，用于和 G-02、G-03 比较机会成本", ["CAR-04"]))


# --- Templates and mechanisms added with the debt module (2026-12-05) ---
grad_fx = [{"type": "income", "amount": 1500, "durationMonths": 24},
           {"type": "income", "amount": 6500, "startOffset": 25},
           {"type": "loan", "principal": 30000, "annualRate": 0.065, "termMonths": 120, "deferMonths": 30, "subsidized": False}]
bal30 = 30000 * (1 + 0.065 / 12) ** 30
G.append(sim_case("G-11", "读研：学费 4 万（其中学贷 3 万），两年学制，宽限 6 个月", "Grad school: $40k tuition with a $30k loan, two years plus 6 months grace",
    goals_with(None, {"grad": {"amount": 10000, "effects": grad_fx}}), 120,
    ["debts.grad:loan.payment", "debts.grad:loan.interestPaid", "debts.grad:loan.balanceEnd", "deficit", "emergencyFirstDrawMonth", "longTerm"],
    f"学贷在读书和宽限期共 30 个月内按月计息不还款，余额 {bal30:.2f}，再按 120 期等额本息计算月供", ["收入变化机制", "新增贷款机制（延期还款）"]))
house = {"id": "house", "dimension": "wealth", "amount": 69000, "month": 60, "priority": 5,
         "effects": [{"type": "recurring", "amount": 600},
                     {"type": "recurring", "amount": -1500, "offsets": "rent"},
                     {"type": "loan", "id": "mortgage", "principal": 240000, "annualRate": 0.065, "termMonths": 360},
                     {"type": "asset", "value": 300000, "annualGrowth": 0}]}
G.append(sim_case("G-12", "买房：房价 30 万，首付 20% 加 3% 成交费用，房贷 6.5% 30 年", "Home: $300k, 20% down plus 3% closing, 6.5% 30-year mortgage",
    [house if g["id"] == "house" else g for g in goals_with()], 120,
    ["goals.house.reachedMonth", "debts.house:mortgage.payment", "debts.house:mortgage.balanceEnd", "netWorth", "deficit"],
    "存钱目标 300000 × 23% = 69000；月供 240000 × r ÷ (1 − (1 + r)^−360) = 1516.96；房租 1500 停止、持有成本 600 开始，净减 900", ["T-01", "新增资产机制"]))
G.append(sim_case("G-13", "父母医疗储备在第 50 个月用掉", "Parents' medical reserve used in month 50",
    goals_with(None, {"parentsFund": {"kind": "reserve", "useMonth": 50}}), 120,
    ["goals.parentsFund.usedMonth", "longTerm", "netWorth"], "储备金在第 50 个月付出，净值比 G-07 少 5000", ["储备金机制"]))

for cid, fin in (("G-14", "loan"), ("G-15", "cash")):
    car = {"price": 15000, "month": 30, "priority": 3, "financing": fin, "downShare": 0.2, "annualRate": 0.07,
           "termMonths": 60, "ownershipMonthly": 537, "feeRate": 0.0753}
    exp = R.evaluate({"profile": PROFILE, "goals": goals_with(), "horizon": 120, "method": "carPriceBudgets", "args": {"car": car}})
    G.append({"id": cid, "category": "G 计算机制与买车", "title_zh": "按车价求三档预算（" + ("贷款" if fin == "loan" else "全款") + "）",
              "title_en": "Three car price budgets (" + fin + ")", "method": "carPriceBudgets", "args": {"car": car}, "horizon": 120,
              "profile": PROFILE, "goals": goals_with(), "expected": exp,
              "derivation": "三档预算按车价求解；保守和取舍两档都要求整个计划安全（没有付不出的账单、不动用应急金），理论上限只要求不比车价为 0 时更差", "rules": ["CAR-03", "反向规划"],
              "status": "active", "source": "参考模型复核"})

data['cases'] = cases + G
data['version'] = '0.2'
json.dump(data, open(P, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
for g in G: print(g['id'], g['expected'])
