import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { test, expect } from '@playwright/test';
import { gotoTool, widget } from './support/toolPage';
import { applyPageCsp } from './support/pageCsp';

// The point of this tool is that redacted text is really gone. This runs the real pdf.js rendering,
// the real pdf-lib assembly and the tool's own re-read of the output, under the page's real CSP.
test.describe('Redact PDF', () => {
  const violations: string[] = [];
  test.beforeEach(async ({ page }) => {
    violations.length = 0;
    await applyPageCsp(page, 'redact-pdf', violations);
  });
  test.afterEach(() => expect(violations).toEqual([]));

  test('finds the emails in the example, redacts them, and the output has no selectable text left', async ({ page }) => {
    test.setTimeout(120_000);
    await gotoTool(page, 'redact-pdf');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('rdt-note')).toContainText(/Added 2 boxes on 2 pages/, { timeout: 60_000 });
    await expect(tool.getByTestId('rdt-box')).toHaveCount(1);
    await expect(tool.getByRole('img', { name: /Page 1/ })).toBeVisible();

    // The box sits over the email address: it is on the "Email:" line, in the right half of the line.
    const box = await tool.getByTestId('rdt-box').boundingBox();
    const stage = await tool.getByTestId('rdt-stage').boundingBox();
    if (!box || !stage) throw new Error('missing geometry');
    expect((box.y - stage.y) / stage.height).toBeGreaterThan(0.1);
    expect((box.y - stage.y) / stage.height).toBeLessThan(0.2);
    expect(box.width / stage.width).toBeGreaterThan(0.2);

    await tool.getByRole('button', { name: /redact and download/i }).click();
    const result = tool.getByTestId('rdt-result');
    await expect(result).toBeVisible({ timeout: 90_000 });
    await expect(result).toContainText(/Checked: those pages now have no selectable text/);

    const download = page.waitForEvent('download');
    await result.getByRole('button', { name: /download employee-record-redacted\.pdf/i }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('employee-record-redacted.pdf');
    const out = await PDFDocument.load(await readFile(await file.path()), { updateMetadata: false });
    expect(out.getPageCount()).toBe(2);
    expect(out.getAuthor()).toBeUndefined();
    expect(out.getTitle()).toBeUndefined();
  });

  test('draws a box by dragging and removes it again', async ({ page }) => {
    await gotoTool(page, 'redact-pdf');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('rdt-note')).toBeVisible({ timeout: 60_000 });
    await tool.getByRole('button', { name: /clear this page/i }).click();
    await expect(tool.getByTestId('rdt-box')).toHaveCount(0);

    await tool.getByTestId('rdt-stage').scrollIntoViewIfNeeded();
    const stage = await tool.getByTestId('rdt-stage').boundingBox();
    if (!stage) throw new Error('no stage');
    await page.mouse.move(stage.x + stage.width * 0.2, stage.y + stage.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width * 0.6, stage.y + stage.height * 0.4, { steps: 5 });
    await page.mouse.up();
    await expect(tool.getByTestId('rdt-box')).toHaveCount(1);
    await tool.getByRole('button', { name: /remove this box/i }).click();
    await expect(tool.getByTestId('rdt-box')).toHaveCount(0);
  });

  test('rejects a file that is not a PDF with a visible error', async ({ page }) => {
    await gotoTool(page, 'redact-pdf');
    await widget(page).getByLabel(/choose a pdf to redact/i).setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not really a pdf') });
    await expect(widget(page).getByRole('alert')).toBeVisible({ timeout: 30_000 });
  });
});
