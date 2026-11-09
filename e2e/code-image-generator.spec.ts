import { test, expect } from '@playwright/test';
import { gotoTool, widget } from './support/toolPage';

test.describe('Code to Image Generator', () => {
  test('renders a preview, reports errors, and clears', async ({ page }) => {
    await gotoTool(page, 'code-image-generator');
    const tool = widget(page);
    const code = tool.getByLabel(/^code$/i);

    // Empty state.
    await expect(tool.getByText(/your image appears here/i)).toBeVisible();
    await expect(tool.getByRole('button', { name: /download png/i })).toBeDisabled();

    // Typing produces a preview — the assertion that the island is really live.
    await code.fill('const a = 1;');
    await expect(tool.getByRole('img', { name: /rendered code snippet/i })).toBeVisible();
    await expect(tool.getByRole('button', { name: /download png/i })).toBeEnabled();

    // An over-wide snippet surfaces a visible error, not a silent failure.
    await code.fill('a'.repeat(250));
    const alert = tool.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/wrap or shorten/i);
    await expect(code).toHaveAttribute('aria-invalid', 'true');

    // Clear resets the input and the preview together.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(code).toHaveValue('');
    await expect(tool.getByText(/your image appears here/i)).toBeVisible();
  });

  test('loads the example and downloads a real PNG and SVG', async ({ page }) => {
    await gotoTool(page, 'code-image-generator');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByRole('img', { name: /rendered code snippet/i })).toBeVisible();

    const pngDownload = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download png/i }).click();
    expect((await pngDownload).suggestedFilename()).toBe('fetchUser.png');

    const svgDownload = page.waitForEvent('download');
    await tool.getByRole('button', { name: /download svg/i }).click();
    expect((await svgDownload).suggestedFilename()).toBe('fetchUser.svg');
  });
});
