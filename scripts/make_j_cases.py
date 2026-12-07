"""Adds the J category (audit 2026-12-06: offsets capped by essentials C-17,
unpaid shortfall carried as a card balance C-18, safe budgets C-04, one
balance sheet C-19) to tests/cases.json. Expected values from tests/reference.py;
J-01 and J-03 are also checked by hand in their derivation."""
import json, copy, sys
sys.path.insert(0, '/home/claude/life-centered-planning/tests')
import reference as R

P = '/home/claude/life-centered-planning/tests/cases.json'
data = json.load(open(P, encoding='utf-8'))
cases = [c for c in data['cases'] if not c['id'].startswith('J-')]
base = next(c for c in cases if c['id'] == 'R-08')
PROFILE = copy.deepcopy(base['profile']); PROFILE['monthlyIncome'] = 4800
GOALS = copy.deepcopy(base['goals'])
CAT = "J 审计修正：口径与安全"


def pick(out, paths):
    exp = {}
    for p in paths:
        o = out
        for k in p.split('.'):
            o = o[k]
        exp[p] = o
    return exp


def sim(cid, zh, en, prof, goals, paths, derivation, rules, args=None, horizon=120):
    a = args or {}
    out = R.run(prof, goals, horizon, a.get('order'), a.get('stress'), a.get('shocks'))
    return {"id": cid, "category": CAT, "title_zh": zh, "title_en": en, "method": "simulate", "args": a,
            "horizon": horizon, "profile": prof, "goals": goals, "expected": pick(out, paths), "derivation": derivation,
            "rules": rules, "status": "active", "source": "参考模型复核"}


J = []
# J-01 / J-02: the reviewer's house case (rent saved 5,000 > essentials 3,000).
house = R.house_goal({"price": 100000, "month": 1, "downShare": 1.0, "rentMonthly": 5000, "priority": 1})
rich = dict(PROFILE, savings=150000)
J.append(sim("J-01", "买房后省下的房租超过全部必要支出（未拆分）", "Rent saved larger than all essentials (no breakdown)",
    rich, [house], ["longTerm", "netWorth", "deficit"],
    "房租节省 5000 超过必要支出 3000；没有填写房租占比时，最多只能省下全部必要支出 3000，买房后必要支出降为 0，不会出现收入以外的钱", ["C-17"]))
J.append(sim("J-02", "必要支出里房租只有 $1,500", "Essentials contain $1,500 of rent",
    dict(rich, rentInEssentials=1500), [house], ["longTerm", "netWorth", "deficit"],
    "房租节省最多 1500（必要支出里实际包含的房租），买房后必要支出从 3000 降到 1500", ["C-17"]))
# J-03: shortfall carried at the user's card rate.
J.append(sim("J-03", "支出冲击超过应急金：缺口按 24% 信用卡计息并先还", "Shock beyond the fund: shortfall at a 24% card rate, repaid first",
    dict(PROFILE, shortfallRate=0.24), copy.deepcopy(GOALS), ["deficit", "deficitFirstMonth", "shortfallDebt", "shortfallInterest", "longTerm", "netWorth"],
    "第 20 个月 15000 的冲击扣掉应急金和当月结余后差 3700，记为信用卡欠款；之后每月先计 2% 利息、再用结余还款，还清前不给应急金和目标分钱",
    ["C-18"], {"shocks": [{"month": 20, "amount": 15000}]}))
# J-04: safe budgets when the plan itself is unsafe (car ownership $2,000 a month).
car = {"price": 15000, "month": 30, "priority": 3, "financing": "cash", "ownershipMonthly": 2000, "feeRate": 0.0753}
exp = R.evaluate({"profile": PROFILE, "goals": GOALS, "horizon": 120, "method": "carPriceBudgets", "args": {"car": car}})
J.append({"id": "J-04", "category": CAT, "title_zh": "每月持有成本 $2,000：计划本身不安全，没有安全预算",
          "title_en": "Ownership at $2,000 a month: the plan is unsafe, no safe budget",
          "method": "carPriceBudgets", "args": {"car": car}, "horizon": 120, "profile": PROFILE, "goals": GOALS,
          "expected": exp, "derivation": "买车后每月持有成本 2000 让计划动用应急金并出现缺口，车价为 0 也一样；保守和取舍两档要求计划安全，所以都是“暂无”。理论上限只看这笔钱，仍有数值",
          "rules": ["C-04"], "status": "active", "source": "参考模型复核"})
