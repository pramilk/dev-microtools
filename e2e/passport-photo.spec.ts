import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// The preview server does not apply public/_headers, so the live policy is added to the page here.
const headers = readFileSync('public/_headers', 'utf8');
const policy = headers.slice(headers.search(/^\/passport-photo-maker\/$/m)).match(/Content-Security-Policy: (default-src.*)/)?.[1]?.trim() ?? '';

// The only end-to-end proof that the face model and its WebAssembly runtime load from the built site.
test.describe('Passport & Visa Photo Maker', () => {
  test('finds the face in the example, checks it, downloads a digital copy and calls nowhere else', async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? 'http://localhost:4331').origin;
    const foreign: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (url.startsWith('http') && !url.startsWith(origin) && !url.includes('cloudflareinsights') && !url.includes('google')) foreign.push(url);
      // Anything to Google would mean the face library is reporting usage.
      if (url.startsWith('http') && /googleapis|google-analytics|play\.google/.test(url)) foreign.push(url);
    });
    expect(policy).toContain("connect-src 'self';");
    await page.route('**/passport-photo-maker/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
    });
    await page.goto('/passport-photo-maker/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /load example/i }).click();
    const checks = page.getByRole('region', { name: 'Photo checks' });
    await expect(checks).toContainText('Eyes open', { timeout: 60_000 });
    await expect(checks).not.toContainText('No face was found');
    await page.getByLabel('Country and document').selectOption('in-passport');
    await page.getByLabel('Background', { exact: true }).selectOption('white');
    await expect(page.getByText('Changing the background…')).toBeHidden({ timeout: 60_000 });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download digital copy' }).click();
    expect((await download).suggestedFilename()).toBe('in-passport-digital-630x810.jpg');
    await expect(page.getByText(/Saved 630 × 810 px/)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(foreign).toEqual([]);
  });
});
