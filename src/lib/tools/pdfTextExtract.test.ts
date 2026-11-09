import { describe, it, expect } from 'vitest';
import {
  assemblePageTexts,
  bodyFontSize,
  buildBlocks,
  explainPdfJsError,
  outputFileName,
  pageToPlainText,
  pagesToOcr,
  plural,
  runsFromPdfJsItems,
  textStats,
  type PageContent,
  type TextRun,
} from './pdfTextExtract';

/** One line of text as a single run, at a baseline `y`. */
const line = (text: string, y: number, options: Partial<TextRun> = {}): TextRun => ({ text, x: 56, y, width: text.length * 5.5, size: 11, mono: false, ...options });

const page = (...runs: TextRun[]): PageContent => ({ runs });

describe('runsFromPdfJsItems', () => {
  it('converts pdf.js items, using the font style to flag fixed-width text', () => {
    const runs = runsFromPdfJsItems(
      [
        { str: 'Hello', transform: [11, 0, 0, 11, 56, 700], width: 28, fontName: 'g_f1' },
        { str: 'npm test', transform: [10, 0, 0, 10, 72, 600], width: 40, fontName: 'g_f2' },
      ],
      { g_f1: { fontFamily: 'sans-serif' }, g_f2: { fontFamily: 'monospace' } }
    );
    expect(runs).toEqual([
      { text: 'Hello', x: 56, y: 700, width: 28, size: 11, mono: false },
      { text: 'npm test', x: 72, y: 600, width: 40, size: 10, mono: true },
    ]);
  });

  it('drops empty strings, malformed transforms and non-finite geometry', () => {
    expect(
      runsFromPdfJsItems(
        [
          { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0 },
          { str: 'x', transform: [1, 0], width: 1 },
          { str: 'nan', transform: [1, 0, 0, 1, Number.NaN, 0], width: 1 },
          { str: 'zero size', transform: [0, 0, 0, 0, 1, 1], width: 1 },
        ],
        {}
      )
    ).toEqual([]);
  });

  it('measures size from a rotated or skewed transform', () => {
    const [run] = runsFromPdfJsItems([{ str: 'rot', transform: [0, 12, -12, 0, 10, 10], width: 20 }], {});
    expect(run?.size).toBeCloseTo(12);
  });
});

describe('bodyFontSize', () => {
  it('is the size with the most characters, not the largest', () => {
    const pages = [page(line('A big title', 700, { size: 26 }), line('Lots of ordinary body text lives here.', 650), line('And a bit more of it follows.', 635))];
    expect(bodyFontSize(pages)).toBe(11);
  });

  it('falls back to 12 for an empty document', () => {
    expect(bodyFontSize([])).toBe(12);
  });
});

