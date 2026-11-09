import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Database, SqlJsStatic } from 'sql.js';
import {
  checkDatabaseFile,
  runQuery,
  listSchema,
  tableColumns,
  countRows,
  browseTable,
  quoteIdentifier,
  formatCell,
  resultToCsv,
  EXAMPLE_SCRIPT,
  MAX_DATABASE_BYTES,
  type SqlDatabaseLike,
} from './sqliteDb';

// These tests run against the real SQLite engine (sql.js, compiled to WebAssembly), not a mock.
const require = createRequire(import.meta.url);
let SQL: SqlJsStatic;

beforeAll(async () => {
  const initSqlJs = require('sql.js') as (config?: { wasmBinary?: ArrayBuffer }) => Promise<SqlJsStatic>;
  const wasm = readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  SQL = await initSqlJs({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer });
});

const exampleDb = (): Database => {
  const db = new SQL.Database();
  db.run(EXAMPLE_SCRIPT);
  return db;
};
const asLike = (db: Database): SqlDatabaseLike => db as unknown as SqlDatabaseLike;

describe('checkDatabaseFile', () => {
  it('accepts a real database file', () => {
    const bytes = exampleDb().export();
    expect(checkDatabaseFile(bytes)).toEqual({ ok: true, value: true });
  });

  it('rejects things that are not SQLite, with a hint about what to check', () => {
    const csv = checkDatabaseFile(new TextEncoder().encode('id,name\n1,a\n'));
    expect(!csv.ok && csv.error).toMatch(/not an SQLite 3 database/i);
    expect(!csv.ok && csv.error).toMatch(/SQL dump|journal|CSV/);
  });

  it('rejects an empty file and an oversized one', () => {
    expect(checkDatabaseFile(new Uint8Array(0)).ok).toBe(false);
    const big = { length: MAX_DATABASE_BYTES + 1, subarray: () => new Uint8Array(16) } as unknown as Uint8Array;
    const result = checkDatabaseFile(big);
    expect(!result.ok && result.error).toMatch(/limit/i);
  });
});

