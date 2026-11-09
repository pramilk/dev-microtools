import { describe, it, expect } from 'vitest';
import {
  parseDelimited,
  detectDelimiter,
  padRows,
  columnLabel,
  buildTable,
  sortRows,
  filterRows,
  toCsv,
  toJsonObjects,
  uniqueKeys,
  decodeText,
  MAX_TEXT_LENGTH,
} from './tableData';

const rowsOf = (text: string, delimiter?: Parameters<typeof parseDelimited>[1]) => {
  const result = parseDelimited(text, delimiter);
  if (!result.ok) throw new Error(result.error);
  return result.value.rows;
};

describe('parseDelimited', () => {
  it('parses a simple CSV', () => {
    expect(rowsOf('a,b,c\n1,2,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('handles CRLF, CR and a trailing newline without inventing an empty row', () => {
    expect(rowsOf('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(rowsOf('a,b\r1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('handles quoted fields with delimiters, doubled quotes and line breaks (RFC 4180)', () => {
    const text = 'name,note\n"Smith, Ann","said ""hi"""\n"two\nlines",x';
    expect(rowsOf(text)).toEqual([
      ['name', 'note'],
      ['Smith, Ann', 'said "hi"'],
      ['two\nlines', 'x'],
    ]);
  });

  it('keeps empty fields, including a trailing one', () => {
    expect(rowsOf('a,,c,\n,,,')).toEqual([
      ['a', '', 'c', ''],
      ['', '', '', ''],
    ]);
  });

  it('keeps a quoted empty string as a row cell and a lone quote literally', () => {
    expect(rowsOf('""')).toEqual([['']]);
    expect(rowsOf('5" pipe,x')).toEqual([['5" pipe', 'x']]);
  });

  it('skips completely blank lines', () => {
    expect(rowsOf('a,b\n\n1,2\n\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('strips a leading BOM', () => {
    expect(rowsOf('﻿id,name\n1,x')[0]).toEqual(['id', 'name']);
  });

  it('preserves unicode and emoji', () => {
    expect(rowsOf('名前,emoji\n日本,🌍')).toEqual([
      ['名前', 'emoji'],
      ['日本', '🌍'],
    ]);
  });

  it('reports the delimiter it used and honours an explicit one', () => {
    const auto = parseDelimited('a;b;c\n1;2;3');
    expect(auto.ok && auto.value.delimiter).toBe(';');
    expect(rowsOf('a;b,c', ',')).toEqual([['a;b', 'c']]);
  });

  it('warns about a quote that is never closed, naming the line', () => {
    const result = parseDelimited('a,b\n1,"oops\n2,3');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.warnings[0]).toMatch(/line 2.*never closed/i);
  });

  it('rejects empty and oversized input', () => {
    expect(parseDelimited('  \n ').ok).toBe(false);
    expect(parseDelimited('a'.repeat(MAX_TEXT_LENGTH + 1)).ok).toBe(false);
  });

  it('parses a large file', () => {
    const text = Array.from({ length: 50_000 }, (_, i) => `${i},name${i},"x, ${i}"`).join('\n');
    const rows = rowsOf(text);
    expect(rows).toHaveLength(50_000);
    expect(rows[49_999]).toEqual(['49999', 'name49999', 'x, 49999']);
  });
});

describe('detectDelimiter', () => {
  it('detects comma, semicolon, tab and pipe', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(detectDelimiter('a|b|c\n1|2|3')).toBe('|');
  });

  it('prefers the delimiter that is consistent over one that appears in prose', () => {
    expect(detectDelimiter('id;note\n1;hello, world\n2;fine, thanks')).toBe(';');
  });

  it('falls back to comma for text with no delimiter', () => {
    expect(detectDelimiter('just one column\nof words')).toBe(',');
  });
});

describe('table model', () => {
  it('labels columns like a spreadsheet', () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnLabel)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('pads ragged rows', () => {
    expect(padRows([['a'], ['b', 'c', 'd']])).toEqual([
      ['a', '', ''],
      ['b', 'c', 'd'],
    ]);
  });

  it('uses the first row as headers, naming blank headers by column', () => {
    const table = buildTable([['id', '', 'name'], ['1', '2', '3']], true);
    expect(table.headers).toEqual(['id', 'B', 'name']);
    expect(table.body).toEqual([['1', '2', '3']]);
  });

  it('names columns A, B, C when there is no header row', () => {
    const table = buildTable([['1', '2'], ['3', '4']], false);
    expect(table.headers).toEqual(['A', 'B']);
    expect(table.body).toHaveLength(2);
  });
});

describe('sortRows', () => {
  const body = [['b', '10'], ['a', '9'], ['c', ''], ['d', '100']];

  it('sorts numbers numerically, not alphabetically', () => {
    expect(sortRows(body, 1, 'asc').map((r) => r[1])).toEqual(['9', '10', '100', '']);
  });

  it('keeps blanks last in both directions', () => {
    expect(sortRows(body, 1, 'desc').map((r) => r[1])).toEqual(['100', '10', '9', '']);
  });

  it('sorts text naturally and case-insensitively', () => {
    const rows = [['item10'], ['Item2'], ['item1']];
    expect(sortRows(rows, 0, 'asc').map((r) => r[0])).toEqual(['item1', 'Item2', 'item10']);
  });

  it('is stable for equal values and does not mutate its input', () => {
    const rows = [['x', '1'], ['y', '1'], ['z', '1']];
    const copy = rows.map((r) => [...r]);
    expect(sortRows(rows, 1, 'asc').map((r) => r[0])).toEqual(['x', 'y', 'z']);
    expect(rows).toEqual(copy);
  });
});

describe('filterRows', () => {
  const body = [['Alice', 'NY'], ['Bob', 'LA'], ['alina', 'SF']];

  it('matches any cell, ignoring case', () => {
    expect(filterRows(body, 'ali').map((r) => r[0])).toEqual(['Alice', 'alina']);
    expect(filterRows(body, 'la')).toEqual([['Bob', 'LA']]);
  });

  it('returns every row for an empty query and none when nothing matches', () => {
    expect(filterRows(body, '  ')).toHaveLength(3);
    expect(filterRows(body, 'zzz')).toEqual([]);
  });
});

describe('exports', () => {
  it('quotes only the fields that need it and round-trips through the parser', () => {
    const rows = [['a', 'b,c'], ['say "hi"', 'two\nlines'], [' pad ', '']];
    const csv = toCsv(rows);
    expect(csv).toBe('a,"b,c"\n"say ""hi""","two\nlines"\n" pad ",');
    expect(rowsOf(csv)).toEqual(rows);
  });

  it('uses the chosen delimiter when quoting', () => {
    expect(toCsv([['a;b', 'c']], ';')).toBe('"a;b";c');
  });

  it('builds JSON objects with unique, non-empty keys', () => {
    expect(uniqueKeys(['id', 'id', '', 'id'])).toEqual(['id', 'id_2', 'column_3', 'id_3']);
    expect(JSON.parse(toJsonObjects(['n', 'n'], [['1', '2'], ['3']]))).toEqual([
      { n: '1', n_2: '2' },
      { n: '3', n_2: '' },
    ]);
  });
});

describe('decodeText', () => {
  it('decodes UTF-8', () => {
    expect(decodeText(new TextEncoder().encode('café 日本'))).toEqual({ text: 'café 日本', encoding: 'utf-8' });
  });

  it('falls back to Windows-1252 for legacy exports', () => {
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toEqual({ text: 'café', encoding: 'windows-1252' });
  });
});