# J-05: the car as an asset on the balance sheet.
car_goal = R.car_goal({"price": 15000, "month": 30, "priority": 3, "financing": "cash", "depreciation": 0.15})
J.append(sim("J-05", "车计入资产：每年折旧 15%", "The car as an asset, 15% a year depreciation",
    PROFILE, [car_goal if g["id"] == "car" else g for g in copy.deepcopy(GOALS)], ["longTerm", "netWorth"],
    "第 30 个月买车 15000，120 个月时车值 15000 × 0.85^(90/12)，计入净值；长期储蓄不变", ["C-19"]))

# J-06: importance (C-21). With the down payment marked "wish", the conservative
# car budget may delay it; must and important goals stay protected.
wish_goals = [dict(g, importance="wish") if g["id"] == "house" else g for g in copy.deepcopy(GOALS)]
J.append({"id": "J-06", "category": CAT, "title_zh": "购房首付标为“希望”：保守买车预算可以推迟它",
          "title_en": "Down payment marked wish: the conservative car budget may delay it",
          "method": "maxAmountNoHarm", "args": {"goal": "car"}, "horizon": 120, "profile": PROFILE, "goals": wish_goals,
          "expected": {"maxAmountNoHarm": R.max_no_harm(PROFILE, wish_goals, "car", 120)},
          "derivation": "保守预算只保护“必须”和“重要”的目标；首付是“希望”，允许推迟，所以预算比 R 类基准案例的保守预算更高",
          "rules": ["C-21", "C-04"], "status": "active", "source": "参考模型复核"})

# J-07: no emergency reserve (C-23). The cash flow never fails, but with 0
# months set against a 3-month minimum no budget is called safe.
zero = dict(PROFILE, emergencyMonths=0)
car7 = {"price": 15000, "month": 30, "priority": 3, "financing": "cash"}
args7 = {"car": car7, "minReserveMonths": 3}
J.append({"id": "J-07", "category": CAT, "title_zh": "应急金设为 0 个月：现金流没问题，但没有安全预算",
          "title_en": "Emergency fund at 0 months: cash flow holds, but no budget is safe",
          "method": "carPriceBudgets", "args": args7, "horizon": 120, "profile": zero, "goals": GOALS,
          "expected": R.evaluate({"profile": zero, "goals": GOALS, "horizon": 120, "method": "carPriceBudgets", "args": args7}),
          "derivation": "最低应急储备为 3 个月；只设 0 个月时，保守和取舍两档都是“暂无”，理论上限只看这笔钱",
          "rules": ["C-23", "C-04"], "status": "active", "source": "参考模型复核"})

# J-08: BUG-46, round 2. A window of passing amounts ($11,000 to $12,000)
# that no grid point lands in: below it goal B is funded within 24 months
# after the horizon and its $2,000 a month makes the plan fall short; above it
# goal A is late. The two ends of the grid gap fail for different reasons, so
# the search narrows the gap and finds $12,000.
p8 = {"monthlyIncome": 2000, "incomeGrowth": 0, "essentialExpenses": 1000, "debtPayment": 0, "savings": 3000,
      "emergencyMonths": 3, "annualRate": 0, "commitments": []}
g8 = [{"id": "A", "dimension": "life", "amount": 0, "month": 12, "priority": 1},
      {"id": "B", "dimension": "life", "amount": 132001, "month": 120, "priority": 2, "runningCostMonthly": 2000}]
J.append({"id": "J-08", "category": CAT, "title_zh": "可行预算只在一个窄区间内（$11,000 至 $12,000）",
          "title_en": "Passing amounts only in a narrow window ($11,000 to $12,000)",
          "method": "maxAmountOnTime", "args": {"goal": "A"}, "horizon": 120, "profile": p8, "goals": g8,
          "expected": {"maxAmountOnTime": R.max_on_time(p8, g8, "A", 120)},
          "derivation": "A 少于 $11,000 时，B 在规划期结束后 24 个月内存够，之后每月多花 $2,000，入不敷出；A 超过 $12,000 时，A 在第 12 个月存不够。两端失败的原因不同，搜索会在两点之间继续二分，找到 $12,000",
          "rules": ["C-31", "C-04"], "status": "active", "source": "参考模型复核"})

# J-09, J-10: BUG-58. A tuition budget keeps the student loan as entered, so
# tuition is never below it (the input refuses a loan above tuition).
p9 = {"monthlyIncome": 2000, "incomeGrowth": 0, "essentialExpenses": 1000, "debtPayment": 0, "savings": 3000,
      "emergencyMonths": 3, "annualRate": 0, "commitments": []}
