import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

// Proves the real Graphviz WebAssembly build loads and lays out a graph in a real browser —
// the component tests mock it, since jsdom cannot run the module.
test.describe('Graphviz Diagram Generator', () => {
  test('loads the example and renders a real SVG graph', async ({ page }) => {
    await gotoTool(page, 'graphviz-diagram-generator');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();

    const graph = tool.getByRole('img', { name: /rendered graph preview/i });
    await expect(graph).toBeVisible({ timeout: 20_000 });
    await expect(graph.locator('svg')).toBeVisible();
    // Graphviz writes each node as <g class="node"> with its label — Start, Check, Build, Fix, Deploy.
    await expect(graph.locator('g.node')).toHaveCount(5);
    await expect(tool.getByRole('button', { name: /download png/i })).toBeEnabled();
    await expect(tool.getByRole('button', { name: /download pdf/i })).toBeEnabled();
  });

  test('copies the SVG markup', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoTool(page, 'graphviz-diagram-generator');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByRole('img', { name: /rendered graph preview/i })).toBeVisible({ timeout: 20_000 });

    await expectCopies(page, tool.getByRole('button', { name: /copy svg/i }), '<svg');
  });

  test('shows Graphviz’s real syntax error for invalid DOT, not a blank preview', async ({ page }) => {
    await gotoTool(page, 'graphviz-diagram-generator');
    const tool = widget(page);

    await tool.getByLabel(/graph source/i).fill('digraph { a -> ');

    await expect(tool.getByRole('alert')).toBeVisible({ timeout: 20_000 });
    await expect(tool.getByRole('img', { name: /rendered graph preview/i })).not.toBeAttached();
  });

  test('the layout engine changes the drawing without changing the source', async ({ page }) => {
    await gotoTool(page, 'graphviz-diagram-generator');
    const tool = widget(page);
    const source = tool.getByLabel(/graph source/i);
    await source.fill('graph { a -- b -- c -- a }');
    const graph = tool.getByRole('img', { name: /rendered graph preview/i });
    await expect(graph).toBeVisible({ timeout: 20_000 });
    const dot = await graph.innerHTML();

    await tool.getByLabel(/layout engine/i).selectOption('circo');

    await expect.poll(async () => graph.innerHTML(), { timeout: 20_000 }).not.toBe(dot);
    await expect(source).toHaveValue('graph { a -- b -- c -- a }');
  });

  test('every starter example renders without error', async ({ page }) => {
    await gotoTool(page, 'graphviz-diagram-generator');
    const tool = widget(page);
    const picker = tool.getByLabel(/choose an example graph/i);

    for (const id of ['flow', 'deps', 'state', 'cluster', 'network', 'tree']) {
      await picker.selectOption(id);
      await expect(tool.getByRole('img', { name: /rendered graph preview/i })).toBeVisible({ timeout: 20_000 });
      await expect(tool.getByRole('alert')).not.toBeAttached();
    }
  });

  test('zooms the preview and resets it', async ({ page }) => {
    await gotoTool(page, 'graphviz-diagram-generator');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByRole('img', { name: /rendered graph preview/i })).toBeVisible({ timeout: 20_000 });

    await tool.getByRole('button', { name: /zoom in/i }).click();
    await expect(tool.locator('.tnum')).toHaveText('125%');
    await tool.getByRole('button', { name: /^reset$/i }).click();
    await expect(tool.locator('.tnum')).toHaveText('100%');
  });

  test('clear empties the editor', async ({ page }) => {
    await gotoTool(page, 'graphviz-diagram-generator');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();

    await tool.getByRole('button', { name: /^clear$/i }).click();

    await expect(tool.getByLabel(/graph source/i)).toHaveValue('');
  });
});
