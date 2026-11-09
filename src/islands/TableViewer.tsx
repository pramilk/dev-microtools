import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  parseDelimited,
  buildTable,
  filterRows,
  sortRows,
  toCsv,
  toJsonObjects,
  decodeText,
  DELIMITERS,
  DELIMITER_LABELS,
  type Delimiter,
  type SortDirection,
} from '../lib/tools/tableData';
import { readWorkbook, detectFileKind, MAX_WORKBOOK_BYTES, type SheetTable } from '../lib/tools/spreadsheetFile';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { FileDropzone } from './shared/FileDropzone';
import { formatBytes } from './shared/formatBytes';

/** Same value as the worked example in csv-excel-viewer.mdx, so the page and the button never drift apart. */
const EXAMPLE_CSV = `id,name,city,signup_date,plan
1,Alice Johnson,Berlin,2026-01-12,pro
2,Bob Smith,"Austin, TX",2026-02-03,free
3,Carol Diaz,Madrid,2026-02-19,pro
4,Dev Patel,Mumbai,2026-03-01,team`;

const PAGE_SIZES = [25, 50, 100, 250, 500] as const;
const DEFAULT_PAGE_SIZE = 100;
const ACCEPT = '.csv,.tsv,.tab,.txt,.psv,.xlsx,.xlsm';

type DelimiterChoice = Delimiter | 'auto';

interface ShareState {
  text: string;
  delimiter: DelimiterChoice;
  hasHeader: boolean;
}

interface SortState {
  column: number;
  direction: SortDirection;
}

const plural = (count: number, noun: string): string => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;

