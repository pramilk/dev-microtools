import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

/**
 * The preview server doesn't apply `public/_headers`, so a tool page's real Content-Security-Policy
 * is read from there and added to the document response. This makes the spec fail if the policy
 * would block the page's WebAssembly, workers or blob: previews in production.
 */
export async function applyPageCsp(page: Page, slug: string, violations: string[]): Promise<void> {
  const headers = await readFile(new URL('../../public/_headers', import.meta.url), 'utf-8');
  const block = headers.split(new RegExp(`\\r?\\n/${slug}/\\r?\\n`))[1] ?? '';
  const csp = /^\s+Content-Security-Policy: (.+)$/m.exec(block)?.[1];
  if (!csp) throw new Error(`no Content-Security-Policy for /${slug}/ in public/_headers`);
  await page.route(`**/${slug}/`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp.trim() } });
  });
  page.on('console', (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) violations.push(message.text());
  });
}