describe('listSchema', () => {
  it('lists tables, then views, then indexes, with their SQL', () => {
    const result = listSchema(asLike(exampleDb()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((o) => `${o.type}:${o.name}`)).toEqual([
      'table:customers',
      'table:orders',
      'view:order_totals',
      'index:idx_orders_customer',
    ]);
    expect(result.value[0]!.sql).toMatch(/^CREATE TABLE customers/);
    expect(result.value[3]!.table).toBe('orders');
  });

  it('hides SQLite internal tables', () => {
    const db = new SQL.Database();
    db.run('CREATE TABLE t(id INTEGER PRIMARY KEY AUTOINCREMENT)');
    db.run('INSERT INTO t DEFAULT VALUES');
    const names = listSchema(asLike(db));
    expect(names.ok && names.value.map((o) => o.name)).toEqual(['t']);
  });

  it('returns an empty list for an empty database', () => {
    const result = listSchema(asLike(new SQL.Database()));
    expect(result).toEqual({ ok: true, value: [] });
  });
});

describe('tableColumns and countRows', () => {
  it('describes columns, keys and constraints', () => {
    const result = tableColumns(asLike(exampleDb()), 'customers');
    expect(result.ok && result.value).toEqual([
      { name: 'id', type: 'INTEGER', notNull: false, defaultValue: null, primaryKey: true },
      { name: 'name', type: 'TEXT', notNull: true, defaultValue: null, primaryKey: false },
      { name: 'city', type: 'TEXT', notNull: false, defaultValue: null, primaryKey: false },
    ]);
  });

  it('counts rows in a table and a view', () => {
    const db = asLike(exampleDb());
    expect(countRows(db, 'orders')).toEqual({ ok: true, value: 4 });
    expect(countRows(db, 'order_totals')).toEqual({ ok: true, value: 3 });
  });

  it('reports a missing table in plain words', () => {
    const result = countRows(asLike(exampleDb()), 'nope');
    expect(!result.ok && result.error).toMatch(/SQL error: no such table: nope/);
  });
});

describe('browseTable', () => {
  it('returns a page of rows with column names', () => {
    const result = browseTable(asLike(exampleDb()), 'orders', { offset: 0, limit: 2 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.columns).toEqual(['id', 'customer_id', 'total', 'placed_on']);
    expect(result.value.rows).toEqual([
      [1, 1, 120.5, '2026-01-12'],
      [2, 1, 35, '2026-02-03'],
    ]);
  });

  it('pages with an offset and sorts in SQLite, in both directions', () => {
    const db = asLike(exampleDb());
    const page2 = browseTable(db, 'orders', { offset: 2, limit: 2 });
    expect(page2.ok && page2.value.rows.map((r) => r[0])).toEqual([3, 4]);

    const desc = browseTable(db, 'orders', { offset: 0, limit: 4, orderBy: { column: 'total', direction: 'desc' } });
    expect(desc.ok && desc.value.rows.map((r) => r[2])).toEqual([240, 120.5, 89.99, 35]);
  });

  it('shows the columns of a table that has no rows', () => {
    const db = new SQL.Database();
    db.run('CREATE TABLE empty_t (a TEXT, b INTEGER)');
    const result = browseTable(asLike(db), 'empty_t', { offset: 0, limit: 10 });
    expect(result).toEqual({ ok: true, value: { columns: ['a', 'b'], rows: [], truncated: false } });
  });

  it('quotes unusual names, so they cannot break or inject into the query', () => {
    const db = new SQL.Database();
    db.run('CREATE TABLE "we""ird; DROP TABLE x" ("col ""a""" TEXT)');
    db.run('INSERT INTO "we""ird; DROP TABLE x" VALUES (\'ok\')');
    const result = browseTable(asLike(db), 'we"ird; DROP TABLE x', { offset: 0, limit: 5, orderBy: { column: 'col "a"', direction: 'asc' } });
    expect(result.ok && result.value.rows).toEqual([['ok']]);
    expect(quoteIdentifier('a"b')).toBe('"a""b"');
  });

  it('clamps a silly limit and a negative offset', () => {
    const result = browseTable(asLike(exampleDb()), 'orders', { offset: -5, limit: 0 });
    expect(result.ok && result.value.rows).toHaveLength(1);
  });
});

describe('runQuery', () => {
  it('runs a SELECT', () => {
    const result = runQuery(asLike(exampleDb()), 'SELECT name, spent FROM order_totals ORDER BY spent DESC');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.columns).toEqual(['name', 'spent']);
    expect(result.value.rows[0]).toEqual(['Carol Diaz', 240]);
  });

  it('runs several statements and returns the last result set', () => {
    const db = new SQL.Database();
    const result = runQuery(asLike(db), 'CREATE TABLE a(x); INSERT INTO a VALUES (1),(2); SELECT SUM(x) AS total FROM a;');
    expect(result.ok && result.value).toMatchObject({ columns: ['total'], rows: [[3]], statements: 3 });
  });

  it('returns no columns for a statement that produces no rows', () => {
    const result = runQuery(asLike(new SQL.Database()), 'CREATE TABLE a(x)');
    expect(result.ok && result.value).toMatchObject({ columns: [], rows: [], statements: 1 });
  });

  it('caps the rows and says so', () => {
    const db = new SQL.Database();
    db.run('CREATE TABLE n(i)');
    db.run('WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i < 1000) INSERT INTO n SELECT i FROM c');
    const result = runQuery(asLike(db), 'SELECT * FROM n', 100);
    expect(result.ok && result.value.rows).toHaveLength(100);
    expect(result.ok && result.value.truncated).toBe(true);
  });

  it('does not stop a runaway recursive query from returning, only from filling memory', () => {
    const result = runQuery(asLike(new SQL.Database()), 'WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c LIMIT 200000) SELECT i FROM c', 50);
    expect(result.ok && result.value.rows).toHaveLength(50);
    expect(result.ok && result.value.truncated).toBe(true);
  });

  it('explains syntax errors and missing columns', () => {
    const db = asLike(exampleDb());
    const syntax = runQuery(db, 'SELEC 1');
    expect(!syntax.ok && syntax.error).toMatch(/SQL error: near "SELEC": syntax error/);
    const column = runQuery(db, 'SELECT nope FROM customers');
    expect(!column.ok && column.error).toMatch(/no such column: nope/);
  });

  it('rejects empty and oversized SQL', () => {
    expect(runQuery(asLike(exampleDb()), '  ').ok).toBe(false);
    expect(runQuery(asLike(exampleDb()), 'SELECT 1;'.repeat(20_000)).ok).toBe(false);
  });

  it('reads blobs, NULLs, reals and unicode back faithfully', () => {
    const db = new SQL.Database();
    db.run("CREATE TABLE v(b BLOB, n, r REAL, t TEXT); INSERT INTO v VALUES (x'DEADBEEF', NULL, 1.5, 'héllo 🌍 日本')");
    const result = runQuery(asLike(db), 'SELECT * FROM v');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [row] = result.value.rows;
    expect(Array.from(row![0] as Uint8Array)).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect(row!.slice(1)).toEqual([null, 1.5, 'héllo 🌍 日本']);
  });

  it('blocks writes once the database is opened read-only', () => {
    const db = exampleDb();
    db.run('PRAGMA query_only = ON');
    const result = runQuery(asLike(db), "INSERT INTO customers (name) VALUES ('x')");
    expect(!result.ok && result.error).toMatch(/readonly database/i);
  });
});

describe('formatting and export', () => {
  it('makes NULLs and blobs visible', () => {
    expect(formatCell(null)).toBe('NULL');
    expect(formatCell(new Uint8Array(1))).toBe('<blob 1 byte>');
    expect(formatCell(new Uint8Array(2048))).toBe('<blob 2,048 bytes>');
    expect(formatCell(1.5)).toBe('1.5');
    expect(formatCell('日本')).toBe('日本');
  });

  it('exports CSV with NULL as empty and quoting where needed', () => {
    const csv = resultToCsv({ columns: ['a', 'b'], rows: [[1, null], ['x, y', 'say "hi"'], [new Uint8Array(3), 'two\nlines']], truncated: false });
    expect(csv).toBe('a,b\n1,\n"x, y","say ""hi"""\n<blob 3 bytes>,"two\nlines"');
  });
});