export default function TableViewer() {
  const [pasted, setPasted] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileText, setFileText] = useState<string | null>(null);
  const [workbook, setWorkbook] = useState<SheetTable[] | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [delimiter, setDelimiter] = useState<DelimiterChoice>('auto');
  const [hasHeader, setHasHeader] = useState(true);
  const [activeSheet, setActiveSheet] = useState(0);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState | null>(null);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(0);
  const readToken = useRef(0);

  useEffect(() => {
    void readShareStateFromLocation<ShareState>().then((restored) => {
      if (!restored?.ok) return;
      setPasted(typeof restored.value.text === 'string' ? restored.value.text : '');
      if (restored.value.delimiter === 'auto' || DELIMITERS.includes(restored.value.delimiter as Delimiter)) {
        setDelimiter(restored.value.delimiter);
      }
      setHasHeader(restored.value.hasHeader !== false);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const selectFile = async (chosen: File | null) => {
    const token = (readToken.current += 1);
    setFile(chosen);
    setFileText(null);
    setWorkbook(null);
    setFileNote(null);
    setFileError(null);
    setActiveSheet(0);
    setSort(null);
    setPage(0);
    if (!chosen) return;

    setLoading(true);
    try {
      const buffer = await chosen.arrayBuffer();
      if (token !== readToken.current) return;
      const kind = detectFileKind(chosen.name, new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4096)));

      if (kind === 'xls') {
        setFileError(
          'This looks like an older .xls file or a password-protected workbook, which cannot be opened here. Save it as .xlsx or CSV from Excel and try again.'
        );
      } else if (kind === 'unknown') {
        setFileError(`"${chosen.name}" is not a CSV, TSV or .xlsx file. Choose a spreadsheet or delimited text file.`);
      } else if (kind === 'xlsx') {
        if (buffer.byteLength > MAX_WORKBOOK_BYTES) {
          setFileError(`This workbook is ${formatBytes(buffer.byteLength)}, over the ${formatBytes(MAX_WORKBOOK_BYTES)} limit. Export the sheet you need as CSV instead.`);
        } else {
          const result = await readWorkbook(buffer);
          if (token !== readToken.current) return;
          if (result.ok) setWorkbook(result.value.sheets);
          else setFileError(result.error);
        }
      } else {
        const { text, encoding } = decodeText(new Uint8Array(buffer));
        if (encoding === 'windows-1252') setFileNote('This file is not UTF-8, so it was read as Windows-1252. Accented characters should look right; if they do not, re-save the file as UTF-8.');
        setFileText(text);
      }
    } catch (error) {
      if (token === readToken.current) {
        setFileError(error instanceof Error ? `Could not read this file: ${error.message}` : 'Could not read this file.');
      }
    } finally {
      if (token === readToken.current) setLoading(false);
    }
  };

  const textSource = file ? fileText : pasted;

  const parsed = useMemo(() => {
    if (workbook || textSource === null || textSource.trim() === '') return null;
    return parseDelimited(textSource, delimiter);
  }, [workbook, textSource, delimiter]);

  const sheets: SheetTable[] | null = useMemo(() => {
    if (workbook) return workbook;
    if (parsed?.ok) return [{ name: file ? file.name : 'Pasted data', rows: parsed.value.rows }];
    return null;
  }, [workbook, parsed, file]);

  const parseError = parsed && !parsed.ok ? parsed.error : null;
  const warnings = parsed?.ok ? parsed.value.warnings : [];
  const usedDelimiter = parsed?.ok ? parsed.value.delimiter : null;

  const sheet = sheets ? (sheets[Math.min(activeSheet, sheets.length - 1)] ?? null) : null;
  const table = useMemo(() => (sheet ? buildTable(sheet.rows, hasHeader) : null), [sheet, hasHeader]);

  const visibleRows = useMemo(() => {
    if (!table) return [];
    const filtered = filterRows(table.body, query);
    return sort ? sortRows(filtered, sort.column, sort.direction) : filtered;
  }, [table, query, sort]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = visibleRows.slice(safePage * pageSize, safePage * pageSize + pageSize);
  const firstShown = visibleRows.length === 0 ? 0 : safePage * pageSize + 1;
  const lastShown = safePage * pageSize + pageRows.length;

  const exportDelimiter: Delimiter = usedDelimiter && usedDelimiter !== '\t' ? usedDelimiter : ',';
  const csvOut = useMemo(
    () => (table ? toCsv([table.headers, ...visibleRows], file || usedDelimiter === null ? ',' : exportDelimiter) : ''),
    [table, visibleRows, file, usedDelimiter, exportDelimiter]
  );
  const jsonOut = useMemo(() => (table ? toJsonObjects(table.headers, visibleRows) : ''), [table, visibleRows]);

  const resetView = () => {
    setQuery('');
    setSort(null);
    setPage(0);
  };

  const toggleSort = (column: number) => {
    setPage(0);
    setSort((current) => {
      if (!current || current.column !== column) return { column, direction: 'asc' };
      if (current.direction === 'asc') return { column, direction: 'desc' };
      return null;
    });
  };

  const clearAll = () => {
    void selectFile(null);
    setPasted('');
    resetView();
  };

  const hasInput = pasted !== '' || file !== null;
  const error = fileError ?? parseError;

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Table options">
        <label class="checkbox">
          <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader((e.target as HTMLInputElement).checked)} />
          First row is a header
        </label>
        {!workbook && (
          <label class="checkbox">
            <span class="field__hint">Delimiter</span>
            <select
              class="select"
              style="width:auto"
              value={delimiter}
              aria-label="Delimiter"
              title="How values are separated. Auto-detect works for most files."
              onChange={(e) => {
                setDelimiter((e.target as HTMLSelectElement).value as DelimiterChoice);
                resetView();
              }}
            >
              <option value="auto">Auto-detect{usedDelimiter && delimiter === 'auto' ? ` (${DELIMITER_LABELS[usedDelimiter]})` : ''}</option>
              {DELIMITERS.map((d) => (
                <option key={d} value={d}>
                  {DELIMITER_LABELS[d]}
                </option>
              ))}
            </select>
          </label>
        )}

        <span class="tool-bar__spacer" />
        {/* No share link while a file is loaded: a file's contents can't go in a URL. Pasted text can. */}
        {!file && <ShareLinkButton getState={() => ({ text: pasted, delimiter, hasHeader })} describe="this table" />}
        <button
          type="button"
          class="btn"
          onClick={() => {
            void selectFile(null);
            setPasted(EXAMPLE_CSV);
            resetView();
          }}
          title="Load a small example"
        >
          Load example
        </button>
        <button type="button" class="btn" onClick={clearAll} disabled={!hasInput} title="Clear the data">
          Clear
        </button>
      </div>

      <FileDropzone file={file} onFileSelected={(f) => void selectFile(f)} chooseLabel="Choose a CSV, TSV or Excel (.xlsx) file" accept={ACCEPT} />

      {!file && (
        <div class="field">
          <label class="field__label" for="tv-paste">
            <span>Or paste CSV / TSV text</span>
          </label>
          <textarea
            id="tv-paste"
            class="textarea"
            style="min-height:8rem"
            spellcheck={false}
            autocomplete="off"
            placeholder="id,name,city&#10;1,Alice,Berlin"
            value={pasted}
            aria-invalid={parseError !== null}
            onInput={(e) => {
              setPasted((e.target as HTMLTextAreaElement).value);
              resetView();
            }}
          />
        </div>
      )}

      {loading && (
        <p class="field__hint" role="status">
          <span class="job__spinner" aria-hidden="true" /> Reading the file…
        </p>
      )}

      <ErrorMessage message={error} />
      {fileNote && <p class="field__hint">{fileNote}</p>}
      {warnings.map((warning) => (
        <p key={warning} class="field__hint" role="status">
          ⚠ {warning}
        </p>
      ))}

      {sheets && sheets.length > 1 && (
        <div class="seg" role="group" aria-label="Sheets">
          {sheets.map((s, index) => (
            <button
              key={`${index}-${s.name}`}
              type="button"
              class="seg__btn"
              aria-pressed={index === activeSheet}
              onClick={() => {
                setActiveSheet(index);
                resetView();
              }}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      {table && (
        <>
          <div class="tool-bar" role="group" aria-label="Table controls">
            <input
              type="search"
              class="input"
              style="max-width:16rem"
              placeholder="Search rows…"
              aria-label="Search rows"
              value={query}
              onInput={(e) => {
                setQuery((e.target as HTMLInputElement).value);
                setPage(0);
              }}
            />
            <span class="field__hint tnum" role="status" aria-live="polite">
              {query.trim() !== '' ? `${plural(visibleRows.length, 'matching row')} of ${table.body.length.toLocaleString()} · ` : ''}
              {plural(table.columns, 'column')}
              {query.trim() === '' ? ` · ${plural(table.body.length, 'row')}` : ''}
            </span>
            <span class="tool-bar__spacer" />
            <CopyButton value={csvOut} label="Copy CSV" describe="the table as CSV" />
            <DownloadButton value={csvOut} filename="table.csv" mimeType="text/csv" label="Download CSV" describe="the table as CSV" />
            <DownloadButton value={jsonOut} filename="table.json" mimeType="application/json" label="Download JSON" describe="the table as JSON" />
          </div>

          <div class="tv-wrap" role="region" aria-label="Table data" tabindex={0}>
            <table class="tv-table">
              <thead>
                <tr>
                  <th scope="col" class="tv-rownum">
                    #
                  </th>
                  {table.headers.map((header, column) => {
                    const active = sort?.column === column ? sort : null;
                    return (
                      <th key={column} scope="col" aria-sort={active ? (active.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
                        <button
                          type="button"
                          class="tv-sort"
                          onClick={() => toggleSort(column)}
                          title={`Sort by ${header}`}
                        >
                          <span class="tv-sort__label">{header}</span>
                          <span aria-hidden="true">{active ? (active.direction === 'asc' ? '▲' : '▼') : ''}</span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={table.columns + 1} class="tv-empty">
                      {table.body.length === 0 ? 'This table has a header but no rows.' : 'No rows match your search.'}
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row, index) => (
                    <tr key={safePage * pageSize + index}>
                      <th scope="row" class="tv-rownum">
                        {safePage * pageSize + index + 1}
                      </th>
                      {row.map((cell, column) => (
                        <td key={column} title={cell.length > 40 ? cell : undefined}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div class="tool-bar" role="group" aria-label="Pagination">
            <span class="field__hint tnum">
              Rows {firstShown.toLocaleString()}–{lastShown.toLocaleString()} of {visibleRows.length.toLocaleString()}
            </span>
            <span class="tool-bar__spacer" />
            <label class="checkbox">
              <span class="field__hint">Rows per page</span>
              <select
                class="select"
                style="width:auto"
                value={String(pageSize)}
                aria-label="Rows per page"
                onChange={(e) => {
                  setPageSize(Number((e.target as HTMLSelectElement).value));
                  setPage(0);
                }}
              >
                {PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" class="btn" onClick={() => setPage(safePage - 1)} disabled={safePage === 0}>
              Previous
            </button>
            <span class="field__hint tnum">
              Page {safePage + 1} of {pageCount.toLocaleString()}
            </span>
            <button type="button" class="btn" onClick={() => setPage(safePage + 1)} disabled={safePage >= pageCount - 1}>
              Next
            </button>
          </div>
        </>
      )}

      <style>{`
        .tv-wrap {
          max-height: 32rem;
          overflow: auto;
          border: 1px solid var(--border);
          border-radius: var(--radius);
          background: var(--surface);
        }
        .tv-table {
          border-collapse: separate;
          border-spacing: 0;
          width: max-content;
          min-width: 100%;
          font-family: var(--font-mono);
          font-size: var(--text-sm);
        }
        .tv-table th, .tv-table td {
          padding: var(--space-2) var(--space-3);
          border-bottom: 1px solid var(--border);
          text-align: left;
          white-space: nowrap;
          max-width: 24rem;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .tv-table thead th {
          position: sticky;
          top: 0;
          z-index: 1;
          background: var(--surface-2, var(--surface));
          padding: 0;
        }
        .tv-sort {
          all: unset;
          box-sizing: border-box;
          display: flex;
          align-items: center;
          gap: var(--space-2);
          width: 100%;
          padding: var(--space-2) var(--space-3);
          cursor: pointer;
          font-weight: 600;
        }
        .tv-sort:hover { color: var(--accent); }
        .tv-sort:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
        .tv-sort__label { overflow: hidden; text-overflow: ellipsis; }
        .tv-table thead .tv-rownum { padding: var(--space-2) var(--space-3); }
        .tv-rownum { color: var(--text-subtle); font-weight: 400; text-align: right !important; width: 1%; }
        .tv-table tbody tr:hover td, .tv-table tbody tr:hover th { background: var(--surface-2, transparent); }
        .tv-empty { text-align: center !important; color: var(--text-muted); padding: var(--space-5) !important; }
      `}</style>
    </div>
  );
}
