"""Build the 23-year-old graduate benchmark workbook (plan task 04).

The monthly sheet reproduces js/engine.js step by step with Excel formulas,
so the website's numbers can be checked by hand.
"""
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter as L
from openpyxl.comments import Comment
from openpyxl.worksheet.datavalidation import DataValidation

OUT = '/home/claude/out/23岁毕业生基准案例 V0.6.xlsx'
FONT = 'Arial'
BLUE = Font(name=FONT, color='0000FF')
BLUE_B = Font(name=FONT, color='0000FF', bold=True)
BLACK = Font(name=FONT)
BOLD = Font(name=FONT, bold=True)
GREEN = Font(name=FONT, color='008000')
TITLE = Font(name=FONT, bold=True, size=14)
MUTED = Font(name=FONT, color='595959', italic=True)
YELLOW = PatternFill('solid', fgColor='FFFF00')
HEAD = PatternFill('solid', fgColor='E7E6E6')
SLOTFILL = ['DDEBF7', 'E2EFDA', 'FFF2CC', 'FCE4D6', 'EDE2F6']
THIN = Side(style='thin', color='BFBFBF')
BOX = Border(top=THIN, bottom=THIN, left=THIN, right=THIN)
USD = '$#,##0;($#,##0);-'
USD2 = '$#,##0.00;($#,##0.00);-'
PCT = '0.0%'
WRAP = Alignment(wrap_text=True, vertical='top')

wb = Workbook()

# ---------------------------------------------------------------- 说明
ws = wb.active
ws.title = '说明'
rows = [
    ('23 岁毕业生基准案例 · 企划书第 04 项', TITLE),
    ('Life-Centered Financial Planning · V0.6（与 2026-12-06 引擎同步：整数美元存钱、长期储蓄先补缺口、借款计息）', MUTED),
    ('', None),
    ('这本工作簿做什么', BOLD),
    ('用 Excel 公式逐月复算网站计算引擎（js/engine.js）的结果，用来复核网站，也作为方法论的基准案例。案例人物和所有数字都是虚构的示例。', BLACK),
    ('', None),
    ('怎么用', BOLD),
    ('1. 只修改「档案」表里的蓝色数字（黄色底为关键假设）。其他表全部是公式，会自动重算。', BLACK),
    ('2. 「逐月模拟」表按网站的规则一行一个月地计算：先付固定支出，再填满安全底线，再按优先级给目标存钱，剩下的进入长期储蓄。', BLACK),
    ('3. 「结果核对」表把 Excel 的结果和网站在默认案例下的结果并排比较。保持「档案」为默认数字时，所有核对项都应显示「一致」。', BLACK),
    ('4. 「情景参考」表列出五种价值排序对应的优先级。把某一列抄到「档案」的优先级列，就能复算该情景。', BLACK),
    ('', None),
    ('颜色约定', BOLD),
    ('蓝色字 = 可修改的输入；黑色字 = 公式；绿色字 = 引用其他表；黄色底 = 关键假设。', BLACK),
    ('', None),
    ('计算规则（与网站一致）', BOLD),
    ('· 所有金额按月、税后，全部按今天的美元计算（收入涨幅填超过通胀的部分）。月份 0 表示现在，1–120 表示未来 10 年。', BLACK),
    ('· 安全底线每月重算 = 应急金月数 ×（必要支出 + 最低还款 + 买车后的每月持有成本 + 当月车贷还款）。底线层永远优先，不参与排序；车贷还清、底线下降时，多出的应急金转入长期储蓄。', BLACK),
    ('· 买车：全款时存钱目标 = 车价 ×（1 + 税费比例）；贷款时 = 车价 ×（首付比例 + 税费比例），其余为车贷，从买车次月起按等额本息还款，最后一期结清零头。持有成本也从买车次月开始。', BLACK),
    ('· 储备金：类型为「储备」的目标存满后留在账户里，不花掉，也不再参与分配。', BLACK),
    ('· 每个目标每月存入：剩余所需 ÷ 距目标月份的剩余月数（至少 1），向上取整到整数美元，且不超过当月可分配（向下取整）和剩余所需（规则 C-30）。优先级高的先拿，钱不够时低优先级的目标落后。', BLACK),
    ('· 目标在余额达到金额的月份算「存够」；钱在目标月份（或存够的月份，取较晚者）花出。', BLACK),
    ('· 当月结余为负时，先从应急金补，再从长期储蓄补（规则 C-30）；两者都不够，记为「必要支出缺口」，并作为借款按「档案」的借款年利率计息，之后的结余先还它（规则 C-18）。', BLACK),
    ('· 到期补差（规则 M-01）：目标到了目标月份仍差一点时，按优先级从长期储蓄里补足；永远不动应急金。', BLACK),
    ('', None),
    ('V0.6 的变化', BOLD),
    ('与网站 2026-12-06 的计算引擎同步：目标每月存整数美元（C-30）；付不出时先用应急金、再用长期储蓄，都用完才记为缺口并借款（C-30）；借款按年利率计息，之后的结余先还（C-18）。「结果核对」里的网站结果按新引擎重新生成。', BLACK),
    ('', None),
    ('V0.5 的变化', BOLD),
    ('引擎改为「目标模板 + 计算机制」后，本工作簿同步加入贷款买车、每月持有成本、动态应急金和储备金，规划期改为 120 个月。默认方案为贷款买车（首付 20%，年利率 7%，60 期，税费 7.53%，持有成本每月 $537）。V0.3 引入的到期补差规则 M-01 保持不变。', BLACK),
    ('', None),
    ('免责声明', BOLD),
    ('仅用于教育和研究。本工作簿只计算现金、储蓄和债务，不推荐任何证券或投资配置，不构成投资、税务或法律建议。', BLACK),
]
for i, (text, font) in enumerate(rows, start=1):
    c = ws.cell(row=i, column=1, value=text)
    if font:
        c.font = font
    c.alignment = WRAP
