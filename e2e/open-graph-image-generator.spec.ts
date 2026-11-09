import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

// Proves the SVG card really rasterises to a PNG of the exact preset size in a real browser —
// jsdom has no canvas, so the component tests cannot cover the export.
test.describe('Open Graph Image Generator', () => {
  test('the example draws a card', async ({ page }) => {
    await gotoTool(page, 'open-graph-image-generator');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();

    const card = tool.getByRole('img', { name: /rendered social card preview/i });
    await expect(card).toBeVisible();
    await expect(card).toContainText('How we cut our build times');
    await expect(card).toContainText('Engineering');
  });

  test('downloads a PNG at exactly 1200×630', async ({ page }) => {
    await gotoTool(page, 'open-graph-image-generator');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();

    const [download] = await Promise.all([page.waitForEvent('download'), tool.getByRole('button', { name: /download png/i }).click()]);

    expect(download.suggestedFilename()).toMatch(/^og-how-we-cut.*\.png$/);
    const path = await download.path();
    const { readFileSync } = await import('node:fs');
    const bytes = readFileSync(path);
    // PNG signature, then the IHDR chunk's big-endian width and height.
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(bytes.readUInt32BE(16)).toBe(1200);
    expect(bytes.readUInt32BE(20)).toBe(630);
  });

  test('the size preset changes the exported PNG dimensions', async ({ page }) => {
    await gotoTool(page, 'open-graph-image-generator');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await tool.getByLabel(/^size$/i).selectOption('square');

    const [download] = await Promise.all([page.waitForEvent('download'), tool.getByRole('button', { name: /download png/i }).click()]);

    const { readFileSync } = await import('node:fs');
    const bytes = readFileSync(await download.path());
    expect(bytes.readUInt32BE(16)).toBe(1080);
    expect(bytes.readUInt32BE(20)).toBe(1080);
  });

  test('copies the meta tags', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoTool(page, 'open-graph-image-generator');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();

    await expectCopies(page, tool.getByRole('button', { name: /copy meta tags/i }), 'og:image:width" content="1200"');
  });

  test('long text shrinks to fit, and the card stays inside the 1200×630 canvas', async ({ page }) => {
    await gotoTool(page, 'open-graph-image-generator');
    const tool = widget(page);

    await tool.getByLabel(/^title/i).fill('A much longer headline that keeps going well past what would fit on a single line of a share card');

    const card = tool.getByRole('img', { name: /rendered social card preview/i });
    await expect(card).toBeVisible();
    await expect(tool.getByText(/too long to fit/i)).not.toBeAttached();
    // Every text element must sit inside the canvas — the point of wrapping and fitting.
    const overflowing = await card.locator('text').evaluateAll((nodes) =>
      nodes.filter((node) => {
        const box = (node as SVGTextElement).getBBox();
        return box.x < 0 || box.x + box.width > 1200 || box.y < 0 || box.y + box.height > 630;
      }).length
    );
    expect(overflowing).toBe(0);
  });

  test('an empty title shows a prompt, not a broken card', async ({ page }) => {
    await gotoTool(page, 'open-graph-image-generator');
    const tool = widget(page);

    await expect(tool.getByText(/enter a title to see your card/i)).toBeVisible();
    await expect(tool.getByRole('button', { name: /download png/i })).toBeDisabled();
  });
});