describe('buildBlocks', () => {
  it('joins wrapped lines into one paragraph and splits on a larger gap', () => {
    const blocks = buildBlocks([page(line('The first line of one', 700), line('paragraph that wraps.', 686), line('A second paragraph.', 640))]);
    expect(blocks).toEqual([
      { type: 'paragraph', text: 'The first line of one paragraph that wraps.' },
      { type: 'paragraph', text: 'A second paragraph.' },
    ]);
  });

  it('removes the hyphen from a word split across a line break', () => {
    const [block] = buildBlocks([page(line('This is an exam-', 700), line('ple of wrapping.', 686))]);
    expect(block).toEqual({ type: 'paragraph', text: 'This is an example of wrapping.' });
  });

  it('keeps the hyphen when the next line starts upper-case', () => {
    const [block] = buildBlocks([page(line('A well-', 700), line('Known thing.', 686))]);
    expect(block).toEqual({ type: 'paragraph', text: 'A well- Known thing.' });
  });

  it('turns larger text into headings, with the biggest size as level 1', () => {
    const blocks = buildBlocks([
      page(
        line('Title', 760, { size: 26 }),
        line('Section', 700, { size: 17 }),
        line('Plenty of body text sits under the heading so that it dominates.', 670),
        line('More body text to make eleven points the body size.', 654)
      ),
    ]);
    expect(blocks.slice(0, 2)).toEqual([
      { type: 'heading', level: 1, text: 'Title' },
      { type: 'heading', level: 2, text: 'Section' },
    ]);
    expect(blocks[2]?.type).toBe('paragraph');
  });

  it('merges a heading that wraps onto two lines of the same size', () => {
    const blocks = buildBlocks([
      page(line('A very long heading that', 760, { size: 20 }), line('wraps onto a second line', 736, { size: 20 }), line('Body text follows here and is the most common size by far.', 690)),
    ]);
    expect(blocks[0]).toEqual({ type: 'heading', level: 1, text: 'A very long heading that wraps onto a second line' });
  });

  it('never makes a monospace line or a very long line a heading', () => {
    const long = 'x'.repeat(200);
    const blocks = buildBlocks([page(line('body text body text body text', 700), line(long, 650, { size: 20 }), line('big code', 600, { size: 20, mono: true }))]);
    expect(blocks.some((b) => b.type === 'heading')).toBe(false);
  });

  it('builds bulleted and numbered lists, joining continuation lines', () => {
    const blocks = buildBlocks([
      page(
        line('• First item that is long', 700, { x: 72 }),
        line('and continues here', 686, { x: 84 }),
        line('• Second item', 672, { x: 72 }),
        line('1. Step one', 620, { x: 72 }),
        line('2. Step two', 606, { x: 72 })
      ),
    ]);
    expect(blocks).toEqual([
      { type: 'list', ordered: false, items: ['First item that is long and continues here', 'Second item'] },
      { type: 'list', ordered: true, items: ['Step one', 'Step two'] },
    ]);
  });

  it('accepts dash bullets and lettered items', () => {
    const blocks = buildBlocks([page(line('- alpha', 700), line('- beta', 686), line('a) gamma', 640), line('b) delta', 626))]);
    expect(blocks).toEqual([
      { type: 'list', ordered: false, items: ['alpha', 'beta'] },
      { type: 'list', ordered: true, items: ['gamma', 'delta'] },
    ]);
  });

  it('groups consecutive monospace lines into one code block', () => {
    const blocks = buildBlocks([page(line('Run:', 700), line('npm run build', 678, { mono: true, size: 10 }), line('npm run test', 664, { mono: true, size: 10 }))]);
    expect(blocks).toEqual([
      { type: 'paragraph', text: 'Run:' },
      { type: 'code', text: 'npm run build\nnpm run test' },
    ]);
  });

  it('inserts a space between fragments on one line when there is a gap, and none when they touch', () => {
    const blocks = buildBlocks([
      page(
        { text: 'Hel', x: 56, y: 700, width: 16.5, size: 11, mono: false },
        { text: 'lo', x: 72.5, y: 700, width: 11, size: 11, mono: false },
        { text: 'world', x: 100, y: 700, width: 27.5, size: 11, mono: false }
      ),
    ]);
    expect(blocks).toEqual([{ type: 'paragraph', text: 'Hello world' }]);
  });

  it('carries a sentence across a page break when the next page starts lower-case', () => {
    const blocks = buildBlocks([page(line('The sentence is not', 100)), page(line('finished yet.', 780))]);
    expect(blocks).toEqual([{ type: 'paragraph', text: 'The sentence is not finished yet.' }]);
  });

  it('does not merge across a page break after a finished sentence', () => {
    const blocks = buildBlocks([page(line('That is the end.', 100)), page(line('new page starts.', 780))]);
    expect(blocks).toHaveLength(2);
  });

  it('returns nothing for an empty or whitespace-only document', () => {
    expect(buildBlocks([])).toEqual([]);
    expect(buildBlocks([page(line('   ', 700))])).toEqual([]);
  });

  it('handles Unicode text and a very large document without losing lines', () => {
    const unicode = buildBlocks([page(line('Zażółć gęślą jaźń — 日本語 — 😀', 700))]);
    expect(unicode).toEqual([{ type: 'paragraph', text: 'Zażółć gęślą jaźń — 日本語 — 😀' }]);

    const many = Array.from({ length: 5000 }, (_, i) => line(`Paragraph number ${i}.`, 10_000 - i * 40));
    expect(buildBlocks([page(...many)])).toHaveLength(5000);
  });
});

