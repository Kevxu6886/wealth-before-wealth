"""Checks Excel V0.6 against js/engine.js on variants of the car plan, including
two shortfall cases (BUG-25) where long-term savings must cover bills first."""
import json, subprocess
from openpyxl import load_workbook
SK = '/root/.claude/skills/synced/55539e2b-074f-405a-92e6-20431d5c0011_65cf4c07-f1d6-4779-8389-9c45c0af0c68/xlsx/scripts/recalc.py'
SRC = '/home/claude/out/23岁毕业生基准案例 V0.6.xlsx'
cases = {
    'default_loan': {},
    'cash': {'B38': '全款'},
    'loan_25000_36m': {'B39': 25000, 'B42': 36},
    'loan_zero_rate': {'B41': 0},
    'transit_120': {'B45': 120},
    'rate3_growth3': {'B13': 0.03, 'B6': 0.03},
    'wealth_first': {'E21': 2, 'E22': 3, 'E23': 4, 'E24': 5, 'E25': 1},
    'tight_income': {'B5': 4000},
    'price_15118': {'B39': 15118},
    'price_15200': {'B39': 15200},
    'car_month_9': {'D23': 9},
    'car_month_8': {'D23': 8},
    # BUG-25: shortfall cases. A: low income, large savings. B: income falling 20% a year.
    'short_A_income3000': {'B5': 3000, 'B9': 100000},
    'short_B_falling': {'B5': 3500, 'B9': 100000, 'B6': -0.2},
    'short_C_card24': {'B5': 3000, 'B9': 20000, 'B14': 0.24},
    # BUG-41: the loan balance from the purchase month; BUG-42: transit capped by essentials.
    'car_month_120': {'D23': 120},
    'transit_4000': {'B45': 4000},
    'transit_cap_part': {'B45': 400, 'B46': 250},
}
names = {'旅行': 'travel', '父母医疗备用金': 'parentsFund', '买车': 'car', '读研基金': 'grad', '购房首付': 'house'}
out = {}
for name, ch in cases.items():
    p = f'/tmp/v6_{name}.xlsx'
    wb = load_workbook(SRC)
    for k, v in ch.items():
        wb['档案'][k] = v
    wb.save(p)
    st = json.loads(subprocess.run(['python3', SK, p, '120'], capture_output=True, text=True).stdout)
    w = load_workbook(p, data_only=True)
    a, rs = w['档案'], w['结果核对']
    prof = {'monthlyIncome': a['B5'].value, 'incomeGrowth': a['B6'].value, 'essentialExpenses': a['B7'].value,
            'debtPayment': a['B8'].value, 'savings': a['B9'].value, 'emergencyMonths': a['B10'].value,
            'commitments': [{'id': 'parents', 'amount': a['B11'].value, 'startMonth': a['B12'].value}],
            'annualRate': a['B13'].value, 'shortfallRate': a['B14'].value or 0}
    if a['B46'].value is not None:
        prof['transportInEssentials'] = a['B46'].value
    order = [names[a.cell(row=30 + k, column=2).value] for k in range(5)]
    car = {'price': a['B39'].value, 'month': a['D23'].value, 'financing': 'loan' if a['B38'].value == '贷款' else 'cash',
           'downShare': a['B40'].value, 'annualRate': a['B41'].value, 'termMonths': a['B42'].value,
           'feeRate': a['B43'].value, 'ownershipMonthly': a['B44'].value, 'transitMonthly': a['B45'].value}
    goals = []
    for r in range(21, 26):
        gid = names[a.cell(row=r, column=1).value]
        g = {'id': gid, 'dimension': 'life', 'amount': a.cell(row=r, column=3).value, 'month': a.cell(row=r, column=4).value}
        if a.cell(row=r, column=6).value == '储备':
            g['kind'] = 'reserve'
        goals.append(g)
    js = subprocess.run(['node', '-e', '''
const E=require('/home/claude/life-centered-planning/js/engine.js');
const x=JSON.parse(process.argv[1]);
const goals=x.goals.map(g=>g.id==='car'?E.carGoal(Object.assign({},x.car)):g);
const r=E.simulate(x.prof,goals,{horizon:120,order:x.order});
const loan=r.debts.find(d=>d.source==='car');
console.log(JSON.stringify({reached:Object.fromEntries(r.goals.map(g=>[g.id,g.reachedMonth])),lt:r.longTermAtHorizon,
  floorEnd:r.floorEnd,deficit:r.deficit,interest:loan?loan.interestPaid:0,cardInterest:r.shortfallInterest,
  loanEnd:loan?loan.balanceAtHorizon:0, emergencyEnd:r.emergencyEnd}));
''', json.dumps({'prof': prof, 'goals': goals, 'car': car, 'order': order})], capture_output=True, text=True)
    e = json.loads(js.stdout)
    xl = {'reached': {names[rs.cell(row=r, column=2).value]: rs.cell(row=r, column=4).value or None for r in range(5, 10)},
          'lt': rs['B15'].value, 'deficit': rs['B16'].value, 'floorEnd': rs['B17'].value, 'interest': rs['B19'].value,
          'cardInterest': rs['B20'].value, 'loanEnd': rs['B21'].value}
    ok = (xl['reached'] == e['reached'] and abs(xl['lt'] - e['lt']) < 0.02 and abs(xl['deficit'] - e['deficit']) < 0.02
          and abs(xl['floorEnd'] - e['floorEnd']) < 0.02 and abs(xl['interest'] - e['interest']) < 0.02
          and abs(xl['cardInterest'] - e['cardInterest']) < 0.02 and abs(xl['loanEnd'] - e['loanEnd']) < 0.02)
    out[name] = {'excel_status': st['status'], 'match': ok, 'excel': xl, 'engine': e}
    print(name, st['status'], 'MATCH' if ok else 'DIFF', xl['reached'], round(xl['lt'], 2), '' if ok else e)
json.dump(out, open('/tmp/v6.json', 'w'), ensure_ascii=False, default=str)
