import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import type { SqlJsStatic } from 'sql.js';
import { EXAMPLE_SCRIPT, type SqlDatabaseLike } from '../../lib/tools/sqliteDb';

/**
 * Browser adapter for SQLite: sql.js (SQLite compiled to WebAssembly) loaded on first use.
 * The wasm file is emitted by the bundler as a same-origin asset (hence the `?url` import and
 * why this lives beside the UI rather than in `lib/`), so no request leaves the site.
 *
 * Databases are opened read-only: `PRAGMA query_only` makes SQLite refuse writes, so browsing
 * a file can never alter it — and nothing is ever written back to disk in any case.
 */

export interface OpenDatabase extends SqlDatabaseLike {
  close(): void;
}

let enginePromise: Promise<SqlJsStatic> | null = null;

function loadEngine(): Promise<SqlJsStatic> {
  enginePromise ??= import('sql.js').then(({ default: initSqlJs }) => initSqlJs({ locateFile: () => wasmUrl }));
  return enginePromise;
}

function readOnly(db: OpenDatabase & { run(sql: string): unknown }): OpenDatabase {
  db.run('PRAGMA query_only = ON');
  return db;
}

/** Opens a database file's bytes. A corrupt file does not fail here, but on the first query. */
export async function openDatabase(bytes: Uint8Array): Promise<OpenDatabase> {
  const SQL = await loadEngine();
  return readOnly(new SQL.Database(bytes) as unknown as OpenDatabase & { run(sql: string): unknown });
}

/** Builds the sample database for "Load example". */
export async function createExampleDatabase(): Promise<OpenDatabase> {
  const SQL = await loadEngine();
  const db = new SQL.Database();
  db.run(EXAMPLE_SCRIPT);
  return readOnly(db as unknown as OpenDatabase & { run(sql: string): unknown });
}
