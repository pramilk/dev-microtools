import { type ToolResult, ok, err, messageFrom } from './result';
import { toCsv } from './tableData';

/**
 * Pure logic for the SQLite viewer: schema listing, paged table browsing, ad-hoc queries and
 * CSV export. It depends only on the tiny `SqlDatabaseLike` interface below, never on a
 * concrete engine — the browser adapter (sql.js, compiled to WebAssembly) is passed in by the
 * island, and the tests run these same functions against the real engine.
 */

export type SqlValue = string | number | null | Uint8Array;

export interface SqlStatementLike {
  getColumnNames(): string[];
  step(): boolean;
  get(): SqlValue[];
  free(): unknown;
}

export interface SqlDatabaseLike {
  iterateStatements(sql: string): Iterable<SqlStatementLike>;
}

export interface QueryResult {
  columns: string[];
  rows: SqlValue[][];
  /** True when more rows existed than `maxRows` allowed. */
  truncated: boolean;
}

/** A database file larger than this is not opened: it is copied into the page's WebAssembly memory. */
export const MAX_DATABASE_BYTES = 150 * 1024 * 1024;
export const MAX_RESULT_ROWS = 5000;
export const PAGE_SIZE = 100;
export const MAX_SQL_LENGTH = 100_000;

const SQLITE_MAGIC = 'SQLite format 3\u0000';

/** Checks the 16-byte header every SQLite 3 database starts with. */
export function checkDatabaseFile(bytes: Uint8Array): ToolResult<true> {
  if (bytes.length === 0) return err('This file is empty.');
  if (bytes.length > MAX_DATABASE_BYTES) {
    return err(
      `This database is ${(bytes.length / 1024 / 1024).toFixed(0)} MB, over the ${MAX_DATABASE_BYTES / 1024 / 1024} MB limit for opening in the browser. Export the part you need (for example with .dump or a query) and open that.`
    );
  }
  const header = new TextDecoder('latin1').decode(bytes.subarray(0, 16));
  if (header !== SQLITE_MAGIC) {
    return err('This is not an SQLite 3 database file (it does not start with "SQLite format 3"). Check that it is the .db or .sqlite file itself, not a SQL dump, a journal or a CSV.');
  }
  return ok(true);
}

// ----------------------------------------------------------------------- SQL text

/** Quotes a table or column name for use in SQL, doubling any embedded quote. */
export const quoteIdentifier = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const sqlError = (error: unknown): string => `SQL error: ${messageFrom(error, 'the query failed')}`;

// -------------------------------------------------------------------------- queries

/**
 * Runs one or more statements and returns the rows of the last one that produces any.
 * Rows are capped at `maxRows` so a runaway SELECT cannot exhaust the page's memory.
 */
export function runQuery(db: SqlDatabaseLike, sql: string, maxRows = MAX_RESULT_ROWS): ToolResult<QueryResult & { statements: number }> {
  if (sql.trim() === '') return err('Enter an SQL statement to run.');
  if (sql.length > MAX_SQL_LENGTH) return err(`That SQL is too long (${sql.length.toLocaleString()} characters, limit ${MAX_SQL_LENGTH.toLocaleString()}).`);

  let last: QueryResult = { columns: [], rows: [], truncated: false };
  let statements = 0;
  try {
    for (const statement of db.iterateStatements(sql)) {
      try {
        statements += 1;
        const columns = statement.getColumnNames();
        const rows: SqlValue[][] = [];
        let truncated = false;
        while (statement.step()) {
          if (columns.length === 0) continue; // a write or DDL statement: run it to completion, collect nothing
          if (rows.length >= maxRows) {
            truncated = true;
            break;
          }
          rows.push(statement.get());
        }
        if (columns.length > 0) last = { columns, rows, truncated };
      } finally {
        statement.free();
      }
    }
  } catch (error) {
    return err(sqlError(error));
  }
  return ok({ ...last, statements });
}

export interface SchemaObject {
  type: 'table' | 'view' | 'index' | 'trigger';
  name: string;
  /** The table an index or trigger belongs to; the object's own name otherwise. */
  table: string;
  sql: string;
}

