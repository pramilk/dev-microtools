import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { SqlJsStatic } from 'sql.js';
import { EXAMPLE_SCRIPT } from '../lib/tools/sqliteDb';

// The adapter normally loads sql.js's wasm through a bundler `?url` import. Here it is
// replaced by the same engine fed the wasm bytes directly, so the island runs against real SQLite.
let SQL: SqlJsStatic;
vi.mock('./shared/sqliteEngine', () => {
  const open = (bytes?: Uint8Array) => {
    const db = new SQL.Database(bytes);
    db.run('PRAGMA query_only = ON');
    return db;
  };
  return {
    openDatabase: async (bytes: Uint8Array) => open(bytes),
    createExampleDatabase: async () => {
      const db = new SQL.Database();
      db.run(EXAMPLE_SCRIPT);
      db.run('PRAGMA query_only = ON');
      return db;
    },
  };
});

const require = createRequire(import.meta.url);
beforeAll(async () => {
  const initSqlJs = require('sql.js') as (config?: { wasmBinary?: ArrayBuffer }) => Promise<SqlJsStatic>;
  const wasm = readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  SQL = await initSqlJs({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer });
});

import SqliteViewer from './SqliteViewer';

const loadExample = async () => {
  fireEvent.click(screen.getByRole('button', { name: /load example/i }));
  await screen.findByRole('navigation', { name: /tables and views/i });
};
const tableButton = (name: RegExp) => within(screen.getByRole('navigation', { name: /tables and views/i })).getByRole('button', { name });
const dataRows = () => Array.from(document.querySelectorAll('tbody tr'));
const firstCells = () => dataRows().map((row) => row.querySelector('td')?.textContent);

describe('<SqliteViewer />', () => {
  it('starts empty with no database open', () => {
    render(<SqliteViewer />);

    expect(screen.queryByRole('navigation', { name: /tables and views/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('opens the example, lists its tables and views with row counts, and shows the first table', async () => {
    render(<SqliteViewer />);

    await loadExample();

    expect(tableButton(/customers/)).toHaveTextContent('3');
    expect(tableButton(/orders/)).toHaveTextContent('4');
    expect(tableButton(/order_totals/)).toHaveTextContent('view');
    expect(tableButton(/customers/)).toHaveAttribute('aria-current', 'true');
    expect(await screen.findByRole('region', { name: /customers rows/i })).toBeInTheDocument();
    expect(firstCells()).toEqual(['1', '2', '3']);
    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
  });

  it('switches tables and sorts a column with SQLite, in both directions', async () => {
    render(<SqliteViewer />);
    await loadExample();

    fireEvent.click(tableButton(/^orders/));
    await screen.findByRole('region', { name: /orders rows/i });

    fireEvent.click(screen.getByRole('button', { name: /^total/i }));
    await waitFor(() => expect(dataRows().map((r) => r.querySelectorAll('td')[2]?.textContent)).toEqual(['35', '89.99', '120.5', '240']));

    fireEvent.click(screen.getByRole('button', { name: /^total/i }));
    await waitFor(() => expect(dataRows().map((r) => r.querySelectorAll('td')[2]?.textContent)).toEqual(['240', '120.5', '89.99', '35']));
    expect(screen.getByRole('columnheader', { name: /total/i })).toHaveAttribute('aria-sort', 'descending');
  });

  it('shows the structure of a table, with its CREATE statement and indexes', async () => {
    render(<SqliteViewer />);
    await loadExample();
    fireEvent.click(tableButton(/^orders/));

    fireEvent.click(screen.getByRole('button', { name: 'Structure' }));

    const columns = await screen.findByRole('region', { name: /orders columns/i });
    expect(within(columns).getByText('customer_id')).toBeInTheDocument();
    expect(screen.getByText(/CREATE TABLE orders/)).toBeInTheDocument();
    expect(screen.getByText(/CREATE INDEX idx_orders_customer/)).toBeInTheDocument();
  });

  it('runs SQL and shows the result, row count and a CSV export', async () => {
    render(<SqliteViewer />);
    await loadExample();
    fireEvent.click(screen.getByRole('button', { name: 'SQL' }));

    fireEvent.input(screen.getByLabelText(/^sql/i), { target: { value: 'SELECT city, COUNT(*) AS n FROM customers GROUP BY city ORDER BY city' } });
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));

    const result = await screen.findByRole('region', { name: /query result/i });
    expect(within(result).getByText('Austin')).toBeInTheDocument();
    expect(screen.getByText(/3 rows · \d+ ms/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download csv/i })).toBeEnabled();
  });

  it('shows a visible, readable error for bad SQL, and blocks writes', async () => {
    render(<SqliteViewer />);
    await loadExample();
    fireEvent.click(screen.getByRole('button', { name: 'SQL' }));
    const box = screen.getByLabelText(/^sql/i);

    fireEvent.input(box, { target: { value: 'SELEC 1' } });
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/near "SELEC": syntax error/);
    expect(box).toHaveAttribute('aria-invalid', 'true');

    fireEvent.input(box, { target: { value: "INSERT INTO customers (name) VALUES ('x')" } });
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/readonly database/i);
  });

  it('opens a real database file', async () => {
    render(<SqliteViewer />);
    const source = new SQL.Database();
    source.run("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes (body) VALUES ('héllo 🌍'), (NULL)");
    const file = new File([source.export() as BlobPart], 'notes.sqlite');

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });

    expect(await screen.findByRole('region', { name: /notes rows/i })).toBeInTheDocument();
    expect(screen.getByText('héllo 🌍')).toBeInTheDocument();
    expect(screen.getByText('NULL')).toBeInTheDocument();
  });

  it('rejects a file that is not a database, in plain words', async () => {
    render(<SqliteViewer />);
    const file = new File(['id,name\n1,a\n'], 'data.csv');

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/not an sqlite 3 database/i);
    expect(screen.queryByRole('navigation', { name: /tables and views/i })).not.toBeInTheDocument();
  });

  it('says so when a database has no tables', async () => {
    render(<SqliteViewer />);
    const file = new File([new SQL.Database().export() as BlobPart], 'empty.db');

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });

    expect(await screen.findByText(/this database has no tables/i)).toBeInTheDocument();
  });

  it('closes the database on Clear', async () => {
    render(<SqliteViewer />);
    await loadExample();

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    await waitFor(() => expect(screen.queryByRole('navigation', { name: /tables and views/i })).not.toBeInTheDocument());
  });
});
