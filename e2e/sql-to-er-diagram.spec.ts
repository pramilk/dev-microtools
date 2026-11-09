import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

// Proves the SQL → Mermaid erDiagram output is accepted by the real Mermaid parser — the
// component tests mock Mermaid, so a syntax mistake in the generated source would slip past them.
test.describe('SQL to ER Diagram', () => {
  test('the example renders a real diagram with all five tables', async ({ page }) => {
    await gotoTool(page, 'sql-to-er-diagram');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();

    const diagram = tool.getByRole('img', { name: /rendered er diagram/i });
    await expect(diagram).toBeVisible({ timeout: 20_000 });
    await expect(diagram.locator('svg')).toBeVisible();
    await expect(tool.getByRole('alert')).not.toBeAttached();
    for (const table of ['users', 'posts', 'comments', 'tags', 'post_tags']) {
      await expect(diagram).toContainText(table);
    }
  });

  test('copies Mermaid source that starts with erDiagram', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoTool(page, 'sql-to-er-diagram');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByRole('img', { name: /rendered er diagram/i })).toBeVisible({ timeout: 20_000 });

    await expectCopies(page, tool.getByRole('button', { name: /copy mermaid/i }), /^erDiagram/);
  });

  test('a dump with ALTER TABLE foreign keys, quoting and odd types still renders', async ({ page }) => {
    await gotoTool(page, 'sql-to-er-diagram');
    const tool = widget(page);

    await tool.getByLabel(/sql schema/i).fill(`
      CREATE TABLE "public"."order items" ("Item Id" bigint PRIMARY KEY, price numeric(10,2), tags text[], at timestamp with time zone);
      CREATE TABLE orders (id uuid PRIMARY KEY, note VARCHAR(MAX));
      ALTER TABLE ONLY public."order items" ADD CONSTRAINT fk FOREIGN KEY ("Item Id") REFERENCES public.orders(id);
    `);

    const diagram = tool.getByRole('img', { name: /rendered er diagram/i });
    await expect(diagram).toBeVisible({ timeout: 20_000 });
    await expect(tool.getByRole('alert')).not.toBeAttached();
  });

  test('SQL with no tables shows a helpful error and no diagram', async ({ page }) => {
    await gotoTool(page, 'sql-to-er-diagram');
    const tool = widget(page);

    await tool.getByLabel(/sql schema/i).fill('SELECT 1;');

    await expect(tool.getByRole('alert')).toContainText(/no create table/i);
    await expect(tool.getByRole('img', { name: /rendered er diagram/i })).not.toBeAttached();
  });

  test('table-names-only still renders', async ({ page }) => {
    await gotoTool(page, 'sql-to-er-diagram');
    const tool = widget(page);
    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByRole('img', { name: /rendered er diagram/i })).toBeVisible({ timeout: 20_000 });

    await tool.getByLabel(/columns shown/i).selectOption('none');

    await expect(tool.getByRole('img', { name: /rendered er diagram/i })).toBeVisible({ timeout: 20_000 });
    await expect(tool.getByRole('alert')).not.toBeAttached();
  });
});
