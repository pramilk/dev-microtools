import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { test, expect } from '@playwright/test';
import { gotoTool, widget } from './support/toolPage';
import { applyPageCsp } from './support/pageCsp';

test.describe('PDF Metadata', () => {
  const violations: string[] = [];
  test.beforeEach(async ({ page }) => {
    violations.length = 0;
    await applyPageCsp(page, 'pdf-metadata', violations);
  });
  test.afterEach(() => expect(violations).toEqual([]));

  test('shows the example’s metadata and strips it all in the worker', async ({ page }) => {
    await gotoTool(page, 'pdf-metadata');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('pmd-form')).toBeVisible({ timeout: 30_000 });
    await expect(tool.getByLabel('Author')).toHaveValue('Ada Lovelace');
    await expect(tool.getByLabel('Producer')).toHaveValue('Acme PDF Writer 4.2');

    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /remove all metadata/i }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('sample-report-clean.pdf');
    await expect(tool.getByTestId('pmd-saved')).toContainText(/XMP packet/);

    const bytes = await readFile(await file.path());
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(doc.getAuthor()).toBeUndefined();
    expect(doc.getProducer()).toBeUndefined();
    expect(Buffer.from(bytes).toString('latin1')).not.toContain('xmpmeta');
  });

  test('saves an edited title', async ({ page }) => {
    await gotoTool(page, 'pdf-metadata');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('pmd-form')).toBeVisible({ timeout: 30_000 });
    await tool.getByLabel('Title').fill('A brand new title');
    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /save edited pdf/i }).click();
    const file = await download;
    const doc = await PDFDocument.load(await readFile(await file.path()), { updateMetadata: false });
    expect(doc.getTitle()).toBe('A brand new title');
    expect(doc.getAuthor()).toBe('Ada Lovelace');
  });

  test('rejects a file that is not a PDF with a visible error', async ({ page }) => {
    await gotoTool(page, 'pdf-metadata');
    await widget(page).getByLabel(/choose a pdf to inspect/i).setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not really a pdf') });
    await expect(widget(page).getByRole('alert')).toContainText(/PDF header/, { timeout: 15_000 });
  });
});
