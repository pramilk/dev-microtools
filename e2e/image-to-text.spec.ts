import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

// Tesseract runs as WebAssembly in a Web Worker, with its worker script, OCR core and language data
// served from /vendor/ — none of which jsdom can execute. This proves the whole chain works in a real
// browser under the page's real CSP, and that nothing is fetched from outside the site.

async function headersFile(): Promise<string> {
  return readFile(new URL('../public/_headers', import.meta.url), 'utf-8');
}

/**
 * The preview server doesn't apply `public/_headers`, so this page's real Content-Security-
 * Policy is read from there and added to the document response — a policy that blocks the
 * WebAssembly or the worker then fails here instead of in production.
 */
async function pageCsp(): Promise<string> {
  const block = (await headersFile()).split(/\r?\n\/image-to-text\/\r?\n/)[1] ?? '';
  const csp = /^\s+Content-Security-Policy: (.+)$/m.exec(block)?.[1];
  if (!csp) throw new Error('no Content-Security-Policy for /image-to-text/ in public/_headers');
  return csp.trim();
}

test.describe('Image to Text (OCR)', () => {
  const cspViolations: string[] = [];
  const requestedOrigins = new Set<string>();

  test.beforeEach(async ({ page }) => {
    cspViolations.length = 0;
    requestedOrigins.clear();
    const csp = await pageCsp();
    await page.route('**/image-to-text/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
    });
    page.on('request', (request) => requestedOrigins.add(new URL(request.url()).origin));
    page.on('console', (message) => {
      if (/Content Security Policy|Refused to/i.test(message.text())) cspViolations.push(message.text());
    });
  });

  test.afterEach(() => {
    expect(cspViolations).toEqual([]);
  });

  test('is allowed to start its worker: /vendor/ files carry no CSP of their own', async () => {
    // A same-origin worker inherits its page's policy only if its own response has no CSP header,
    // which the preview server cannot show — so check the rule that guarantees it in production.
    const headers = await headersFile();
    expect(headers).toMatch(/^\/vendor\/\*\r?\n\s+! Content-Security-Policy/m);
  });

  test('reads the example image with the real engine, and contacts no one else', async ({ page }) => {
    test.setTimeout(180_000);
    await gotoTool(page, 'image-to-text');
    const tool = widget(page);
    const output = tool.locator('pre.output');

    // Empty state.
    await expect(tool.getByRole('button', { name: /extract text/i })).toBeDisabled();
    await expect(output).toHaveClass(/output--empty/);

    // Loading the example draws an image; extracting runs the real WebAssembly OCR in the worker.
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByAltText(/the image to read/i)).toBeVisible();
    await tool.getByRole('button', { name: /extract text/i }).click();
    await expect(output).toContainText('Invoice', { timeout: 150_000 });

    const text = (await output.textContent()) ?? '';
    expect(text).toMatch(/Invoice\s*#?\s*1042/);
    expect(text).toMatch(/2026-03-04/);
    expect(text).toMatch(/129\.50/);
    await expect(tool.getByText(/% confidence/)).toBeVisible();

    // Copy puts the text on the clipboard.
    await expectCopies(page, tool.getByRole('button', { name: 'Copy', exact: true }), /Invoice/);

    // Privacy: every request went to this site, never to a CDN.
    const origin = new URL(page.url()).origin;
    expect([...requestedOrigins].filter((o) => o !== origin && !o.startsWith('data:') && !o.startsWith('blob:'))).toEqual([]);

    // Clear removes the image and the result.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(tool.getByAltText(/the image to read/i)).toHaveCount(0);
    await expect(output).toHaveClass(/output--empty/);
  });

  test('turns away a file that is not an image', async ({ page }) => {
    await gotoTool(page, 'image-to-text');
    const tool = widget(page);

    await tool.locator('input[type="file"]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });

    await expect(tool.getByRole('alert')).toContainText(/look like an image/i);
    await expect(tool.getByRole('button', { name: /extract text/i })).toBeDisabled();
  });
});