describe('tables', () => {
  const cell = (text: string, x: number, y: number): TextRun => ({ text, x, y, width: text.length * 5.5, size: 11, mono: false });
  const row = (y: number, ...cells: string[]) => cells.map((text, i) => cell(text, 56 + i * 150, y));

  it('rebuilds rows of well-separated cells as a table', () => {
    const blocks = buildBlocks([page(...row(700, 'Item', 'Qty', 'Price'), ...row(684, 'Widget', '4', '$9.00'), ...row(668, 'Gadget', '10', '$2.50'))]);
    expect(blocks).toEqual([
      {
        type: 'table',
        rows: [
          ['Item', 'Qty', 'Price'],
          ['Widget', '4', '$9.00'],
          ['Gadget', '10', '$2.50'],
        ],
      },
    ]);
  });

  it('keeps ordinary text around a table in order', () => {
    const blocks = buildBlocks([page(line('Before the table.', 740), ...row(700, 'A', 'B'), ...row(684, 'C', 'D'), line('After the table.', 600))]);
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'paragraph']);
  });

  it('treats a single widely spaced line as text, not a one-row table', () => {
    expect(buildBlocks([page(...row(700, 'Left', 'Right'))])).toEqual([{ type: 'paragraph', text: 'Left Right' }]);
  });

  it('starts a new table when the column count changes', () => {
    const blocks = buildBlocks([page(...row(700, 'A', 'B'), ...row(684, 'C', 'D'), ...row(668, 'E', 'F', 'G'), ...row(652, 'H', 'I', 'J'))]);
    expect(blocks.filter((b) => b.type === 'table')).toHaveLength(2);
  });

  it('does not mistake normal word spacing for cells', () => {
    const blocks = buildBlocks([page(cell('Hello', 56, 700), cell('world', 90, 700), cell('again', 125, 700))]);
    expect(blocks).toEqual([{ type: 'paragraph', text: 'Hello world again' }]);
  });
});

describe('pageToPlainText', () => {
  it('joins blocks with blank lines and keeps list markers', () => {
    const text = pageToPlainText(page(line('• one', 700), line('• two', 686), line('Closing words.', 640)));
    expect(text).toBe('• one\n• two\n\nClosing words.');
  });
});

describe('textStats', () => {
  it('lists pages without any text, counting only visible characters', () => {
    const stats = textStats([page(line('hi there', 700)), page(), page(line('   ', 700))]);
    expect(stats).toEqual({ pageCount: 3, textlessPages: [2, 3], characters: 7 });
  });
});

describe('pagesToOcr', () => {
  it('reads only text-less pages unless every page is requested', () => {
    expect(pagesToOcr({ pageCount: 4, textlessPages: [2, 4] }, false)).toEqual([2, 4]);
    expect(pagesToOcr({ pageCount: 3, textlessPages: [2] }, true)).toEqual([1, 2, 3]);
  });
});

describe('assemblePageTexts', () => {
  it('adds page separators only for multi-page documents', () => {
    expect(assemblePageTexts(['one', 'two'], true)).toBe('--- Page 1 ---\n\none\n\n--- Page 2 ---\n\ntwo');
    expect(assemblePageTexts(['only'], true)).toBe('only');
  });

  it('skips empty pages when separators are off', () => {
    expect(assemblePageTexts(['one', '', 'three'], false)).toBe('one\n\nthree');
  });
});

describe('helpers', () => {
  it('names output files after the PDF', () => {
    expect(outputFileName('Annual Report.PDF', 'docx')).toBe('Annual Report.docx');
    expect(outputFileName('.pdf', 'md')).toBe('document.md');
  });

  it('pluralises', () => {
    expect(plural(1, 'page')).toBe('1 page');
    expect(plural(1200, 'page')).toBe('1,200 pages');
    expect(plural(2, 'copy', 'copies')).toBe('2 copies');
  });

  it('explains pdf.js errors in plain language', () => {
    expect(explainPdfJsError(Object.assign(new Error('No password given'), { name: 'PasswordException' }))).toMatch(/Unlock PDF/);
    expect(explainPdfJsError(Object.assign(new Error('x'), { name: 'InvalidPDFException' }))).toMatch(/couldn’t be read as a PDF/);
    expect(explainPdfJsError(new Error('boom'))).toMatch(/\(boom\)/);
    expect(explainPdfJsError('weird')).toMatch(/couldn’t be read as a PDF/);
  });
});
