import { type ToolResult, ok, err, messageFrom } from './result';

/**
 * Reads `.xlsx` workbooks into plain string tables, and works out what kind of file a
 * dropped file is. The unzip and XML parsing come from `read-excel-file` (its main-thread
 * "universal" build, dynamically imported on first use) — an .xlsx is a zip of XML parts and
 * is not something to hand-roll. Output is plain `string[][]` so the viewer never depends on
 * the library's types.
 */

export interface SheetTable {
  name: string;
  rows: string[][];
}

export interface Workbook {
  sheets: SheetTable[];
}

/** Bounds the unzip + parse on the main thread. */
export const MAX_WORKBOOK_BYTES = 25 * 1024 * 1024;

export type FileKind = 'text' | 'xlsx' | 'xls' | 'unknown';

const TEXT_EXTENSIONS = /\.(csv|tsv|tab|txt|psv)$/i;
const XLSX_EXTENSIONS = /\.(xlsx|xlsm)$/i;

/**
 * Decides how to read a file. Magic bytes win over the extension: a renamed file is read by
 * what it is. A zip ("PK") is treated as xlsx; the legacy OLE container (which also holds
 * password-protected modern workbooks) is reported as `xls`.
 */
export function detectFileKind(name: string, head: Uint8Array): FileKind {
  if (head[0] === 0x50 && head[1] === 0x4b) return 'xlsx';
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return 'xls';
  if (XLSX_EXTENSIONS.test(name)) return 'unknown'; // claims to be a workbook but is not a zip
  if (/\.xls$/i.test(name)) return 'unknown';
  if (TEXT_EXTENSIONS.test(name)) return 'text';
  // No telling extension: treat as text unless it contains NUL bytes (i.e. is binary).
  return head.includes(0) ? 'unknown' : 'text';
}

export function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const iso = value.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

export async function readWorkbook(buffer: ArrayBuffer): Promise<ToolResult<Workbook>> {
  if (buffer.byteLength === 0) return err('This file is empty.');
  if (buffer.byteLength > MAX_WORKBOOK_BYTES) {
    return err(
      `This workbook is ${(buffer.byteLength / 1024 / 1024).toFixed(1)} MB, over the ${MAX_WORKBOOK_BYTES / 1024 / 1024} MB limit for opening in the browser. Export the sheet you need as CSV instead.`
    );
  }

  try {
    const { default: readXlsxFile } = await import('read-excel-file/universal');
    const sheets = await readXlsxFile(buffer);
    if (sheets.length === 0) return err('This workbook has no sheets.');
    return ok({
      sheets: sheets.map((sheet) => ({
        name: sheet.sheet,
        rows: sheet.data.map((row) => row.map(cellToString)),
      })),
    });
  } catch (error) {
    return err(`Could not read this workbook: ${messageFrom(error, 'it does not look like a valid .xlsx file')}. Only .xlsx files are supported, not the older .xls format.`);
  }
}
