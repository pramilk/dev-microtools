import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

test.describe('GraphQL Formatter & Validator', () => {
  test('formats input, reports errors, and copies and clears', async ({ page }) => {
    await gotoTool(page, 'graphql-tools');
    const tool = widget(page);
    const input = tool.getByLabel(/graphql input/i);

    // Empty state.
    await expect(tool.getByText(/formatted graphql appears here/i)).toBeVisible();

    // Typing produces output — the assertion that the island is really live.
    await input.fill('{user(id:1){id name}}');
    await expect(tool.locator('pre.output')).toContainText('user(id: 1) {');

    // Malformed input surfaces a visible error with a position, not a silent failure.
    await input.fill('{ user { id }');
    const alert = tool.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/could not format this graphql/i);
    await expect(input).toHaveAttribute('aria-invalid', 'true');

    // Copy puts the formatted GraphQL on the clipboard.
    await input.fill('{a}');
    await expect(tool.locator('pre.output')).toContainText('a');
    await expectCopies(page, tool.getByRole('button', { name: 'Copy', exact: true }), /\{\s+a\s+\}/); // \s tolerates the CRLF Chromium puts on the Windows clipboard

    // Clear resets the input and the output pane together.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(tool.getByText(/formatted graphql appears here/i)).toBeVisible();
  });

  test('loads the example and validates it against its schema', async ({ page }) => {
    await gotoTool(page, 'graphql-tools');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByLabel(/graphql input/i)).not.toHaveValue('');
    await expect(tool.locator('pre.output')).toContainText('query GetUser($id: ID!) {');

    await tool.getByRole('button', { name: 'Validate', exact: true }).click();
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByText(/document is valid/i)).toBeVisible();
  });
});
