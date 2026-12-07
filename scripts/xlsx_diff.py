"""Rebuilds the Excel model from build_xlsx_v06.py and compares it, cell by
cell (formulas and constants), with the workbook kept in docs/. Prints the
number of differing cells per sheet; 0 everywhere means the workbook in
docs/ is exactly what the script produces.  Run: python3 scripts/xlsx_diff.py"""
import runpy, sys
from pathlib import Path
from openpyxl import load_workbook

here = Path(__file__).resolve().parent
kept = here.parent / 'docs' / '23岁毕业生基准案例 V0.6.xlsx'
built = Path(runpy.run_path(str(here / 'build_xlsx_v06.py'))['OUT'])
a, b = load_workbook(kept), load_workbook(built)
total = 0
for name in a.sheetnames:
    if name not in b.sheetnames:
        print(name, 'missing from the rebuilt workbook'); total += 1; continue
    x, y = a[name], b[name]
    rows, cols = max(x.max_row, y.max_row), max(x.max_column, y.max_column)
    n = sum(1 for r in range(1, rows + 1) for c in range(1, cols + 1) if x.cell(r, c).value != y.cell(r, c).value)
    print(f'{name}: {n} differing cells')
    total += n
sys.exit(1 if total else 0)