ws.column_dimensions['A'].width = 110
for i in range(1, len(rows) + 1):
    text = rows[i - 1][0]
    ws.row_dimensions[i].height = 15 * max(1, len(text) // 60 + 1) if len(text) > 60 else 18

# ---------------------------------------------------------------- 档案
ip = wb.create_sheet('档案')
ip['A1'] = '案例档案（虚构的 23 岁毕业生，第一年全职工作）'
ip['A1'].font = TITLE
ip['A2'] = '只修改蓝色数字。黄色底为关键假设。所有数字都是示例，不是任何真实个人的数据。'
ip['A2'].font = MUTED

for col, h in zip('ABC', ['项目', '数值', '说明']):
    c = ip[f'{col}4']
    c.value = h
    c.font = BOLD
    c.fill = HEAD

inputs = [
    # row, label, value, fmt, note, key
    (5, '每月税后收入', 4800, USD, '到手工资（已扣税）。示例数字。', True),
    (6, '每年涨薪', 0, PCT, '每满 12 个月调整一次。0% 表示不涨。', False),
    (7, '每月必要支出', 3000, USD, '房租、饮食、交通、保险、话费。示例数字。', True),
    (8, '每月最低还款', 350, USD, '学贷最低还款。示例数字。', True),
    (9, '现有存款', 6000, USD, '现金存款。示例数字。', True),
    (10, '应急金月数', 3, '0', '安全底线 = 月数 ×（必要支出 + 最低还款）。常见做法为 3–6 个月，来源待第 02 项核实。', True),
    (11, '每月支持父母', 200, USD, '固定承诺，属于底线层。示例数字。', False),
    (12, '支持父母开始月份', 7, '0', '从第几个月开始（1–120）。', False),
    (13, '储蓄年利率', 0, PCT, '用户自己的假设，按年利率 ÷ 12 每月计息。默认 0%。', False),
    (14, '借款年利率', 0, PCT, '付不出时借的钱按这个年利率 ÷ 12 每月计息（规则 C-18）。网站不提供默认利率；留 0% 表示暂按 0% 计。', False),
]
for r, label, val, fmt, note, key in inputs:
    ip.cell(row=r, column=1, value=label).font = BLACK
    c = ip.cell(row=r, column=2, value=val)
    c.font = BLUE
    c.number_format = fmt
    if key:
        c.fill = YELLOW
    ip.cell(row=r, column=3, value=note).font = MUTED

ip['A15'] = '规划期（月）'
ip['B15'] = 120
ip['B15'].font = BLACK
ip['C15'] = '固定为 120 个月（10 年），与网站一致；逐月模拟表按此行数搭建。'
ip['C15'].font = MUTED
ip['A16'] = '起始安全底线'
ip['B16'] = '=B10*(B7+B8)'
ip['B16'].number_format = USD
ip['C16'] = '公式：应急金月数 ×（必要支出 + 最低还款）；买车后在「逐月模拟」里逐月重算'
ip['C16'].font = MUTED
ip['A17'] = '月利率'
ip['B17'] = '=B13/12'
ip['B17'].number_format = '0.0000%'
ip['C17'] = '公式：储蓄年利率 ÷ 12'
ip['C17'].font = MUTED
for r in (15, 16, 17):
    ip.cell(row=r, column=1).font = BLACK

ip['A19'] = '人生目标'
ip['A19'].font = BOLD
heads = ['目标', '维度', '金额', '目标月份', '优先级（1 = 最先）', '类型（花掉 / 储备）']
for i, h in enumerate(heads):
    c = ip.cell(row=20, column=1 + i, value=h)
    c.font = BOLD
    c.fill = HEAD
goals = [
    ('旅行', '生活品质', 3000, 12, 1, '花掉'),
    ('父母医疗备用金', '家庭责任', 5000, 24, 2, '储备'),
    ('买车', '生活品质', '=B49', 30, 3, '花掉'),
    ('读研基金', '个人发展', 10000, 36, 4, '花掉'),
    ('购房首付', '长期财富', 40000, 60, 5, '花掉'),
]
for i, (name, dim, amt, mon, pri, kind) in enumerate(goals):
    r = 21 + i
    ip.cell(row=r, column=1, value=name).font = BLACK
    ip.cell(row=r, column=2, value=dim).font = BLACK
    c = ip.cell(row=r, column=3, value=amt)
    c.font = BLUE
    c.number_format = USD
    c = ip.cell(row=r, column=4, value=mon)
    c.font = BLUE
    c = ip.cell(row=r, column=5, value=pri)
    c.font = BLUE
    c = ip.cell(row=r, column=6, value=kind)
    c.font = BLUE
    if isinstance(amt, str):
        ip.cell(row=r, column=3).font = BLACK
ip['A26'] = '优先级检查'
ip['B26'] = '=IF(SUMPRODUCT((COUNTIF(E21:E25,{1,2,3,4,5})=1)*1)=5,"正确：1–5 各用一次","请把优先级设为 1–5，每个数字只用一次")'
ip['B26'].font = BOLD
dv = DataValidation(type='whole', operator='between', formula1='1', formula2='5', allow_blank=False)
dv.error = '优先级为 1 到 5 的整数'
ip.add_data_validation(dv)
dv.add('E21:E25')
dvm = DataValidation(type='whole', operator='between', formula1='1', formula2='120', allow_blank=False)
dvm.error = '目标月份为 1 到 120 的整数'
ip.add_data_validation(dvm)
dvm.add('D21:D25')
dvm.add('B12')

ip['A28'] = '按优先级排序（公式，供逐月模拟使用）'
ip['A28'].font = BOLD
for i, h in enumerate(['优先级', '目标', '金额', '目标月份', '类型', '是否买车']):
    c = ip.cell(row=29, column=1 + i, value=h)
    c.font = BOLD
    c.fill = HEAD
for k in range(1, 6):
    r = 29 + k
    ip.cell(row=r, column=1, value=k).font = BLACK
    ip.cell(row=r, column=2, value=f'=INDEX($A$21:$A$25,MATCH(A{r},$E$21:$E$25,0))')
    c = ip.cell(row=r, column=3, value=f'=INDEX($C$21:$C$25,MATCH(A{r},$E$21:$E$25,0))')
    c.number_format = USD
    ip.cell(row=r, column=4, value=f'=INDEX($D$21:$D$25,MATCH(A{r},$E$21:$E$25,0))')
    ip.cell(row=r, column=5, value=f'=INDEX($F$21:$F$25,MATCH(A{r},$E$21:$E$25,0))')
    ip.cell(row=r, column=6, value=f'=IF(B{r}="买车",1,0)')

# car plan block (rows 37-52)
ip['A37'] = '买车方案（买车模板）'
ip['A37'].font = BOLD
car_inputs = [
    (38, '付款方式', '贷款', '@', '填「贷款」或「全款」。', True),
    (39, '车价', 15000, USD, '示例数字。', True),
    (40, '首付比例', 0.2, PCT, '仅贷款时使用。', False),
    (41, '车贷年利率', 0.07, PCT, '用户实际拿到的利率；网站不提供默认值。示例数字。', True),
    (42, '车贷期数（月）', 60, '0', '36、48、60 或 72。', False),
    (43, '购车税费比例', 0.0753, '0.00%', '默认值来自假设库：Tax Foundation 2026 年中全美人口加权平均州加地方销售税率（截至 2026-07-01）。', False),
    (44, '每月持有成本', 537, USD, '默认值来自假设库：AAA 2026 年保险 $2,098/年 + 油费 17.3 美分/英里 + 保养 11.7 美分/英里，按每年 15,000 英里，不含折旧和贷款利息。', False),
    (45, '买车后停掉的每月交通费', 0, USD, '买车后不再需要的交通支出。', False),
    (46, '必要支出里的交通费（选填）', None, USD, '停掉的交通费最多是这里填的数；不填时最多是全部必要支出（规则 C-17）。', False),
]
for r, label, val, fmt, note, key in car_inputs:
    ip.cell(row=r, column=1, value=label).font = BLACK
    c = ip.cell(row=r, column=2, value=val)
    c.font = BLUE
    c.number_format = fmt
    if key:
        c.fill = YELLOW
    ip.cell(row=r, column=3, value=note).font = MUTED
dvf = DataValidation(type='list', formula1='"贷款,全款"', allow_blank=False)
ip.add_data_validation(dvf)
dvf.add('B38')
derived = [
    (47, '是否贷款', '=IF(B38="贷款",1,0)', '0', '公式'),
    (48, '首付占比（全款按 100%）', '=IF(B47=1,B40,1)', PCT, '公式'),
    (49, '买车存钱目标', '=ROUND(B39*(B48+B43),2)', USD2, '公式：车价 ×（首付占比 + 税费比例）；上方目标表的买车金额引用这里'),
    (50, '车贷本金', '=IF(B47=1,ROUND(B39*(1-B40),2),0)', USD2, '公式：车价 ×（1 − 首付比例）'),
    (51, '车贷月供', '=IF(B50>0,IF(B41=0,ROUND(B50/B42,2),ROUND(PMT(B41/12,B42,-B50),2)),0)', USD2, '公式：等额本息 PMT'),
    (52, '每月净持有成本', '=B44-MIN(B45,IF(B46="",B7,MIN(B46,B7)))', USD2, '公式：持有成本 − 停掉的交通费；停掉的交通费不超过必要支出里的交通费（规则 C-17）'),
]
for r, label, f, fmt, note in derived:
    ip.cell(row=r, column=1, value=label).font = BLACK
    c = ip.cell(row=r, column=2, value=f)
    c.font = BLACK
    c.number_format = fmt
    ip.cell(row=r, column=3, value=note).font = MUTED

ip.column_dimensions['A'].width = 22
ip.column_dimensions['B'].width = 16
ip.column_dimensions['C'].width = 14
ip.column_dimensions['D'].width = 12
ip.column_dimensions['E'].width = 18
ip['C4'].alignment = Alignment(horizontal='left')
# notes column C overlaps the goals table width; keep notes readable by not wrapping
ip.freeze_panes = 'A5'

# ---------------------------------------------------------------- 逐月模拟
ms = wb.create_sheet('逐月模拟')
ms['A1'] = '逐月模拟：与网站计算引擎相同的规则'
ms['A1'].font = TITLE
ms['A2'] = '全部为公式，不要直接修改。第 5 行是月份 0（现在）：现有存款先填安全底线，再按优先级分给目标，剩余进入长期储蓄。最右侧几列是买车、车贷和每月重算的安全底线。'
ms['A2'].font = MUTED

P = "'档案'!"
INC, GROW, ESS, DEBT, SAV = f'{P}$B$5', f'{P}$B$6', f'{P}$B$7', f'{P}$B$8', f'{P}$B$9'
PAR, PSTART, RATE, FLOOR = f'{P}$B$11', f'{P}$B$12', f'{P}$B$17', f'{P}$B$16'
CRATE = f'{P}$B$14'

base_cols = ['月份', '收入', '必要支出+最低还款', '固定承诺', '当月结余', '从应急金动用',
             '必要支出缺口', '可分配', '补应急金', '应急金（计息前）', '应急金（月末）', '目标可用']
for i, h in enumerate(base_cols):
    c = ms.cell(row=4, column=1 + i, value=h)
    c.font = BOLD
    c.fill = HEAD
    c.alignment = Alignment(wrap_text=True, vertical='center', horizontal='center')

SLOT0 = 13  # column M
SLOT_W = 8
slot_heads = ['存入', '剩余可分配', '余额（计息后）', '存够月份', '溢出转长期', '已花出', '余额（月末）', '到期从长期储蓄补差']
for k in range(5):
    c0 = SLOT0 + k * SLOT_W
    ms.cell(row=3, column=c0, value=f'=" 优先级 {k + 1}：" & {P}$B${30 + k}').font = BOLD
    for j, h in enumerate(slot_heads):
        c = ms.cell(row=4, column=c0 + j, value=h)
        c.font = BOLD
        c.fill = PatternFill('solid', fgColor=SLOTFILL[k])
        c.alignment = Alignment(wrap_text=True, vertical='center', horizontal='center')
LTC = SLOT0 + 5 * SLOT_W          # long-term
FLAGC = LTC + 1                   # floor-full flag
CARP, OWN, LIDX, OPEN, PAY, LBAL, FLR, REL, LTD, CINT, RP, CARD = (L(FLAGC + 1 + i) for i in range(12))
CARH = ['车已买（上月或更早）', '每月净持有成本', '车贷第几期', '车贷期初余额', '车贷还款', '车贷余额（月末）', '本月安全底线', '底线下降释放',
        '长期储蓄补缺口', '借款利息', '先还借款', '借款余额（月末）']
for i, h in enumerate(CARH):
    c = ms.cell(row=4, column=FLAGC + 1 + i, value=h)
    c.font = BOLD
    c.fill = PatternFill('solid', fgColor='F2F2F2')
    c.alignment = Alignment(wrap_text=True, vertical='center', horizontal='center')
CARINFO = {k: f"{P}$B${r}" for k, r in (('loan', 47), ('principal', 50), ('pmt', 51), ('own', 52), ('apr', 41), ('term', 42))}
for col, h in ((LTC, '长期储蓄（月末）'), (FLAGC, '底线已满')):
    c = ms.cell(row=4, column=col, value=h)
    c.font = BOLD
    c.fill = HEAD
    c.alignment = Alignment(wrap_text=True, vertical='center', horizontal='center')
ms.row_dimensions[4].height = 44


def col(k, j):
    """Column letter of slot k (0-based), field j."""
    return L(SLOT0 + k * SLOT_W + j)


FIRST, LAST = 5, 5 + 120
# Month 0
r = FIRST
ms.cell(row=r, column=1, value=0)
ms[f'J{r}'] = f'=MIN({SAV},{FLOOR})'
ms[f'K{r}'] = f'=J{r}'
ms[f'L{r}'] = f'={SAV}-J{r}'
for k in range(5):
    P_, R_, BA, RE, EX, SP, BE = (col(k, j) for j in range(7))
    avail = f'L{r}' if k == 0 else f'{col(k - 1, 1)}{r}'
    amt = f'{P}$C${30 + k}'
    ms[f'{P_}{r}'] = f'=MIN({avail},{amt})'
    ms[f'{R_}{r}'] = f'={avail}-{P_}{r}'
    ms[f'{BA}{r}'] = f'={P_}{r}'
    ms[f'{RE}{r}'] = '=""'
    ms[f'{EX}{r}'] = 0
    ms[f'{SP}{r}'] = False
    ms[f'{BE}{r}'] = f'={BA}{r}'
    ms[f'{col(k, 7)}{r}'] = 0
ms[f'{L(LTC)}{r}'] = f'={col(4, 1)}{r}'
ms[f'{L(FLAGC)}{r}'] = f'=IF(J{r}>={FLOOR}-0.005,1,0)'
for cc, v in ((CARP, 0), (OWN, 0), (LIDX, 0), (OPEN, 0), (PAY, 0), (LBAL, 0), (REL, 0), (LTD, 0), (CINT, 0), (RP, 0), (CARD, 0)):
    ms[f'{cc}{r}'] = v
ms[f'{FLR}{r}'] = f'={FLOOR}'

for r in range(FIRST + 1, LAST + 1):
    p = r - 1
    ms[f'A{r}'] = f'=A{p}+1'
    # Car bought in an earlier month: the car slot's "spent" flag last month (rule T-01).
    car_terms = ','.join(f"AND({P}$F${30 + k}=1,{col(k, 5)}{p})" for k in range(5))
    ms[f'{CARP}{r}'] = f'=IF(OR({car_terms}),1,0)'
    ms[f'{OWN}{r}'] = f"={CARP}{r}*{CARINFO['own']}"
    ms[f'{LIDX}{r}'] = f'=IF({CARP}{r}=1,{LIDX}{p}+1,0)'
    ms[f'{OPEN}{r}'] = f"=IF({LIDX}{r}=1,{CARINFO['principal']},{LBAL}{p})"
    ms[f'{PAY}{r}'] = (f"=IF({OPEN}{r}>0.005,IF({LIDX}{r}={CARINFO['term']},{OPEN}{r}*(1+{CARINFO['apr']}/12),"
                       f"MIN({CARINFO['pmt']},{OPEN}{r}*(1+{CARINFO['apr']}/12))),0)")
    # BUG-41: the loan is on the balance sheet from the month the car is bought.
    car_now = ','.join(f"AND({P}$F${30 + k}=1,{col(k, 5)}{r})" for k in range(5))
    ms[f'{LBAL}{r}'] = (f"=IF({CARP}{r}=1,MAX(0,{OPEN}{r}*(1+{CARINFO['apr']}/12)-{PAY}{r}),"
                        f"IF(OR({car_now}),{CARINFO['principal']},0))")
    ms[f'{FLR}{r}'] = f"=ROUND({P}$B$10*MAX(0,{ESS}+{DEBT}+{OWN}{r}+{PAY}{r}),2)"
    ms[f'{REL}{r}'] = f'=IF(AND({FLR}{r}<{FLR}{p}-0.005,K{p}>{FLR}{r}),MIN(K{p}-{FLR}{r},{FLR}{p}-{FLR}{r}),0)'
    EP = f'(K{p}-{REL}{r})'   # emergency fund after any release
    ms[f'B{r}'] = f'={INC}*(1+{GROW})^INT((A{r}-1)/12)'
    ms[f'C{r}'] = f'={ESS}+{DEBT}+{OWN}{r}+{PAY}{r}'
    ms[f'D{r}'] = f'=IF(A{r}>={PSTART},{PAR},0)'
    ms[f'E{r}'] = f'=B{r}-C{r}-D{r}'
    ms[f'F{r}'] = f'=IF(E{r}<0,MIN({EP},-E{r}),0)'
    # C-30: long-term savings cover what the emergency fund cannot.
    ms[f'{LTD}{r}'] = f'=IF(E{r}<0,MIN({L(LTC)}{p}+{REL}{r},MAX(0,-E{r}-F{r})),0)'
    ms[f'G{r}'] = f'=IF(E{r}<0,MAX(0,-E{r}-F{r}-{LTD}{r}),0)'
    # C-18: interest on last month's borrowing, then repay it first.
    ms[f'{CINT}{r}'] = f'={CARD}{p}*{CRATE}/12'
    ms[f'H{r}'] = f'=MAX(0,E{r}+F{r}+{LTD}{r})'
    ms[f'{RP}{r}'] = f'=MIN(H{r},{CARD}{p}+{CINT}{r})'
    ms[f'{CARD}{r}'] = f'=MAX(0,{CARD}{p}+{CINT}{r}+G{r}-{RP}{r})'
    ms[f'I{r}'] = f'=MIN(H{r}-{RP}{r},MAX(0,{FLR}{r}-({EP}-F{r})))'
    ms[f'J{r}'] = f'={EP}-F{r}+I{r}'
    ms[f'K{r}'] = f'=J{r}*(1+{RATE})'
    ms[f'L{r}'] = f'=H{r}-{RP}{r}-I{r}'
    excess_terms = []
    topup_terms = []
    pool0 = f'({L(LTC)}{p}+{REL}{r}-{LTD}{r}+{col(4, 1)}{r})'  # long-term savings before interest this month
    for k in range(5):
        P_, R_, BA, RE, EX, SP, BE = (col(k, j) for j in range(7))
        TU = col(k, 7)
        avail = f'L{r}' if k == 0 else f'{col(k - 1, 1)}{r}'
        amt = f'{P}$C${30 + k}'
        tgt = f'{P}$D${30 + k}'
        # C-30: whole dollars, rounded up, never more than the money left or the amount still needed.
        ms[f'{P_}{r}'] = (f'=IF(OR({RE}{p}<>"",{avail}<=0),0,'
                          f'MAX(0,MIN(ROUNDDOWN({avail}+1E-9,0),ROUNDUP(({amt}-{BE}{p})/MAX(1,{tgt}-A{r}+1)-1E-9,0),{amt}-{BE}{p})))')
        ms[f'{R_}{r}'] = f'={avail}-{P_}{r}'
        # Rule M-01: due and still short -> draw from long-term savings, higher priority first.
        pool = pool0 + ('' if not topup_terms else '-' + '-'.join(topup_terms))
        ms[f'{TU}{r}'] = (f'=IF(AND({RE}{p}="",A{r}>={tgt}),'
                          f'MAX(0,MIN({amt}-{BE}{p}-{P_}{r},{pool})),0)')
        topup_terms.append(f'{TU}{r}')
        isres = f'{P}$E${30 + k}="储备"'
        ms[f'{BA}{r}'] = f'=IF({SP}{p},IF({isres},{BE}{p}*(1+{RATE}),{BE}{p}),({BE}{p}+{P_}{r}+{TU}{r})*(1+{RATE}))'
        ms[f'{RE}{r}'] = f'=IF({RE}{p}<>"",{RE}{p},IF({BA}{r}>={amt}-0.005,A{r},""))'
        ms[f'{EX}{r}'] = (f'=IF(AND({RE}{r}<>"",NOT({SP}{p}),A{r}>={tgt}),MAX(0,{BA}{r}-{amt}),'
                          f'IF(AND({SP}{p},{isres}),MAX(0,{BA}{r}-{amt}),0))')
        ms[f'{SP}{r}'] = f'=IF({SP}{p},TRUE,AND({RE}{r}<>"",A{r}>={tgt}))'
        ms[f'{BE}{r}'] = f'=IF({SP}{r},IF({isres},MIN({BA}{r},{amt}),0),{BA}{r})'
        excess_terms.append(f'{EX}{r}')
    ms[f'{L(LTC)}{r}'] = (f'=({L(LTC)}{p}+{REL}{r}-{LTD}{r}+{col(4, 1)}{r}-' + '-'.join(topup_terms) +
                           f')*(1+{RATE})+' + '+'.join(excess_terms))
    ms[f'{L(FLAGC)}{r}'] = f'=IF(K{r}>={FLR}{r}-0.005,1,0)'   # after this month's interest (BUG-36)

money_cols = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L']
for r in range(FIRST, LAST + 1):
    for c in money_cols:
        ms[f'{c}{r}'].number_format = USD
    for k in range(5):
        for j in (0, 1, 2, 4, 6, 7):
            ms[f'{col(k, j)}{r}'].number_format = USD
    ms[f'{L(LTC)}{r}'].number_format = USD
    for cc in (OWN, OPEN, PAY, LBAL, FLR, REL, LTD, CINT, RP, CARD):
        ms[f'{cc}{r}'].number_format = USD2
    for cc in range(1, FLAGC + 13):
        cell = ms.cell(row=r, column=cc)
        if cell.font != GREEN:
            cell.font = BLACK
ms.column_dimensions['A'].width = 7
for cc in range(2, FLAGC + 13):
    ms.column_dimensions[L(cc)].width = 12
ms.freeze_panes = 'B5'

# ---------------------------------------------------------------- 结果核对
rs = wb.create_sheet('结果核对')
rs['A1'] = '结果核对：Excel 与网站'
rs['A1'].font = TITLE
rs['A2'] = '「网站结果」是网站计算引擎在默认案例下的输出（固定数字）。只有当「档案」保持默认数字和默认优先级时，核对才有意义。'
rs['A2'].font = MUTED
rs['A2'].alignment = WRAP
rs.merge_cells('A2:H2')
rs.row_dimensions[2].height = 32

heads = ['优先级', '目标', '目标月份', 'Excel：存够月份', 'Excel：状态', '网站：存够月份', '核对']
for i, h in enumerate(heads):
    c = rs.cell(row=4, column=1 + i, value=h)
    c.font = BOLD
    c.fill = HEAD
web = {'旅行': 12, '父母医疗备用金': 24, '买车': 30, '读研基金': 39, '购房首付': 91}
WEB0 = 23  # web reference table position
for k in range(5):
    r = 5 + k
    re_col = col(k, 3)
    rs.cell(row=r, column=1, value=k + 1)
    rs.cell(row=r, column=2, value=f"='档案'!B{30 + k}").font = GREEN
    rs.cell(row=r, column=3, value=f"='档案'!D{30 + k}").font = GREEN
    rs.cell(row=r, column=4, value=f"='逐月模拟'!{re_col}{LAST}").font = GREEN
    rs.cell(row=r, column=5, value=f'=IF(D{r}="","规划期内无法实现",IF(D{r}<=C{r},"按时","推迟 "&(D{r}-C{r})&" 个月"))')
    rs.cell(row=r, column=6, value=f'=INDEX($B${WEB0 + 1}:$B${WEB0 + 5},MATCH(B{r},$A${WEB0 + 1}:$A${WEB0 + 5},0))')
    rs.cell(row=r, column=7, value=f'=IF(D{r}=F{r},"一致","不一致")').font = BOLD

rs['A11'] = '汇总'
rs['A11'].font = BOLD
for i, h in enumerate(['指标', 'Excel', '网站', '核对']):
    c = rs.cell(row=12, column=1 + i, value=h)
    c.font = BOLD
    c.fill = HEAD
summary = [
    ('起始安全底线', "='档案'!B16", 10050, USD),
    ('安全底线存满的月份', f"=IFERROR(INDEX('逐月模拟'!A{FIRST}:A{LAST},MATCH(1,'逐月模拟'!{L(FLAGC)}{FIRST}:{L(FLAGC)}{LAST},0)),\"未存满\")", 3, '0'),
    ('第 120 个月末的长期储蓄', f"='逐月模拟'!{L(LTC)}{LAST}", 20822.59, USD2),
    ('必要支出缺口合计', f"=SUM('逐月模拟'!G{FIRST + 1}:G{LAST})", 0, USD),
    ('第 120 个月的安全底线', f"='逐月模拟'!{FLR}{LAST}", 11661, USD2),
    ('车贷月供', "='档案'!B51", 237.61, USD2),
    ('车贷总利息', f"=IF(MAX('逐月模拟'!{CARP}{FIRST}:{CARP}{LAST})=1,SUM('逐月模拟'!{PAY}{FIRST + 1}:{PAY}{LAST})-('档案'!B50-'逐月模拟'!{LBAL}{LAST}),0)", 2256.91, USD2),
    ('借款利息合计', f"=SUM('逐月模拟'!{CINT}{FIRST + 1}:{CINT}{LAST})", 0, USD2),
    ('第 120 个月的车贷余额', f"='逐月模拟'!{LBAL}{LAST}", 0, USD2),
]
for i, (label, f, webv, fmt) in enumerate(summary):
    r = 13 + i
    rs.cell(row=r, column=1, value=label)
    c = rs.cell(row=r, column=2, value=f)
    c.font = GREEN
    c.number_format = fmt
    c = rs.cell(row=r, column=3, value=webv)
    c.font = BLUE
    c.number_format = fmt
    rs.cell(row=r, column=4, value=f'=IF(AND(ISNUMBER(B{r}),ISNUMBER(C{r})),IF(ABS(B{r}-C{r})<0.02,"一致","不一致"),IF(B{r}&""=C{r}&"","一致","不一致"))').font = BOLD

rs.cell(row=WEB0 - 1, column=1, value='网站结果（默认案例，均衡排序）').font = BOLD
for i, h in enumerate(['目标', '存够月份']):
    c = rs.cell(row=WEB0, column=1 + i, value=h)
    c.font = BOLD
    c.fill = HEAD
for i, (name, m) in enumerate(web.items()):
    rs.cell(row=WEB0 + 1 + i, column=1, value=name)
    c = rs.cell(row=WEB0 + 1 + i, column=2, value=m)
    c.font = BLUE
rs.cell(row=WEB0 + 1, column=3).comment = Comment('来源：网站计算引擎 js/engine.js，默认基准案例（贷款买车），规划期 120 个月。', 'LCFP')

rs['A30'] = '按车价求的三档预算（网站结果，默认贷款方案）'
rs['A30'].font = BOLD
checks = [
    ('保守预算：不推迟任何其他目标', 15118, '把「档案」车价改成 15,118，其他目标的存够月份都不晚于默认；改成 15,200，至少一个目标推迟。'),
    ('取舍预算：按时买到车，其他目标可以推迟', 45009, '每一档都要求不新增缺口、不提前动用应急金。'),
    ('上限：只看买车这一个目标', 45009, '贷款时上限由每月还得起的月供决定，所以与取舍预算相同。'),
    ('最早在第几个月能按时买到（其他目标的设置不变）', 9, '把买车目标月份改成 9，买车应为「按时」；改成 8，应变为推迟。提前买车会让旅行等其他目标推迟，这一档不要求它们不变。'),
]
for i, (label, v, how) in enumerate(checks):
    r = 31 + i
    rs.cell(row=r, column=1, value=label)
    c = rs.cell(row=r, column=4, value=v)
    c.font = BLUE
    c.number_format = USD if v > 100 else '0'
    rs.cell(row=r, column=5, value=how).font = MUTED

rs.column_dimensions['A'].width = 20
rs.column_dimensions['B'].width = 16
rs.column_dimensions['C'].width = 12
rs.column_dimensions['D'].width = 16
rs.column_dimensions['E'].width = 18
rs.column_dimensions['F'].width = 16
rs.column_dimensions['G'].width = 10

# ---------------------------------------------------------------- 情景参考
sc = wb.create_sheet('情景参考')
sc['A1'] = '情景参考：五种价值排序'
sc['A1'].font = TITLE
sc['A2'] = '把某一列的优先级抄到「档案」E21:E25，即可复算该情景。安全底线永远第一，长期储蓄永远拿剩余，变的只是目标的先后。'
sc['A2'].font = MUTED
names = ['旅行', '父母医疗备用金', '买车', '读研基金', '购房首付']
orders = {
    '均衡（先到期的先存）': [1, 2, 3, 4, 5],
    '生活优先': [1, 3, 2, 4, 5],
    '家庭优先': [2, 1, 3, 4, 5],
    '发展优先': [2, 3, 4, 1, 5],
    '财富优先': [2, 3, 4, 5, 1],
}
results = {
    '均衡（先到期的先存）': [12, 24, 30, 39, 91],
    '生活优先': [12, 24, 30, 39, 91],
    '家庭优先': [12, 24, 30, 39, 91],
    '发展优先': [12, 24, 30, 39, 91],
    '财富优先': [12, 24, 30, 91, 79],
}
sc['A4'] = '优先级（1 = 最先）'
sc['A4'].font = BOLD
for j, h in enumerate(['目标'] + list(orders)):
    c = sc.cell(row=5, column=1 + j, value=h)
    c.font = BOLD
    c.fill = HEAD
    c.alignment = Alignment(wrap_text=True)
for i, n in enumerate(names):
    sc.cell(row=6 + i, column=1, value=n)
    for j, o in enumerate(orders.values()):
        c = sc.cell(row=6 + i, column=2 + j, value=o[i])
        c.font = BLUE
sc['A12'] = '网站结果：各目标存够的月份'
sc['A12'].font = BOLD
for j, h in enumerate(['目标'] + list(results)):
    c = sc.cell(row=13, column=1 + j, value=h)
    c.font = BOLD
    c.fill = HEAD
    c.alignment = Alignment(wrap_text=True)
targets = [12, 24, 30, 36, 60]
for i, n in enumerate(names):
    sc.cell(row=14 + i, column=1, value=n)
    for j, res in enumerate(results.values()):
        c = sc.cell(row=14 + i, column=2 + j, value=res[i])
        c.font = BLUE
        if res[i] > targets[i]:
            c.fill = PatternFill('solid', fgColor='FCE4D6')
sc['A20'] = '来源：网站计算引擎 js/engine.js，默认基准案例（贷款买车，规划期 120 个月）。橙色底 = 晚于目标月份。'
sc['A20'].font = MUTED
sc.column_dimensions['A'].width = 18
for j in range(2, 7):
    sc.column_dimensions[L(j)].width = 15
sc.row_dimensions[5].height = 32
sc.row_dimensions[13].height = 32

for sheet in wb.worksheets:
    for row in sheet.iter_rows():
        for cell in row:
            if cell.value is not None and (cell.font is None or cell.font.name != FONT):
                f = cell.font
                cell.font = Font(name=FONT, bold=f.bold, italic=f.italic, color=f.color, size=f.size)

wb.save(OUT)
print('saved', OUT)
