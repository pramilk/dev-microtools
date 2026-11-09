import { PDFDocument } from 'pdf-lib';
import { test, expect } from '@playwright/test';
import { gotoTool, widget } from './support/toolPage';
import { applyPageCsp } from './support/pageCsp';

test.describe('PDF to Text (OCR)', () => {
  const violations: string[] = [];
  test.beforeEach(async ({ page }) => {
    violations.length = 0;
    await applyPageCsp(page, 'pdf-to-text', violations);
  });
  test.afterEach(() => expect(violations).toEqual([]));

  test('reads the stored text of the example PDF, with no OCR offered', async ({ page }) => {
    await gotoTool(page, 'pdf-to-text');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    const result = tool.getByTestId('p2t-result');
    await expect(result).toBeVisible({ timeout: 30_000 });
    await expect(result).toContainText('--- Page 1 ---');
    await expect(result).toContainText('Quarterly Report');
    await expect(result).toContainText('Appendix');
    await expect(tool.getByRole('button', { name: /run ocr/i })).toHaveCount(0);
  });

  test('runs real OCR on a scanned (image-only) PDF in the browser, staying on the site’s own origin', async ({ page }) => {
    test.setTimeout(180_000);
    await gotoTool(page, 'pdf-to-text');
    const tool = widget(page);

    // Draw the text onto a canvas in the page, then wrap that picture in a PDF with no text layer.
    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 900;
      canvas.height = 400;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no canvas');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 900, 400);
      context.fillStyle = '#111';
      context.font = '600 56px Arial, Helvetica, sans-serif';
      context.textBaseline = 'top';
      ['Invoice #1042', 'Date: 2026-03-04', 'Total due: $129.50'].forEach((line, i) => context.fillText(line, 50, 50 + i * 90));
      return canvas.toDataURL('image/png');
    });
    const doc = await PDFDocument.create();
    const image = await doc.embedPng(Buffer.from(dataUrl.split(',')[1] ?? '', 'base64'));
    const pdfPage = doc.addPage([450, 200]);
    pdfPage.drawImage(image, { x: 0, y: 0, width: 450, height: 200 });
    const buffer = Buffer.from(await doc.save());

    const foreign: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== new URL(page.url()).origin) foreign.push(request.url());
    });

    await tool.getByLabel(/choose a pdf to extract text from/i).setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer });
    await expect(tool.getByText(/1 page has no selectable text/i)).toBeVisible({ timeout: 30_000 });
    await tool.getByRole('button', { name: /run ocr on 1 page/i }).click();
    const output = tool.getByTestId('p2t-result').locator('pre');
    await expect(output).toContainText('Invoice', { timeout: 150_000 });
    await expect(output).toContainText('2026-03-04');
    await expect(output).toContainText('129.50');
    await expect(tool.getByTestId('p2t-confidence')).toBeVisible();
    expect(foreign).toEqual([]);
  });
});
