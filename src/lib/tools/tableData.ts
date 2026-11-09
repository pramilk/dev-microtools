import { type ToolResult, ok, err } from './result';

/**
 * Pure logic for the CSV / Excel viewer: a strict RFC 4180 parser with delimiter detection,
 * plus the sort, filter and export helpers the table needs. No DOM, no framework.
 */

export type Delimiter = ',' | ';' | '\t' | '|';

export const DELIMITERS: readonly Delimiter[] = [',', ';', '\t', '|'];

export const DELIMITER_LABELS: Record<Delimiter, string> = {
  ',': 'Comma (,)',
  ';': 'Semicolon (;)',
  '\t': 'Tab',
  '|': 'Pipe (|)',
};

/** Bounds the synchronous parse on the main thread. */
export const MAX_TEXT_LENGTH = 10_000_000;

export interface ParsedTable {
  rows: string[][];
  delimiter: Delimiter;
  warnings: string[];
}

const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/**
 * Picks the delimiter that splits the first lines most consistently. A delimiter wins by
 * appearing the same (non-zero) number of times on as many lines as possible; ties go to
 * comma, then semicolon, tab, pipe. Falls back to comma when nothing splits at all.
 */
export function detectDelimiter(text: string): Delimiter {
  const lines = stripBom(text)
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim() !== '')
    .slice(0, 12);
  let best: Delimiter = ',';
  let bestScore = 0;
  for (const delimiter of DELIMITERS) {
    const counts = lines.map((line) => line.split(delimiter).length - 1);
    const frequency = new Map<number, number>();
    for (const count of counts) frequency.set(count, (frequency.get(count) ?? 0) + 1);
    let modeCount = 0;
    let modeFrequency = 0;
    for (const [count, times] of frequency) {
      if (count > 0 && (times > modeFrequency || (times === modeFrequency && count > modeCount))) {
        modeCount = count;
        modeFrequency = times;
      }
    }
    const score = modeFrequency * 1000 + modeCount;
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  }
  return best;
}

/**
 * Parses delimited text. Handles quoted fields, doubled quotes, delimiters and line breaks
 * inside quotes, CRLF / LF / CR endings and a leading BOM. A stray quote inside an unquoted
 * field is kept literally. Completely blank lines are skipped.
 */
export function parseDelimited(text: string, delimiter: Delimiter | 'auto' = 'auto'): ToolResult<ParsedTable> {
  if (text.trim() === '') return err('Paste some CSV text or choose a file.');
  if (text.length > MAX_TEXT_LENGTH) {
    return err(
      `This is too large to display in the browser (${text.length.toLocaleString()} characters, limit ${MAX_TEXT_LENGTH.toLocaleString()}). Split it into smaller files first.`
    );
  }

  const source = stripBom(text);
  const used = delimiter === 'auto' ? detectDelimiter(source) : delimiter;
  const warnings: string[] = [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldWasQuoted = false;
  let line = 1;
  let quoteStartLine = 0;

  const endField = () => {
    row.push(field);
    field = '';
    fieldWasQuoted = false;
  };
  const endRow = () => {
    // A line with nothing on it is blank, not a row — but a quoted "" is a real (empty) cell.
    const blank = row.length === 0 && field === '' && !fieldWasQuoted;
    endField();
    if (!blank) rows.push(row);
    row = [];
  };

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line += 1;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '' && !fieldWasQuoted) {
      inQuotes = true;
      fieldWasQuoted = true;
      quoteStartLine = line;
    } else if (ch === used) {
      endField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      line += 1;
      endRow();
    } else {
      field += ch;
    }
  }
  if (inQuotes) {
    warnings.push(
      `A quoted field that starts on line ${quoteStartLine} is never closed, so the rest of the file was read as part of it. Check for a missing closing quote.`
    );
  }
  if (field !== '' || row.length > 0 || fieldWasQuoted) endRow();

  if (rows.length === 0) return err('No rows were found in this text.');
  return ok({ rows, delimiter: used, warnings });
}

/** Pads every row to the widest row so a ragged file still forms a rectangle. */
export function padRows(rows: readonly (readonly string[])[]): string[][] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  return rows.map((row) => (row.length === width ? [...row] : [...row, ...Array<string>(width - row.length).fill('')]));
}

/** Spreadsheet-style column label: 0 → A, 25 → Z, 26 → AA. */
export function columnLabel(index: number): string {
  let label = '';
  let n = index;
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

export interface TableModel {
  headers: string[];
  body: string[][];
  columns: number;
}

/** Splits padded rows into headers and body. Without a header row, columns are named A, B, C… */
export function buildTable(rows: readonly (readonly string[])[], hasHeader: boolean): TableModel {
  const padded = padRows(rows);
  const columns = padded[0]?.length ?? 0;
  if (hasHeader && padded.length > 0) {
    const [first, ...rest] = padded as [string[], ...string[][]];
    return { headers: first.map((h, i) => (h.trim() === '' ? columnLabel(i) : h)), body: rest, columns };
  }
  return { headers: Array.from({ length: columns }, (_, i) => columnLabel(i)), body: padded, columns };
}

export type SortDirection = 'asc' | 'desc';

const asNumber = (value: string): number | null => {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Stable sort of body rows by one column: numbers numerically, other text naturally; blanks always last. */
export function sortRows(body: readonly string[][], column: number, direction: SortDirection): string[][] {
  const sign = direction === 'asc' ? 1 : -1;
  return body
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const av = a.row[column] ?? '';
      const bv = b.row[column] ?? '';
      const aBlank = av.trim() === '';
      const bBlank = bv.trim() === '';
      if (aBlank || bBlank) {
        if (aBlank && bBlank) return a.index - b.index;
        return aBlank ? 1 : -1;
      }
      const an = asNumber(av);
      const bn = asNumber(bv);
      const compared = an !== null && bn !== null ? an - bn : collator.compare(av, bv);
      return compared !== 0 ? compared * sign : a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** Rows where any cell contains `query`, ignoring case. An empty query returns every row. */
export function filterRows(body: readonly string[][], query: string): string[][] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...body];
  return body.filter((row) => row.some((cell) => cell.toLowerCase().includes(needle)));
}

/** Serialises rows as CSV, quoting only the fields that need it. */
export function toCsv(rows: readonly (readonly string[])[], delimiter: Delimiter = ','): string {
  const quote = (value: string): string =>
    value.includes(delimiter) || /["\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;
  return rows.map((row) => row.map(quote).join(delimiter)).join('\n');
}

/** Header names made usable as object keys: blanks become column_N and repeats get _2, _3… */
export function uniqueKeys(headers: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((header, index) => {
    const base = header.trim() === '' ? `column_${index + 1}` : header;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
}

/** The table as a JSON array of objects, one per row. Values stay strings, exactly as shown. */
export function toJsonObjects(headers: readonly string[], body: readonly (readonly string[])[]): string {
  const keys = uniqueKeys(headers);
  const objects = body.map((row) => Object.fromEntries(keys.map((key, i) => [key, row[i] ?? ''])));
  return JSON.stringify(objects, null, 2);
}

/**
 * Decodes file bytes as UTF-8, falling back to Windows-1252 for the many legacy exports
 * (older Excel "CSV" files) that are not valid UTF-8.
 */
export function decodeText(bytes: Uint8Array): { text: string; encoding: 'utf-8' | 'windows-1252' } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}
