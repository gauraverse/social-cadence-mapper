"""Opens the workbook the dashboard test exported and checks it the way a reader would."""
import sys
from openpyxl import load_workbook

wb = load_workbook(sys.argv[1])
assert wb.sheetnames == ['Summary', 'Posts per day', 'Posts', 'Notes', 'About'], wb.sheetnames
s = wb['Summary']
hdr = [c.value for c in s[1]]
assert hdr[:4] == ['Platform', 'Account', 'Followers', 'Posts in window'], hdr
rows = {r[0]: r for r in s.iter_rows(min_row=2, values_only=True)}
assert rows['Facebook'][3] == 4 and rows['LinkedIn'][3] == 2, rows
assert abs(rows['Facebook'][hdr.index('Engagement rate')] - 0.05) < 1e-9
assert s.freeze_panes == 'A2' and s.auto_filter.ref.startswith('A1:')
assert s.cell(2, hdr.index('Engagement rate') + 1).number_format == '0.00%'
last = s.cell(2, hdr.index('Last post') + 1)
assert last.is_date and last.number_format == 'yyyy-mm-dd hh:mm', (last.value, last.number_format)
d = wb['Posts per day']
dh = [c.value for c in d[1]]
assert dh == ['Date', 'Facebook', 'LinkedIn', 'Total'], dh
vals = list(d.iter_rows(min_row=2, max_row=d.max_row - 2, values_only=True))  # last two rows: blank + signature
assert len(vals) == 31 and vals[-1][0] == 'Total' and vals[-1][3] == 6, vals[-1]
assert d.cell(2, 1).is_date
p = wb['Posts']
ph = [c.value for c in p[1]]
assert 'Counted' in ph and 'Not counted because' in ph and 'Link' in ph
counted = [r[ph.index('Counted')] for r in p.iter_rows(min_row=2, values_only=True)]
assert counted.count('yes') == 6, counted
link_cell = p.cell(2, ph.index('Link') + 1)
assert link_cell.hyperlink is None or link_cell.hyperlink.target.startswith('http')
a = wb['About']
assert 'Acme Org' in str(a['A1'].value)
# Signature, as in the Google Maps Review Scraper: blank row, then one merged, linked, italic orange line
SIG = 'Made with ♥ by Gaurav  ·  tools.gauraverse.com — Quiet utilities for loud problems'
for ws in wb.worksheets:
    last = ws.max_row
    c = ws.cell(last, 1)
    assert c.value == SIG, (ws.title, c.value)
    assert all(v is None for v in next(ws.iter_rows(min_row=last - 1, max_row=last - 1, values_only=True))), ws.title
    assert c.hyperlink is not None and c.hyperlink.target == 'https://tools.gauraverse.com/', ws.title
    assert c.font.i and c.font.sz == 9 and c.font.color.rgb == 'FFEC612A', (ws.title, c.font)
    merged = [str(r) for r in ws.merged_cells.ranges]
    assert merged == [f'A{last}:{ws.cell(1, ws.max_column).column_letter}{last}'], (ws.title, merged)
    if ws.auto_filter.ref:
        assert int(ws.auto_filter.ref.split(':')[1].lstrip('ABCDEFGHIJKLMNOPQRSTUVWXYZ')) < last - 1, (ws.title, ws.auto_filter.ref)
assert wb.properties.creator == 'Gaurav · tools.gauraverse.com', wb.properties.creator
print('OK')
