import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { test, expect } from '@playwright/test';
import { gotoTool, widget } from './support/toolPage';
import { applyPageCsp } from './support/pageCsp';

// pdf.js (text, fonts and pictures, in the browser) and the .docx writer only meet in a real browser.
test.describe('PDF to Word', () => {
  const violations: string[] = [];
  test.beforeEach(async ({ page }) => {
    violations.length = 0;
    await applyPageCsp(page, 'pdf-to-word', violations);
  });
  test.afterEach(() => expect(violations).toEqual([]));

  test('editable mode keeps bold and italic, column order, the picture and the table', async ({ page }) => {
    test.setTimeout(90_000);
    await gotoTool(page, 'pdf-to-word');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    const result = tool.getByTestId('p2w-result');
    await expect(result).toBeVisible({ timeout: 60_000 });
    await expect(result).toContainText(/3 pages read/);
    await expect(result).toContainText(/1 table/);
    await expect(result).toContainText(/1 picture/);
    await expect(result).toContainText(/bold, italic or underline kept/);
    await expect(tool.getByTestId('p2w-fonts')).toBeVisible();
    // Same as PDF is the default; this test is about the editable layout.
    await tool.getByRole('button', { name: /^editable$/i }).click();

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download sample-layout\.docx/i }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('sample-layout.docx');
    const parts = unzipSync(new Uint8Array(await readFile(await file.path())));
    const xml = strFromU8(parts['word/document.xml'] ?? new Uint8Array());

    expect(xml).toContain('<w:b/>');
    expect(xml).toContain('<w:i/>');
    expect(xml).toContain('<w:tbl>');
    expect(xml).toContain('<wp:inline');
    expect(Object.keys(parts)).toContain('word/media/image1.png');
    expect(parts['word/media/image1.png']?.slice(0, 4)).toEqual(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));

    // The left column is read to its end before the right column starts.
    expect(xml.indexOf('both columns by the program')).toBeGreaterThan(-1);
    expect(xml.indexOf('both columns by the program')).toBeLessThan(xml.indexOf('The right column holds'));
    // The picture sits between the columns and the caption.
    expect(xml.indexOf('put back in order')).toBeLessThan(xml.indexOf('<wp:inline'));
    expect(xml.indexOf('<wp:inline')).toBeLessThan(xml.indexOf('Figure 1 shows'));
  });

  test('fixed-layout mode puts every line at its place and anchors the picture', async ({ page }) => {
    test.setTimeout(90_000);
    await gotoTool(page, 'pdf-to-word');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('p2w-result')).toBeVisible({ timeout: 60_000 });
    // Same as PDF is the default layout.
    await expect(tool.getByRole('button', { name: /same as pdf/i })).toHaveAttribute('aria-pressed', 'true');

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download sample-layout\.docx/i }).click();
    const parts = unzipSync(new Uint8Array(await readFile(await (await download).path())));
    const xml = strFromU8(parts['word/document.xml'] ?? new Uint8Array());
    expect(xml).toContain('<w:framePr');
    expect(xml).toContain('<wp:anchor');
    expect(xml.match(/<w:sectPr>/g)?.length).toBe(3);
    expect(xml).toContain('Layout Sample');
  });

  test('shows the original PDF beside a preview of the Word file', async ({ page }) => {
    test.setTimeout(90_000);
    await gotoTool(page, 'pdf-to-word');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('p2w-result')).toBeVisible({ timeout: 60_000 });
    await tool.getByTestId('pdf-compare').locator('summary').click();
    await expect(tool.locator('iframe[title="Original PDF"]')).toBeVisible();
    await expect(tool.locator('.cmp-page')).toHaveCount(3);
    await expect(tool.getByTestId('pdf-compare-result')).toContainText('Layout Sample');
    await tool.getByRole('button', { name: /^editable$/i }).click();
    await expect(tool.locator('.cmp-flow')).toContainText('Layout Sample');
  });

  test('can leave the picture out', async ({ page }) => {
    test.setTimeout(90_000);
    await gotoTool(page, 'pdf-to-word');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('p2w-result')).toBeVisible({ timeout: 60_000 });
    await tool.getByLabel(/include logos, diagrams and drawings/i).uncheck();
    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download sample-layout\.docx/i }).click();
    const parts = unzipSync(new Uint8Array(await readFile(await (await download).path())));
    expect(Object.keys(parts).some((name) => name.startsWith('word/media/'))).toBe(false);
  });

  test('rejects a file that is not a PDF with a visible error', async ({ page }) => {
    await gotoTool(page, 'pdf-to-word');
    const tool = widget(page);
    await tool.getByLabel(/choose a pdf to convert/i).setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not really a pdf') });
    await expect(tool.getByRole('alert')).toContainText(/couldn’t be read as a PDF/, { timeout: 15_000 });
  });
});
