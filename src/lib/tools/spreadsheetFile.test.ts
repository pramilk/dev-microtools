import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { readWorkbook, detectFileKind, cellToString, MAX_WORKBOOK_BYTES } from './spreadsheetFile';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL_NS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Builds a real, minimal .xlsx (a zip of OOXML parts) with the given sheets. */
function buildXlsx(sheets: { name: string; xml: string }[], sharedStrings: string[] = []): ArrayBuffer {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`
    ),
    '_rels/.rels': strToU8(
      `${XML}<Relationships ${REL_NS}><Relationship Id="rId1" Type="${DOC_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
    'xl/workbook.xml': strToU8(
      `${XML}<workbook ${NS} xmlns:r="${DOC_REL}"><sheets>${sheets
        .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets></workbook>`
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `${XML}<Relationships ${REL_NS}>${sheets
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${DOC_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join('')}<Relationship Id="rId99" Type="${DOC_REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`
    ),
    'xl/sharedStrings.xml': strToU8(
      `${XML}<sst ${NS} count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings
        .map((s) => `<si><t>${s}</t></si>`)
        .join('')}</sst>`
    ),
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`${XML}<worksheet ${NS}><sheetData>${s.xml}</sheetData></worksheet>`);
  });
  const zipped = zipSync(files);
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('readWorkbook', () => {
  it('reads sheets, shared strings, numbers and booleans', async () => {
    const buffer = buildXlsx(
      [
        {
          name: 'Data',
          xml:
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
            '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>5</v></c></row>' +
            '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" t="b"><v>1</v></c></row>',
        },
        { name: 'Second', xml: '<row r="1"><c r="A1"><v>42.5</v></c></row>' },
      ],
      ['item', 'qty', 'Widget', 'Café 日本']
    );

    const result = await readWorkbook(buffer);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sheets.map((s) => s.name)).toEqual(['Data', 'Second']);
    expect(result.value.sheets[0]?.rows).toEqual([
      ['item', 'qty'],
      ['Widget', '5'],
      ['Café 日本', 'TRUE'],
    ]);
    expect(result.value.sheets[1]?.rows).toEqual([['42.5']]);
  });

  it('rejects a file that is not a workbook, with an actionable message', async () => {
    const result = await readWorkbook(new TextEncoder().encode('not a zip at all').buffer as ArrayBuffer);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/could not read this workbook.*\.xlsx/i);
  });

  it('rejects an empty file and an oversized one', async () => {
    expect((await readWorkbook(new ArrayBuffer(0))).ok).toBe(false);
    const big = await readWorkbook({ byteLength: MAX_WORKBOOK_BYTES + 1 } as ArrayBuffer);
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.error).toMatch(/limit/i);
  });
});

describe('detectFileKind', () => {
  const bytes = (...values: number[]) => new Uint8Array(values);

  it('identifies a zip as xlsx and the OLE container as legacy xls, whatever the name', () => {
    expect(detectFileKind('data.csv', bytes(0x50, 0x4b, 3, 4))).toBe('xlsx');
    expect(detectFileKind('book.xlsx', bytes(0xd0, 0xcf, 0x11, 0xe0))).toBe('xls');
  });

  it('treats csv-like names and plain content as text', () => {
    expect(detectFileKind('a.csv', bytes(0x61, 0x2c))).toBe('text');
    expect(detectFileKind('a.TSV', bytes(0x61))).toBe('text');
    expect(detectFileKind('noextension', bytes(0x61, 0x62))).toBe('text');
  });

  it('refuses binary files and fake workbooks', () => {
    expect(detectFileKind('noextension', bytes(0x61, 0x00, 0x62))).toBe('unknown');
    expect(detectFileKind('fake.xlsx', bytes(0x61, 0x62))).toBe('unknown');
    expect(detectFileKind('old.xls', bytes(0x61, 0x62))).toBe('unknown');
  });
});

describe('cellToString', () => {
  it('formats every cell type', () => {
    expect(cellToString(null)).toBe('');
    expect(cellToString(undefined)).toBe('');
    expect(cellToString('x')).toBe('x');
    expect(cellToString(0)).toBe('0');
    expect(cellToString(1234567.89)).toBe('1234567.89');
    expect(cellToString(true)).toBe('TRUE');
    expect(cellToString(false)).toBe('FALSE');
  });

  it('formats dates as ISO, dropping a midnight time', () => {
    expect(cellToString(new Date('2026-03-04T00:00:00Z'))).toBe('2026-03-04');
    expect(cellToString(new Date('2026-03-04T13:05:09Z'))).toBe('2026-03-04 13:05:09');
    expect(cellToString(new Date('invalid'))).toBe('');
  });
});
