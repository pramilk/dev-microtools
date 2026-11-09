import { test, expect } from '@playwright/test';
import { zipSync, strToU8 } from 'fflate';
import { gotoTool, widget, expectCopies } from './support/toolPage';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL_NS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** A minimal but real .xlsx: two sheets, shared strings, a number and a boolean. */
function buildWorkbook(): Buffer {
  const strings = ['item', 'qty', 'Widget', 'Gadget'];
  const zipped = zipSync({
    '[Content_Types].xml': strToU8(
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`
    ),
    '_rels/.rels': strToU8(
      `${XML}<Relationships ${REL_NS}><Relationship Id="rId1" Type="${DOC_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
    'xl/workbook.xml': strToU8(
      `${XML}<workbook ${NS} xmlns:r="${DOC_REL}"><sheets><sheet name="Stock" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>`
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `${XML}<Relationships ${REL_NS}><Relationship Id="rId1" Type="${DOC_REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${DOC_REL}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${DOC_REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`
    ),
    'xl/sharedStrings.xml': strToU8(
      `${XML}<sst ${NS} count="4" uniqueCount="4">${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `${XML}<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>5</v></c></row><row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>12</v></c></row></sheetData></worksheet>`
    ),
    'xl/worksheets/sheet2.xml': strToU8(
      `${XML}<worksheet ${NS}><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>`
    ),
  });
  return Buffer.from(zipped);
}

test.describe('CSV & Excel Viewer', () => {
  test('shows pasted CSV, searches, sorts, copies and clears', async ({ page }) => {
    await gotoTool(page, 'csv-excel-viewer');
    const tool = widget(page);
    const paste = tool.getByLabel(/paste csv/i);

    // Empty state.
    await expect(tool.getByRole('table')).toHaveCount(0);

    // Pasting produces a table — the assertion that the island is really live.
    await paste.fill('name,qty\nbanana,10\napple,9\ncherry,100');
    await expect(tool.getByRole('columnheader', { name: 'name' })).toBeVisible();
    await expect(tool.getByRole('cell', { name: 'banana' })).toBeVisible();

    // Sorting treats numbers as numbers: 9, 10, 100.
    await tool.getByRole('button', { name: /^qty/ }).click();
    await expect(tool.locator('tbody tr td:nth-child(3)')).toHaveText(['9', '10', '100']);

    // Search filters rows.
    await tool.getByLabel(/search rows/i).fill('app');
    await expect(tool.locator('tbody tr')).toHaveCount(1);
    await tool.getByLabel(/search rows/i).fill('zzz');
    await expect(tool.getByText(/no rows match/i)).toBeVisible();
    await tool.getByLabel(/search rows/i).fill('');

    // Copy puts the current view on the clipboard as CSV.
    await expectCopies(page, tool.getByRole('button', { name: /copy csv/i }), /name,qty\s+apple,9\s+banana,10\s+cherry,100/);

    // Clear removes the table again.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(paste).toHaveValue('');
    await expect(tool.getByRole('table')).toHaveCount(0);
  });

  test('loads the example and keeps a quoted comma in one cell', async ({ page }) => {
    await gotoTool(page, 'csv-excel-viewer');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();

    await expect(tool.getByRole('cell', { name: 'Austin, TX' })).toBeVisible();
    await expect(tool.getByText(/5 columns · 4 rows/)).toBeVisible();
  });

  test('opens a real .xlsx workbook and switches sheets', async ({ page }) => {
    await gotoTool(page, 'csv-excel-viewer');
    const tool = widget(page);

    await tool.locator('input[type="file"]').setInputFiles({
      name: 'stock.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: buildWorkbook(),
    });

    await expect(tool.getByRole('cell', { name: 'Widget' })).toBeVisible();
    await expect(tool.getByRole('cell', { name: '12' })).toBeVisible();

    await tool.getByRole('button', { name: 'Notes', exact: true }).click();
    // The Notes sheet has a single row, which is read as the header, so there are no body rows.
    await expect(tool.getByRole('columnheader', { name: '7', exact: true })).toBeVisible();
    await expect(tool.getByText(/header but no rows/i)).toBeVisible();

    // Without a header row the same cell becomes data.
    await tool.getByLabel(/first row is a header/i).uncheck();
    await expect(tool.getByRole('cell', { name: '7', exact: true })).toBeVisible();
  });

  test('explains why a legacy .xls file cannot be opened', async ({ page }) => {
    await gotoTool(page, 'csv-excel-viewer');
    const tool = widget(page);

    await tool.locator('input[type="file"]').setInputFiles({
      name: 'old.xls',
      mimeType: 'application/vnd.ms-excel',
      buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4]),
    });

    const alert = tool.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/\.xls/);
    await expect(tool.getByRole('table')).toHaveCount(0);
  });
});
