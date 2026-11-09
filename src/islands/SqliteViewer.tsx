import { useEffect, useRef, useState } from 'preact/hooks';
import {
  checkDatabaseFile,
  listSchema,
  countRows,
  browseTable,
  tableColumns,
  runQuery,
  formatCell,
  resultToCsv,
  quoteIdentifier,
  PAGE_SIZE,
  MAX_RESULT_ROWS,
  type ColumnInfo,
  type QueryResult,
  type SchemaObject,
  type SqlValue,
} from '../lib/tools/sqliteDb';
import { openDatabase, createExampleDatabase, type OpenDatabase } from './shared/sqliteEngine';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { FileDropzone } from './shared/FileDropzone';
import { formatBytes } from './shared/formatBytes';

const ACCEPT = '.db,.sqlite,.sqlite3,.db3,.s3db';

type Tab = 'data' | 'structure' | 'sql';
const TABS: Tab[] = ['data', 'structure', 'sql'];
const TAB_LABELS: Record<Tab, string> = { data: 'Data', structure: 'Structure', sql: 'SQL' };

interface SortState {
  column: string;
  direction: 'asc' | 'desc';
}

const plural = (count: number, noun: string): string => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;

function Cell({ value }: { value: SqlValue }) {
  if (value === null) return <span class="sq-null">NULL</span>;
  const text = formatCell(value);
  return <>{value instanceof Uint8Array ? <span class="sq-null">{text}</span> : text}</>;
}

