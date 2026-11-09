import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

const SWAGGER = JSON.stringify({
  swagger: '2.0',
  info: { title: 'Legacy API', version: '0.1' },
  host: 'api.legacy.test',
  paths: { '/users/{id}': { get: { summary: 'Get a user', responses: { '200': { description: 'ok' } } } } },
});

test.describe('OpenAPI & Swagger Viewer', () => {
  test('renders a spec, searches it, reports errors, copies and clears', async ({ page }) => {
    await gotoTool(page, 'openapi-viewer');
    const tool = widget(page);
    const input = tool.getByLabel(/openapi \/ swagger document/i);

    // Empty state.
    await expect(tool.getByRole('region', { name: /api overview/i })).toHaveCount(0);

    // Loading the example produces a rendered API — the assertion that the island is really live.
    await tool.getByRole('button', { name: /load example/i }).click();
    const overview = tool.getByRole('region', { name: /api overview/i });
    await expect(overview).toContainText('Pet Store');
    await expect(overview).toContainText('2 endpoints · 1 schema');

    // Opening an endpoint shows its resolved parameters and schema.
    await tool.getByText('List pets').click();
    await expect(tool.getByText(/maximum number of pets to return/i)).toBeVisible();
    await expect(tool.getByText('array of Pet')).toBeVisible();

    // Search filters endpoints.
    await tool.getByLabel(/search endpoints/i).fill('create');
    await expect(tool.getByText('1 of 2 endpoints')).toBeVisible();
    await tool.getByLabel(/search endpoints/i).fill('');

    // Copy puts the endpoint list on the clipboard as Markdown.
    await expectCopies(page, tool.getByRole('button', { name: /copy endpoints/i }), /GET \/pets` — List pets/);

    // Clear removes the rendered API again.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(overview).toHaveCount(0);
  });

  test('reads Swagger 2.0 JSON and shows a readable error for a non-spec', async ({ page }) => {
    await gotoTool(page, 'openapi-viewer');
    const tool = widget(page);
    const input = tool.getByLabel(/openapi \/ swagger document/i);

    await input.fill(SWAGGER);
    await expect(tool.getByRole('region', { name: /api overview/i })).toContainText('Legacy API');
    await expect(tool.getByRole('region', { name: /api overview/i })).toContainText('Swagger 2.0');
    await expect(tool.getByText('https://api.legacy.test')).toBeVisible();

    await input.fill('{"hello":"world"}');
    const alert = tool.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/no top-level "openapi"/i);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
  });
});