const OBJECT_TYPES = new Set(['table', 'view', 'index', 'trigger']);

export function listSchema(db: SqlDatabaseLike): ToolResult<SchemaObject[]> {
  const result = runQuery(
    db,
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'view' THEN 1 ELSE 2 END, name"
  );
  if (!result.ok) return result;
  return ok(
    result.value.rows
      .filter((row) => OBJECT_TYPES.has(String(row[0])))
      .map((row) => ({
        type: String(row[0]) as SchemaObject['type'],
        name: String(row[1]),
        table: String(row[2]),
        sql: row[3] === null ? '' : String(row[3]),
      }))
  );
}

export interface ColumnInfo {
  name: string;
  type: string;
  notNull: boolean;
  defaultValue: string | null;
  primaryKey: boolean;
}

export function tableColumns(db: SqlDatabaseLike, table: string): ToolResult<ColumnInfo[]> {
  const result = runQuery(db, `PRAGMA table_info(${quoteIdentifier(table)})`);
  if (!result.ok) return result;
  return ok(
    result.value.rows.map((row) => ({
      name: String(row[1]),
      type: String(row[2] ?? ''),
      notNull: row[3] === 1,
      defaultValue: row[4] === null ? null : String(row[4]),
      primaryKey: Number(row[5]) > 0,
    }))
  );
}

export function countRows(db: SqlDatabaseLike, table: string): ToolResult<number> {
  const result = runQuery(db, `SELECT COUNT(*) FROM ${quoteIdentifier(table)}`, 1);
  if (!result.ok) return result;
  return ok(Number(result.value.rows[0]?.[0] ?? 0));
}

export interface BrowseOptions {
  offset: number;
  limit: number;
  orderBy?: { column: string; direction: 'asc' | 'desc' } | null;
}

/** One page of a table or view, optionally sorted by a column (sorted by SQLite, not in the page). */
export function browseTable(db: SqlDatabaseLike, table: string, options: BrowseOptions): ToolResult<QueryResult> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit), MAX_RESULT_ROWS));
  const offset = Math.max(0, Math.floor(options.offset));
  const order = options.orderBy ? ` ORDER BY ${quoteIdentifier(options.orderBy.column)} ${options.orderBy.direction === 'desc' ? 'DESC' : 'ASC'}` : '';
  const result = runQuery(db, `SELECT * FROM ${quoteIdentifier(table)}${order} LIMIT ${limit} OFFSET ${offset}`, limit);
  if (!result.ok) return result;
  const { columns, rows, truncated } = result.value;
  return ok({ columns, rows, truncated });
}

// ---------------------------------------------------------------------- formatting

/** A cell as text for display: NULL and blobs are made visible instead of blank or garbled. */
export function formatCell(value: SqlValue): string {
  if (value === null) return 'NULL';
  if (value instanceof Uint8Array) return `<blob ${value.length.toLocaleString()} byte${value.length === 1 ? '' : 's'}>`;
  return String(value);
}

/** The result as CSV: NULL becomes an empty field, and blobs a short placeholder. */
export function resultToCsv(result: QueryResult): string {
  const body = result.rows.map((row) => row.map((cell) => (cell === null ? '' : formatCell(cell))));
  return toCsv([result.columns, ...body]);
}

// -------------------------------------------------------------------------- example

/** Builds the sample database behind "Load example". Reused verbatim as the worked example on the tool's page. */
export const EXAMPLE_SCRIPT = `CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), total REAL, placed_on TEXT);
INSERT INTO customers (name, city) VALUES ('Alice Johnson', 'Berlin'), ('Bob Smith', 'Austin'), ('Carol Diaz', 'Madrid');
INSERT INTO orders (customer_id, total, placed_on) VALUES (1, 120.50, '2026-01-12'), (1, 35.00, '2026-02-03'), (2, 89.99, '2026-02-19'), (3, 240.00, '2026-03-01');
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE VIEW order_totals AS SELECT c.name, COUNT(o.id) AS orders, SUM(o.total) AS spent FROM customers c LEFT JOIN orders o ON o.customer_id = c.id GROUP BY c.id;`;
