import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

// SQLite runs as WebAssembly (sql.js) fetched as a same-origin build asset — something jsdom cannot
// execute. This proves the wasm loads and a real database opens in a browser, under the page's real CSP.
const require = createRequire(import.meta.url);

/**
 * The preview server doesn't apply `public/_headers`, so this page's real Content-Security-
 * Policy is read from there and added to the document response — a policy that blocks the
 * WebAssembly then fails here instead of in production.
 */
async function pageCsp(): Promise<string> {
  const headers = await readFile(new URL('../public/_headers', import.meta.url), 'utf-8');
  const block = headers.split(/\r?\n\/sqlite-viewer\/\r?\n/)[1] ?? '';
  const csp = /^\s+Content-Security-Policy: (.+)$/m.exec(block)?.[1];
  if (!csp) throw new Error('no Content-Security-Policy for /sqlite-viewer/ in public/_headers');
  return csp.trim();
}

/** A real SQLite file, produced by the same engine the page uses. */
async function buildDatabase(): Promise<Buffer> {
  const initSqlJs = require('sql.js') as () => Promise<{ Database: new () => { run(sql: string): void; export(): Uint8Array } }>;
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes (body) VALUES ('héllo 🌍'), ('second'), (NULL);");
  return Buffer.from(db.export());
}

test.describe('SQLite Viewer', () => {
  const cspViolations: string[] = [];

  test.beforeEach(async ({ page }) => {
    cspViolations.length = 0;
    const csp = await pageCsp();
    await page.route('**/sqlite-viewer/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
    });
    page.on('console', (message) => {
      if (/Content Security Policy|Refused to/i.test(message.text())) cspViolations.push(message.text());
    });
  });

  test.afterEach(() => {
    expect(cspViolations).toEqual([]);
  });

  test('opens the example, browses and sorts a table, runs SQL, and clears', async ({ page }) => {
    await gotoTool(page, 'sqlite-viewer');
    const tool = widget(page);

    // Empty state.
    await expect(tool.getByRole('navigation', { name: /tables and views/i })).toHaveCount(0);

    // Loading the example boots the WebAssembly engine — the assertion that it really runs.
    await tool.getByRole('button', { name: /load example/i }).click();
    const sidebar = tool.getByRole('navigation', { name: /tables and views/i });
    await expect(sidebar).toContainText('customers');
    await expect(sidebar).toContainText('order_totals');
    await expect(tool.getByRole('cell', { name: 'Alice Johnson' })).toBeVisible();

    // Sorting is done by SQLite.
    await sidebar.getByRole('button', { name: /^orders/ }).click();
    await tool.getByRole('button', { name: /^total/i }).click();
    await expect(tool.locator('tbody tr td:nth-child(3)')).toHaveText(['35', '89.99', '120.5', '240']);

    // Running SQL shows a result, and a bad statement shows a readable error.
    await tool.getByRole('button', { name: 'SQL', exact: true }).click();
    await tool.getByLabel(/^sql/i).fill('SELECT name, spent FROM order_totals ORDER BY spent DESC');
    await tool.getByRole('button', { name: /^run$/i }).click();
    await expect(tool.getByRole('region', { name: /query result/i })).toContainText('Carol Diaz');
    await expectCopies(page, tool.getByRole('button', { name: /copy csv/i }), /name,spent\s+Carol Diaz,240/);

    await tool.getByLabel(/^sql/i).fill('SELEC 1');
    await tool.getByRole('button', { name: /^run$/i }).click();
    const alert = tool.getByRole('alert');
    await expect(alert).toContainText(/syntax error/i);
    await expect(tool.getByLabel(/^sql/i)).toHaveAttribute('aria-invalid', 'true');

    // Writes are refused: the database is read-only.
    await tool.getByLabel(/^sql/i).fill("INSERT INTO customers (name) VALUES ('x')");
    await tool.getByRole('button', { name: /^run$/i }).click();
    await expect(alert).toContainText(/readonly database/i);

    // Clear closes the database.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(sidebar).toHaveCount(0);
  });

  test('opens a real .sqlite file, and rejects a file that is not a database', async ({ page }) => {
    await gotoTool(page, 'sqlite-viewer');
    const tool = widget(page);

    await tool.locator('input[type="file"]').setInputFiles({ name: 'notes.sqlite', mimeType: 'application/x-sqlite3', buffer: await buildDatabase() });
    await expect(tool.getByRole('region', { name: /notes rows/i })).toBeVisible();
    await expect(tool.getByRole('cell', { name: 'héllo 🌍' })).toBeVisible();
    await expect(tool.getByText('NULL', { exact: true })).toBeVisible();

    // Once a file is chosen the dropzone shows its name and a Remove button instead of the file input.
    await tool.getByRole('button', { name: 'Remove', exact: true }).click();
    await tool.locator('input[type="file"]').setInputFiles({ name: 'data.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name\n1,a\n') });
    await expect(tool.getByRole('alert')).toContainText(/not an sqlite 3 database/i);
    await expect(tool.getByRole('navigation', { name: /tables and views/i })).toHaveCount(0);
  });
});
