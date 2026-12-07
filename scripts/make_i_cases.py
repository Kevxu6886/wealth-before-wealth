"""Adds the I category (stress shocks, expense growth, rent or buy, debt or save,
template budgets) to tests/cases.json. Expected values from tests/reference.py."""
import json, copy, sys
sys.path.insert(0, '/home/claude/life-centered-planning/tests')
import reference as R

P = '/home/claude/life-centered-planning/tests/cases.json'
data = json.load(open(P, encoding='utf-8'))
cases = [c for c in data['cases'] if not c['id'].startswith('I-')]
base = next(c for c in cases if c['id'] == 'R-08')
PROFILE = copy.deepcopy(base['profile']); PROFILE['monthlyIncome'] = 4800
GOALS = copy.deepcopy(base['goals'])
for g in GOALS:
    if g['id'] == 'parentsFund': g['kind'] = 'reserve'

def sim(cid, zh, en, prof, goals, paths, derivation, rules, args=None, horizon=120):
    a = args or {}
    out = R.run(prof, goals, horizon, a.get('order'), a.get('stress'), a.get('shocks'))
    exp = {}
    for p in paths:
        o = out
        for k in p.split('.'): o = o[k]
        exp[p] = o
    return {"id": cid, "category": "I 压力测试、租买与预算", "title_zh": zh, "title_en": en, "method": "simulate", "args": a,
            "horizon": horizon, "profile": prof, "goals": goals, "expected": exp, "derivation": derivation,
            "rules": rules, "status": "active", "source": "参考模型复核"}

def budget(cid, zh, en, template, params, key, goals, derivation):
    args = {"template": template, "params": params, "key": key}
    exp = R.evaluate({"profile": PROFILE, "goals": goals, "horizon": 120, "method": "templateBudgets", "args": args})
    return {"id": cid, "category": "I 压力测试、租买与预算", "title_zh": zh, "title_en": en, "method": "templateBudgets",
            "args": args, "horizon": 120, "profile": PROFILE, "goals": goals, "expected": exp, "derivation": derivation,
            "rules": ["C-04", "反向规划"], "status": "active", "source": "参考模型复核"}

I = []
I.append(sim("I-01", "第 20 个月突然多一笔 $5,000 支出", "A $5,000 bill in month 20", PROFILE, GOALS,
    ["emergencyFirstDrawMonth", "emergencyMin" if False else "deficit", "goals.car.reachedMonth", "goals.house.reachedMonth", "longTerm"],
    "支出冲击先从应急金补，应急金随后按底线层规则补回", ["压力测试（支出冲击）"], {"shocks": [{"month": 20, "amount": 5000}]}))
I.append(sim("I-02", "第 20 个月突然多一笔 $15,000 支出", "A $15,000 bill in month 20", PROFILE, GOALS,
    ["emergencyFirstDrawMonth", "deficit", "deficitFirstMonth", "goals.house.reachedMonth"],
    "冲击超过应急金（$10,050）和当月结余，差额记为缺口，按信用卡欠款计入负债，之后的结余先还它（C-18；本例未填利率，按 0% 计）", ["压力测试（支出冲击）"], {"shocks": [{"month": 20, "amount": 15000}]}))
grow = dict(PROFILE, essentialGrowth=0.02)
I.append(sim("I-03", "必要支出每年比通胀多涨 2%", "Essentials rise 2% a year above inflation", grow, GOALS,
    ["goals.grad.reachedMonth", "goals.house.reachedMonth", "floorEnd", "longTerm"],
    "第 109 至 120 个月必要支出为 3000 × 1.02^9，应急金目标随之上升", ["必要支出年变化", "C-02"]))
hp = {"price": 250000, "month": 72, "priority": 5, "downShare": 0.1, "closingRate": 0.03, "mortgageRate": 0.065,
      "termMonths": 360, "rentMonthly": 1400, "ownershipMonthly": 650, "appreciation": 0.01, "sellingCostRate": 0.06}
house = R.house_goal(hp)
buy_goals = [house if g['id'] == 'house' else g for g in GOALS]
I.append(sim("I-04", "租买比较：买房方案", "Rent or buy: buy", PROFILE, buy_goals,
    ["goals.house.reachedMonth", "debts.house:mortgage.payment", "debts.house:mortgage.balanceEnd", "netWorth", "deficit"],
    "房价 25 万，首付 10% 加 3% 成交费用，房贷 6.5% 30 年；房租 1,400 停止、持有成本 650 开始；房价每年涨 1%（用户假设），净值按扣除 6% 卖房成本计", ["租买比较", "资产卖出成本"]))
I.append(sim("I-05", "租买比较：继续租房方案", "Rent or buy: rent", PROFILE, [g for g in GOALS if g['id'] != 'house'],
    ["netWorth", "longTerm"], "同一份数据去掉买房目标，房租继续包含在必要支出里", ["租买比较"]))
CARD = {"id": "card", "balance": 3000, "annualRate": 0.24, "minPayment": 90}
LOAN = {"id": "student", "balance": 20000, "annualRate": 0.055, "minPayment": 220}
dprof = {"monthlyIncome": 4800, "incomeGrowth": 0, "essentialExpenses": 3000, "debtPayment": 0, "savings": 2000,
         "emergencyMonths": 3, "annualRate": 0, "commitments": [], "debts": [CARD, LOAN]}
dgoals = [{"id": "travel", "dimension": "life", "amount": 3000, "month": 12, "priority": 1},
          {"id": "house", "dimension": "wealth", "amount": 40000, "month": 60, "priority": 3}]
I.append(sim("I-06", "多还贷还是多存钱：不多还，钱按正常顺序分配", "Debt or save: no extra payments",
    dprof, dgoals, ["debts.card.interestPaid", "debts.student.interestPaid", "debts.card.paidOffMonth", "debts.student.paidOffMonth", "longTerm", "netWorth"],
    "与 H-03（每月多还 $300）对比：总利息、还清时间、期末长期储蓄和净值", ["DEBT 问题 4"]))
GP = {"tuition": 40000, "month": 36, "months": 24, "studyIncome": 1500, "postIncome": 6500, "loanAmount": 30000,
      "loanRate": 0.065, "loanTerm": 120, "graceMonths": 6, "priority": 4}
I.append(budget("I-07", "读研预算：按学费求三档", "Grad school budgets by tuition", "grad", GP, "tuition", GOALS,
    "学贷金额固定为 3 万，学费超出部分需要自己存；读书期间收入低于必要支出，计划本身会动用应急金，所以保守和取舍两档都是“暂无安全预算”（C-04）；理论上限只要求不比学费为 0 时更差"))
I.append(budget("I-08", "买房预算：按房价求三档", "Home budgets by price", "house", hp, "price", GOALS,
    "首付、成交费用和房贷都随房价变化"))
car = {"price": 15000, "month": 30, "priority": 3, "financing": "loan", "downShare": 0.2, "annualRate": 0.07,
       "termMonths": 60, "ownershipMonthly": 537, "feeRate": 0.0753}
I.append(budget("I-09", "通用模板预算对买车与 G-14 一致", "Generic template budgets match G-14 for the car", "car", car, "price",
    [g for g in GOALS], "通用函数和买车专用函数结果必须相同"))
data['cases'] = cases + I
json.dump(data, open(P, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
for i in I: print(i['id'], i['expected'])
