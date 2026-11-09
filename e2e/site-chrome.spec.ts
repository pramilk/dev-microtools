import { test, expect } from '@playwright/test';
import { gotoTool } from './support/toolPage';

/*
 * The sidebar and the theme toggle are plain `<script>` tags in .astro components, not
 * islands, so `gotoTool`'s hydration check says nothing about them. Their logic is unit
 * tested (src/lib/sidebar.test.ts, src/lib/theme.test.ts); what only a real browser can
 * prove is that Astro still bundles and runs those modules on a built page at all.
 */

const sidebar = 'aside.sidebar';

test.describe('Tools sidebar', () => {
  test('filters the tool list as you type', async ({ page }) => {
    await gotoTool(page, 'json-formatter');
    const search = page.locator('[data-sidebar-search]');

    await search.fill('formatter');
    await expect(page.locator(`${sidebar} a`, { hasText: 'JSON Formatter' })).toBeVisible();
    await expect(page.locator(`${sidebar} a`, { hasText: 'UUID Generator' })).toBeHidden();

    await search.fill('');
    await expect(page.locator(`${sidebar} a`, { hasText: 'UUID Generator' })).toBeVisible();
  });

  test('says so when nothing matches', async ({ page }) => {
    await gotoTool(page, 'json-formatter');
    await page.locator('[data-sidebar-search]').fill('nonsensequery');

    await expect(page.locator('[data-sidebar-empty]')).toBeVisible();
  });

  test('focuses the search field on Ctrl+K, opening the sidebar first if needed', async ({ page }) => {
    await gotoTool(page, 'json-formatter');
    const search = page.locator('[data-sidebar-search]');

    await page.locator('[data-sidebar-toggle]').first().click();
    await expect(page.locator('html')).toHaveAttribute('data-sidebar', 'closed');

    await page.keyboard.press('Control+k');
    await expect(page.locator('html')).toHaveAttribute('data-sidebar', 'open');
    await expect(search).toBeFocused();
  });
});

test.describe('Theme toggle', () => {
  test('cycles system, light and dark, and remembers the choice', async ({ page }) => {
    await gotoTool(page, 'json-formatter');
    const html = page.locator('html');
    const toggle = page.locator('[data-theme-toggle]').first();

    await expect(html).not.toHaveAttribute('data-theme', /.*/);

    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'light');

    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'dark');

    // The pre-paint inline script in BaseLayout has to pick the stored value back up.
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');

    await toggle.click();
    await expect(html).not.toHaveAttribute('data-theme', /.*/);
  });
});

/*
 * `/llms.txt` is generated from the content collection by an endpoint, and `/robots.txt`
 * is a static asset. Both are invisible to the unit tests: what only a built, served site
 * proves is that the endpoint is actually routed and both files ship at the root, with a
 * text content type rather than being swallowed by the HTML fallback.
 */
test.describe('Crawler files', () => {
  test('serves /llms.txt with every tool listed under a category heading', async ({ request }) => {
    const response = await request.get('/llms.txt');

    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/plain');

    const body = await response.text();
    expect(body.startsWith('# DevMicroTools\n')).toBe(true);
    expect(body).toContain('## Format');
    expect(body).toContain('- [JSON Formatter](https://devmicrotools.com/json-formatter/):');
  });

  test('serves /robots.txt allowing AI assistants, blocking known-bad crawlers', async ({ request }) => {
    const response = await request.get('/robots.txt');

    expect(response.status()).toBe(200);

    const body = await response.text();
    expect(body).toContain('Sitemap: https://devmicrotools.com/sitemap-index.xml');
    expect(body).toMatch(/User-agent: GPTBot\n(User-agent: .+\n|#.*\n)*Allow: \//);
    expect(body).toMatch(/User-agent: Bytespider\n(User-agent: .+\n|#.*\n)*Disallow: \//);
  });

  // `/sitemap.xml` is the first URL crawlers and Search Console try. @astrojs/sitemap only
  // writes `sitemap-index.xml`, so an alias is published at build time (astro.config.mjs);
  // this guards against it 404ing again.
  for (const path of ['/sitemap.xml', '/sitemap-index.xml']) {
    test(`serves ${path} as a valid sitemap index pointing at a real URL set`, async ({ request }) => {
      const response = await request.get(path);

      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toMatch(/xml/);

      const body = await response.text();
      expect(body).toContain('<sitemapindex');

      const child = /<loc>https:\/\/devmicrotools\.com(\/sitemap-\d+\.xml)<\/loc>/.exec(body);
      const childPath = child?.[1];
      if (!childPath) throw new Error('the sitemap index must list a child sitemap');

      const childResponse = await request.get(childPath);
      expect(childResponse.status()).toBe(200);
      expect(await childResponse.text()).toContain('<urlset');
    });
  }
});