function ResultTable({
  result,
  sort,
  onSort,
  label,
}: {
  result: QueryResult;
  sort?: SortState | null;
  onSort?: (column: string) => void;
  label: string;
}) {
  return (
    <div class="sq-wrap" role="region" aria-label={label} tabindex={0}>
      <table class="sq-table">
        <thead>
          <tr>
            {result.columns.map((column, index) => {
              const active = sort?.column === column ? sort : null;
              return (
                <th key={`${index}-${column}`} scope="col" aria-sort={active ? (active.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  {onSort ? (
                    <button type="button" class="sq-sort" onClick={() => onSort(column)} title={`Sort by ${column}`}>
                      <span class="sq-sort__label">{column}</span>
                      <span aria-hidden="true">{active ? (active.direction === 'asc' ? '▲' : '▼') : ''}</span>
                    </button>
                  ) : (
                    <span class="sq-sort sq-sort--static">{column}</span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {result.rows.length === 0 ? (
            <tr>
              <td colSpan={Math.max(1, result.columns.length)} class="sq-empty">
                No rows.
              </td>
            </tr>
          ) : (
            result.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, columnIndex) => (
                  <td key={columnIndex} title={typeof cell === 'string' && cell.length > 40 ? cell : undefined}>
                    <Cell value={cell} />
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export default function SqliteViewer() {
  const dbRef = useRef<OpenDatabase | null>(null);
  const openToken = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [schema, setSchema] = useState<SchemaObject[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('data');

  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<SortState | null>(null);
  const [data, setData] = useState<QueryResult | null>(null);
  const [columns, setColumns] = useState<ColumnInfo[]>([]);

  const [sql, setSql] = useState('');
  const [sqlResult, setSqlResult] = useState<(QueryResult & { statements: number; ms: number }) | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);

  const closeDatabase = () => {
    dbRef.current?.close();
    dbRef.current = null;
  };
  useEffect(() => closeDatabase, []);

  const reset = () => {
    closeDatabase();
    setSchema([]);
    setCounts({});
    setSelected(null);
    setData(null);
    setColumns([]);
    setSql('');
    setSqlResult(null);
    setSqlError(null);
    setPage(0);
    setSort(null);
    setTab('data');
    setError(null);
  };

  /** Takes ownership of an opened database, lists it, and selects its first table. */
  const adopt = (db: OpenDatabase, name: string, token: number) => {
    const objects = listSchema(db);
    if (!objects.ok) {
      db.close();
      setError(
        /file is not a database|malformed|encrypted/i.test(objects.error)
          ? 'This file could not be read as a database. It may be corrupted, encrypted (SQLCipher) or truncated.'
          : objects.error
      );
      return;
    }
    if (token !== openToken.current) {
      db.close();
      return;
    }
    dbRef.current = db;
    setSourceName(name);
    setSchema(objects.value);
    const nextCounts: Record<string, number> = {};
    for (const o of objects.value.slice(0, 200)) {
      if (o.type === 'table' || o.type === 'view') {
        const counted = countRows(db, o.name);
        if (counted.ok) nextCounts[o.name] = counted.value;
      }
    }
    setCounts(nextCounts);
    const first = objects.value.find((o) => o.type === 'table') ?? objects.value.find((o) => o.type === 'view') ?? null;
    selectObject(first ? first.name : null, db);
  };

  const selectObject = (name: string | null, db: OpenDatabase | null = dbRef.current) => {
    setSelected(name);
    setPage(0);
    setSort(null);
    setSqlResult(null);
    setSqlError(null);
    if (name !== null) setSql(`SELECT * FROM ${quoteIdentifier(name)} LIMIT 100;`);
    if (db && name !== null) {
      const info = tableColumns(db, name);
      setColumns(info.ok ? info.value : []);
    } else {
      setColumns([]);
    }
  };

  const selectFile = async (chosen: File | null) => {
    const token = (openToken.current += 1);
    reset();
    setFile(chosen);
    if (!chosen) return;

    setLoading(true);
    try {
      const bytes = new Uint8Array(await chosen.arrayBuffer());
      const checked = checkDatabaseFile(bytes);
      if (!checked.ok) {
        if (token === openToken.current) setError(checked.error);
        return;
      }
      const db = await openDatabase(bytes);
      if (token !== openToken.current) {
        db.close();
        return;
      }
      adopt(db, chosen.name, token);
    } catch (e) {
      if (token === openToken.current) setError(e instanceof Error ? `Could not open this database: ${e.message}` : 'Could not open this database.');
    } finally {
      if (token === openToken.current) setLoading(false);
    }
  };

  const loadExample = async () => {
    const token = (openToken.current += 1);
    reset();
    setFile(null);
    setLoading(true);
    try {
      const db = await createExampleDatabase();
      if (token !== openToken.current) {
        db.close();
        return;
      }
      adopt(db, 'example.db', token);
      setSql('SELECT * FROM order_totals;');
    } catch (e) {
      if (token === openToken.current) setError(e instanceof Error ? `Could not build the example: ${e.message}` : 'Could not build the example.');
    } finally {
      if (token === openToken.current) setLoading(false);
    }
  };

  // Re-query the visible page whenever the table, page or sort changes.
  useEffect(() => {
    const db = dbRef.current;
    if (!db || selected === null) {
      setData(null);
      return;
    }
    const result = browseTable(db, selected, { offset: page * PAGE_SIZE, limit: PAGE_SIZE, orderBy: sort });
    if (result.ok) {
      setData(result.value);
      setError(null);
    } else {
      setData(null);
      setError(result.error);
    }
  }, [selected, page, sort, schema]);

  const toggleSort = (column: string) => {
    setPage(0);
    setSort((current) => {
      if (!current || current.column !== column) return { column, direction: 'asc' };
      if (current.direction === 'asc') return { column, direction: 'desc' };
      return null;
    });
  };

  const run = () => {
    const db = dbRef.current;
    if (!db) return;
    const started = performance.now();
    const result = runQuery(db, sql);
    if (result.ok) {
      setSqlResult({ ...result.value, ms: Math.round(performance.now() - started) });
      setSqlError(null);
    } else {
      setSqlResult(null);
      setSqlError(result.error);
    }
  };

  const total = selected !== null ? counts[selected] : undefined;
  const pageCount = total !== undefined ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : null;
  const selectedObject = schema.find((o) => o.name === selected) ?? null;
  const indexes = schema.filter((o) => o.type === 'index' && o.table === selected);
  const open = dbRef.current !== null && sourceName !== null;
  const tables = schema.filter((o) => o.type === 'table' || o.type === 'view');

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="field__hint">Open a SQLite database file. It is read in your browser and never uploaded.</span>
        <span class="tool-bar__spacer" />
        {/* No share link: the input is a database file, whose contents cannot go in a URL. */}
        <button type="button" class="btn" onClick={() => void loadExample()} title="Open a small sample database">
          Load example
        </button>
        <button
          type="button"
          class="btn"
          onClick={() => {
            openToken.current += 1;
            reset();
            setFile(null);
            setSourceName(null);
          }}
          disabled={!open && !file}
          title="Close the database"
        >
          Clear
        </button>
      </div>

      <FileDropzone
        file={file}
        onFileSelected={(f) => void selectFile(f)}
        chooseLabel="Choose an SQLite database file (.db, .sqlite, .sqlite3)"
        accept={ACCEPT}
        describeFile={(f) => formatBytes(f.size)}
      />

      {loading && (
        <p class="field__hint" role="status">
          <span class="job__spinner" aria-hidden="true" /> Opening the database…
        </p>
      )}
      <ErrorMessage message={error} />

      {open && (
        <div class="sq-layout">
          <nav class="sq-side" aria-label="Tables and views">
            <p class="sq-h sq-side__title">
              {sourceName} · {plural(tables.length, 'table')}
            </p>
            {tables.length === 0 && <p class="field__hint">This database has no tables.</p>}
            <ul class="sq-objects">
              {tables.map((o) => (
                <li key={o.name}>
                  <button
                    type="button"
                    class="sq-object"
                    aria-current={selected === o.name ? 'true' : undefined}
                    onClick={() => selectObject(o.name)}
                    title={`${o.type === 'view' ? 'View' : 'Table'} ${o.name}`}
                  >
                    <span class="sq-object__name">{o.name}</span>
                    <span class="sq-object__meta">
                      {o.type === 'view' ? 'view' : ''}
                      {counts[o.name] !== undefined ? ` ${counts[o.name]!.toLocaleString()}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <div class="sq-main">
            <div class="tool-bar">
              <div class="seg" role="group" aria-label="View">
                {TABS.map((value) => (
                  <button key={value} type="button" class="seg__btn" aria-pressed={tab === value} onClick={() => setTab(value)}>
                    {TAB_LABELS[value]}
                  </button>
                ))}
              </div>
              {selected !== null && (
                <span class="field__hint tnum" role="status" aria-live="polite">
                  {selected}
                  {total !== undefined ? ` · ${plural(total, 'row')}` : ''}
                </span>
              )}
            </div>

            {tab === 'data' && (
              <>
                {selected === null ? (
                  <p class="field__hint">Choose a table on the left.</p>
                ) : (
                  data && (
                    <>
                      <ResultTable result={data} sort={sort} onSort={toggleSort} label={`${selected} rows`} />
                      <div class="tool-bar" role="group" aria-label="Pagination">
                        <span class="field__hint tnum">
                          {data.rows.length === 0 ? 'No rows' : `Rows ${(page * PAGE_SIZE + 1).toLocaleString()}–${(page * PAGE_SIZE + data.rows.length).toLocaleString()}`}
                          {total !== undefined ? ` of ${total.toLocaleString()}` : ''}
                        </span>
                        <span class="tool-bar__spacer" />
                        <CopyButton value={resultToCsv(data)} label="Copy page as CSV" describe="this page of rows as CSV" />
                        <DownloadButton value={resultToCsv(data)} filename={`${selected}.csv`} mimeType="text/csv" label="Download page as CSV" describe="this page of rows as CSV" />
                        <button type="button" class="btn" onClick={() => setPage(page - 1)} disabled={page === 0}>
                          Previous
                        </button>
                        <span class="field__hint tnum">
                          Page {page + 1}
                          {pageCount !== null ? ` of ${pageCount.toLocaleString()}` : ''}
                        </span>
                        <button
                          type="button"
                          class="btn"
                          onClick={() => setPage(page + 1)}
                          disabled={pageCount !== null ? page >= pageCount - 1 : data.rows.length < PAGE_SIZE}
                        >
                          Next
                        </button>
                      </div>
                    </>
                  )
                )}
              </>
            )}

            {tab === 'structure' && (
              <>
                {selected === null || !selectedObject ? (
                  <p class="field__hint">Choose a table on the left.</p>
                ) : (
                  <>
                    <div class="sq-wrap" role="region" aria-label={`${selected} columns`} tabindex={0}>
                      <table class="sq-table">
                        <thead>
                          <tr>
                            {['Column', 'Type', 'Key', 'Not null', 'Default'].map((h) => (
                              <th key={h} scope="col">
                                <span class="sq-sort sq-sort--static">{h}</span>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {columns.map((c) => (
                            <tr key={c.name}>
                              <td>{c.name}</td>
                              <td>{c.type || '—'}</td>
                              <td>{c.primaryKey ? 'primary' : ''}</td>
                              <td>{c.notNull ? 'yes' : ''}</td>
                              <td>{c.defaultValue ?? ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div class="tool-bar">
                      <h4 class="sq-h">
                        CREATE statement
                      </h4>
                      <span class="tool-bar__spacer" />
                      <CopyButton value={selectedObject.sql} label="Copy SQL" describe="the CREATE statement" />
                    </div>
                    <pre class="sq-code">{selectedObject.sql || '(no SQL stored for this object)'}</pre>
                    {indexes.length > 0 && (
                      <>
                        <h4 class="sq-h">Indexes</h4>
                        {indexes.map((i) => (
                          <pre key={i.name} class="sq-code">
                            {i.sql || i.name}
                          </pre>
                        ))}
                      </>
                    )}
                  </>
                )}
              </>
            )}

            {tab === 'sql' && (
              <>
                <div class="field">
                  <label class="field__label" for="sq-sql">
                    <span>SQL</span>
                    <span class="field__hint">Ctrl or ⌘ + Enter to run. Changes are never saved to your file.</span>
                  </label>
                  <textarea
                    id="sq-sql"
                    class="textarea"
                    style="min-height:8rem"
                    spellcheck={false}
                    autocomplete="off"
                    value={sql}
                    aria-invalid={sqlError !== null}
                    onInput={(e) => setSql((e.target as HTMLTextAreaElement).value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        run();
                      }
                    }}
                  />
                </div>
                <div class="tool-bar">
                  <button type="button" class="btn btn--primary" onClick={run} disabled={sql.trim() === ''}>
                    Run
                  </button>
                  {sqlResult && (
                    <span class="field__hint tnum" role="status" aria-live="polite">
                      {plural(sqlResult.rows.length, 'row')}
                      {sqlResult.truncated ? ` (first ${MAX_RESULT_ROWS.toLocaleString()} shown)` : ''} · {sqlResult.ms} ms
                    </span>
                  )}
                  <span class="tool-bar__spacer" />
                  {sqlResult && sqlResult.columns.length > 0 && (
                    <>
                      <CopyButton value={resultToCsv(sqlResult)} label="Copy CSV" describe="the result as CSV" />
                      <DownloadButton value={resultToCsv(sqlResult)} filename="query.csv" mimeType="text/csv" label="Download CSV" describe="the result as CSV" />
                    </>
                  )}
                </div>
                <ErrorMessage message={sqlError} />
                {sqlResult && sqlResult.columns.length > 0 && <ResultTable result={sqlResult} label="Query result" />}
                {sqlResult && sqlResult.columns.length === 0 && (
                  <p class="field__hint" role="status">
                    {plural(sqlResult.statements, 'statement')} ran and returned no rows.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <style>{`
        .sq-layout { display: grid; grid-template-columns: minmax(11rem, 15rem) minmax(0, 1fr); gap: var(--space-4); align-items: start; }
        @media (max-width: 760px) { .sq-layout { grid-template-columns: minmax(0, 1fr); } }
        .sq-side { border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); padding: var(--space-3); display: flex; flex-direction: column; gap: var(--space-2); max-height: 32rem; overflow: auto; }
        .sq-side__title { margin: 0; overflow-wrap: anywhere; }
        .sq-objects { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
        .sq-object { all: unset; box-sizing: border-box; display: flex; justify-content: space-between; gap: var(--space-2); width: 100%; padding: var(--space-2); border-radius: var(--radius-sm); cursor: pointer; font-family: var(--font-mono); font-size: var(--text-sm); }
        .sq-object:hover { background: var(--surface-2); }
        .sq-object:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
        .sq-object[aria-current='true'] { background: var(--accent-subtle); color: var(--accent); font-weight: 600; }
        .sq-object__name { overflow: hidden; text-overflow: ellipsis; }
        .sq-object__meta { color: var(--text-subtle); font-weight: 400; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .sq-main { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
        .sq-wrap { max-height: 28rem; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
        .sq-table { border-collapse: separate; border-spacing: 0; width: max-content; min-width: 100%; font-family: var(--font-mono); font-size: var(--text-sm); }
        .sq-table th, .sq-table td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; max-width: 24rem; overflow: hidden; text-overflow: ellipsis; }
        .sq-table thead th { position: sticky; top: 0; z-index: 1; background: var(--surface-2); padding: 0; }
        .sq-sort { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: var(--space-2); width: 100%; padding: var(--space-2) var(--space-3); font-weight: 600; cursor: pointer; }
        .sq-sort--static { cursor: default; }
        button.sq-sort:hover { color: var(--accent); }
        .sq-sort:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
        .sq-sort__label { overflow: hidden; text-overflow: ellipsis; }
        .sq-null { color: var(--text-subtle); font-style: italic; }
        .sq-empty { text-align: center !important; color: var(--text-muted); padding: var(--space-5) !important; }
        .sq-code { margin: 0; padding: var(--space-3); background: var(--surface-2); border-radius: var(--radius); font-family: var(--font-mono); font-size: var(--text-sm); overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
        .sq-h { margin: 0; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-subtle); font-family: var(--font-mono); }
      `}</style>
    </div>
  );
}