for cid, loan, term, zh, en, why in [
        ("J-09", 20000, 12, "学费预算保持 $20,000 贷款（12 个月还清）：没有可行学费",
         "Tuition budget keeping a $20,000 loan repaid over 12 months: no workable tuition",
         "学费不能低于贷款 $20,000；毕业后每月还 $1,667，超过每月 $1,000 的结余，所以没有可行的学费金额（以前把贷款悄悄减到 $3,001，得出 $3,001）"),
        ("J-10", 15000, 120, "学费预算保持 $15,000 贷款（120 个月还清）",
         "Tuition budget keeping a $15,000 loan repaid over 120 months",
         "贷款保持 $15,000，学费 $27,000 时自付 $12,000，到第 12 个月存得够；结果不低于贷款")]:
    t9 = {"id": "grad", "tuition": 40000, "loanAmount": loan, "loanRate": 0, "loanTerm": term, "months": 24,
          "studyIncome": 2000, "graceMonths": 6, "month": 12, "priority": 1}
    case = {"profile": p9, "goals": [R.grad_goal(t9)], "horizon": 120, "method": "templateBudgets",
            "args": {"template": "grad", "params": t9, "key": "tuition", "bounds": {"min": loan, "max": 100000000},
                     "minReserveMonths": 3}}
    exp = R.evaluate(case)
    J.append(dict(case, id=cid, category=CAT, title_zh=zh, title_en=en, expected=exp, derivation=why,
                  rules=["C-04", "BUG-58"], status="active", source="参考模型复核"))

# J-11: QA-02. The minimum reserve reaches the reference model's
# maxAmountOnTime and maxAmountNoHarm: one month set against three required,
# so neither budget exists.
p11 = {"monthlyIncome": 3000, "incomeGrowth": 0, "essentialExpenses": 1000, "debtPayment": 0, "savings": 1000,
       "emergencyMonths": 1, "annualRate": 0, "commitments": []}
g11 = [{"id": "A", "dimension": "life", "amount": 5000, "month": 12, "priority": 1}]
for cid, method, key in [("J-11", "maxAmountOnTime", "maxAmountOnTime"), ("J-12", "maxAmountNoHarm", "maxAmountNoHarm")]:
    case = {"profile": p11, "goals": g11, "horizon": 120, "method": method, "args": {"goal": "A", "minReserveMonths": 3}}
    J.append(dict(case, id=cid, category=CAT, expected=R.evaluate(case),
                  title_zh="应急金只设 1 个月、要求 3 个月：没有" + ("取舍" if key == "maxAmountOnTime" else "保守") + "预算",
                  title_en="Reserve set to 1 month against 3 required: no " + ("trade-off" if key == "maxAmountOnTime" else "conservative") + " budget",
                  derivation="应急金设定低于 3 个月的最低要求，任何金额都不算安全（C-23）；参考模型现在也把这个要求传进预算计算",
                  rules=["C-23", "QA-02"], status="active", source="参考模型复核"))

# J-13, J-14: QA-03. A template budget follows the goal order given.
p13 = {"monthlyIncome": 2000, "incomeGrowth": 0, "essentialExpenses": 1000, "debtPayment": 0, "savings": 0,
       "emergencyMonths": 0, "annualRate": 0, "commitments": []}
h13 = {"id": "house", "price": 8000, "downShare": 1, "month": 12, "priority": 1}
g13 = [R.house_goal(h13), {"id": "B", "dimension": "life", "amount": 6000, "month": 12, "priority": 2}]
for cid, order, zh, en in [("J-13", ["house", "B"], "购房在前", "home first"), ("J-14", ["B", "house"], "其他消费在前", "other goal first")]:
    case = {"profile": p13, "goals": g13, "horizon": 120, "method": "templateBudgets",
            "args": {"template": "house", "params": h13, "key": "price", "order": order}}
    J.append(dict(case, id=cid, category=CAT, expected=R.evaluate(case),
                  title_zh="模板预算按指定顺序计算（" + zh + "）", title_en="Template budget follows the order given (" + en + ")",
                  derivation="两个目标都在第 12 个月，每月结余 $1,000；排在前面的目标先拿钱，所以购房的取舍预算随顺序变化",
                  rules=["C-04", "QA-03"], status="active", source="参考模型复核"))

data['cases'] = cases + J
data['version'] = '0.3'
json.dump(data, open(P, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
for c in J:
    print(c["id"], c["expected"])
