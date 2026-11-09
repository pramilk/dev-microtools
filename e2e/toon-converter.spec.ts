import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

test.describe('JSON to TOON Converter', () => {
  test('converts input, reports errors, and copies and clears', async ({ page }) => {
    await gotoTool(page, 'toon-converter');
    const tool = widget(page);
    const input = tool.getByLabel(/json input/i);

    // Empty state.
    await expect(tool.getByText(/toon appears here/i)).toBeVisible();

    // Typing produces output — the assertion that the island is really live.
    await input.fill('{"users":[{"id":1,"n":"a"},{"id":2,"n":"b"}]}');
    await expect(tool.locator('pre.output')).toContainText('users[2]{id,n}:');

    // Malformed input surfaces a visible error, not a silent failure or a stack trace.
    await input.fill('{"a":');
    const alert = tool.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/not valid json/i);
    await expect(input).toHaveAttribute('aria-invalid', 'true');

    // Copy puts the TOON on the clipboard.
    await input.fill('{"a":[1,2]}');
    await expect(tool.locator('pre.output')).toContainText('a[2]: 1,2');
    await expectCopies(page, tool.getByRole('button', { name: 'Copy', exact: true }), 'a[2]: 1,2');

    // Clear resets the input and the output pane together.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(tool.getByText(/toon appears here/i)).toBeVisible();
  });

  test('loads the example, shows the token comparison, and converts back', async ({ page }) => {
    await gotoTool(page, 'toon-converter');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.locator('pre.output')).toContainText('users[3]{id,name,role}:');
    await expect(tool.getByLabel(/size comparison/i)).toContainText(/saving/i);

    await tool.getByRole('button', { name: /toon → json/i }).click();
    await expect(tool.getByLabel(/toon input/i)).toHaveValue(/users\[3\]\{id,name,role\}:/);
    await expect(tool.locator('pre.output')).toContainText('"name": "Alice"');
  });
});
