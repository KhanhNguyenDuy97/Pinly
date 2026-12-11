"""Generate standards-based XLSX fixtures without a third-party spreadsheet dependency."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'app/src/androidTest/assets'
ASSETS.mkdir(parents=True, exist_ok=True)
def workbook(path, rows, *, shared=None, target='worksheets/locations.xml', sheet_xml=None):
    with ZipFile(path, 'w', ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/locations.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
        z.writestr('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr('xl/workbook.xml', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Địa điểm" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="{escape(target)}"/></Relationships>')
        if shared:
            z.writestr('xl/sharedStrings.xml', '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+shared+'</sst>')
        if sheet_xml is None:
            body=[]
            for i, row in enumerate(rows, 1):
                cells=[]
                for col, value in enumerate(row):
                    ref=chr(65+col)+str(i)
                    if value is None: continue
                    if isinstance(value,(int,float)): cells.append(f'<c r="{ref}"><v>{value}</v></c>')
                    elif value.startswith('XML:'): cells.append(f'<c r="{ref}"'+value[4:]+'</c>')
                    else: cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{escape(value)}</t></is></c>')
                body.append(f'<row r="{i}">'+''.join(cells)+'</row>')
            sheet_xml='<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+''.join(body)+'</sheetData></worksheet>'
        z.writestr('xl/worksheets/locations.xml', sheet_xml)

workbook(ROOT/'docs/Pinly-dia-diem-mau.xlsx', [
    ['Tên','X','Y'],['Hồ Hoàn Kiếm',105.8522,21.0287],['Biển Mỹ Khê',108.2498,16.0544],['Phố đi bộ Nguyễn Huệ',106.7035,10.7743]])
workbook(ASSETS/'inline.xlsx', [['Tên','X','Y'],['Hà Nội',105.8522,21.0287],[],['Đà Nẵng','108,2498','16,0544'],['Lỗi',None,91],['Công thức','XML:><f>100+5</f><v>105</v>',21]])
workbook(ASSETS/'shared.xlsx', [['XML: t="s"><v>0</v>','X','Y'],['XML: t="s"><v>1</v>',106.7009,10.7769]], shared='<si><t>Tên</t></si><si><r><t>Hồ </t></r><r><t>Gươm</t></r></si>')
workbook(ASSETS/'too-many.xlsx', [['Tên','X','Y']]+[['Nơi '+str(i),106,10] for i in range(5001)])
workbook(ASSETS/'traversal.xlsx', [['Tên','X','Y']], target='../outside.xml')
workbook(ASSETS/'doctype.xlsx', [], sheet_xml='<!DOCTYPE worksheet [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c></row></sheetData></worksheet>')
with ZipFile(ASSETS/'expanded.xlsx','w',ZIP_DEFLATED) as z:
    z.writestr('padding.bin', b'0'*(12*1024*1024+1))
workbook(ASSETS/'shared-expanded.xlsx', [['XML: t="s"><v>0</v>',106,10]]*5000, shared='<si><t>'+('x'*250)+'</t></si>')
print('Created Excel template and parser fixtures.')
