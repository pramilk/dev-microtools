import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { test, expect } from '@playwright/test';
import { gotoTool, widget } from './support/toolPage';
import { applyPageCsp } from './support/pageCsp';

test.describe('PDF to Markdown', () => {
  const violations: string[] = [];
  test.beforeEach(async ({ page }) => {
    violations.length = 0;
    await applyPageCsp(page, 'pdf-to-markdown', violations);
  });
  test.afterEach(() => expect(violations).toEqual([]));

  test('turns the example into Markdown with emphasis, columns in order, a table and a picture link', async ({ page }) => {
    test.setTimeout(90_000);
    await gotoTool(page, 'pdf-to-markdown');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    const result = tool.getByTestId('p2m-result');
    await expect(result).toBeVisible({ timeout: 60_000 });
    const text = (await result.locator('pre').textContent()) ?? '';
    expect(text).toContain('# Layout Sample');
    expect(text).toContain('**Important:**');
    expect(text).toContain('*This sentence is set in italic type.*');
    expect(text).toContain('- Page load time fell by 38 percent');
    expect(text).toContain('![Image 1](images/image-1.png)');
    expect(text).toMatch(/\| Item \| Qty \| Price \|\s+\| --- \| --- \| --- \|\s+\| Widget \| 4 \| \$9\.00 \|/);
    expect(text.indexOf('both columns by the program')).toBeGreaterThan(-1);
    expect(text.indexOf('both columns by the program')).toBeLessThan(text.indexOf('The right column holds'));
    await expect(tool.getByTestId('p2m-stats')).toContainText(/3 pages · .* about \d+ tokens/);
  });

  test('downloads a ZIP holding the Markdown and its images folder', async ({ page }) => {
    test.setTimeout(90_000);
    await gotoTool(page, 'pdf-to-markdown');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('p2m-result')).toBeVisible({ timeout: 60_000 });
    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download zip/i }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('sample-layout.zip');
    const parts = unzipSync(new Uint8Array(await readFile(await file.path())));
    expect(Object.keys(parts).sort()).toEqual(['images/image-1.png', 'sample-layout.md']);
    expect(strFromU8(parts['sample-layout.md'] ?? new Uint8Array())).toContain('![Image 1](images/image-1.png)');
    expect(parts['images/image-1.png']?.slice(0, 4)).toEqual(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  });

  test('without pictures it offers a plain .md download', async ({ page }) => {
    test.setTimeout(90_000);
    await gotoTool(page, 'pdf-to-markdown');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('p2m-result')).toBeVisible({ timeout: 60_000 });
    await tool.getByLabel(/include 1 picture/i).uncheck();
    await expect(tool.getByTestId('p2m-result').locator('pre')).not.toContainText('![Image');
    const download = page.waitForEvent('download');
    await tool.getByRole('button', { name: /^download$/i }).click();
    expect((await download).suggestedFilename()).toBe('sample-layout.md');
  });

  test('Copy puts the Markdown on the clipboard and Clear resets the tool', async ({ page, context }) => {
    test.setTimeout(90_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoTool(page, 'pdf-to-markdown');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByTestId('p2m-result')).toBeVisible({ timeout: 60_000 });
    await tool.getByRole('button', { name: /^copy/i }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('# Layout Sample');
    await tool.getByRole('button', { name: /^clear$/i }).click();
    await expect(tool.getByTestId('p2m-result')).toHaveCount(0);
  });
});
