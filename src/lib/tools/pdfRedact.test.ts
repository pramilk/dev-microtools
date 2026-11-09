import { describe, it, expect } from 'vitest';
import {
  MAX_BOXES,
  addBoxes,
  boxFromCorners,
  describeBoxCount,
  findMatchBoxes,
  pagesWithBoxes,
  redactedFileName,
  searchBoxes,
  searchPattern,
  type RedactionBox,
} from './pdfRedact';
import type { PageContent, TextRun } from './pdfTextExtract';

const run = (text: string, x: number, y: number, width = text.length * 6, size = 12): TextRun => ({ text, x, y, width, size, mono: false });
const page = (...runs: TextRun[]): PageContent => ({ runs, width: 600, height: 800 });

describe('boxFromCorners', () => {
  it('orders the corners and clamps to the page', () => {
    const box = boxFromCorners(2, 0.6, 0.5, 0.2, -0.3);
    expect(box).toMatchObject({ page: 2, x: 0.2, y: 0, h: 0.5 });
    expect(box?.w).toBeCloseTo(0.4);
    expect(boxFromCorners(0, 0.5, 0.5, 1.7, 0.9)).toEqual({ page: 0, x: 0.5, y: 0.5, w: 0.5, h: 0.4 });
  });

  it('rejects a click or a sliver as an accident', () => {
    expect(boxFromCorners(0, 0.5, 0.5, 0.5, 0.5)).toBeNull();
    expect(boxFromCorners(0, 0.1, 0.1, 0.9, 0.1001)).toBeNull();
  });
});

describe('addBoxes', () => {
  const a: RedactionBox = { page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.1 };

  it('skips exact duplicates', () => {
    expect(addBoxes([a], [a, { ...a, x: 0.5 }])).toHaveLength(2);
  });

  it('stops at the cap', () => {
    const many = Array.from({ length: MAX_BOXES + 50 }, (_, i) => ({ page: 0, x: (i % 100) / 200, y: Math.floor(i / 100) / 200, w: 0.01, h: 0.01 }));
    expect(addBoxes([], many)).toHaveLength(MAX_BOXES);
  });
});

describe('pagesWithBoxes', () => {
  it('lists each page once, in order', () => {
    const box = (p: number): RedactionBox => ({ page: p, x: 0, y: 0, w: 0.1, h: 0.1 });
    expect(pagesWithBoxes([box(3), box(1), box(3)])).toEqual([1, 3]);
    expect(pagesWithBoxes([])).toEqual([]);
  });
});

describe('searchPattern', () => {
  it('requires text for a text search', () => {
    const result = searchPattern({ kind: 'text', query: '   ', caseSensitive: false });
    expect(result.ok).toBe(false);
  });

  it('escapes regex characters and tolerates different spacing', () => {
    const result = searchPattern({ kind: 'text', query: 'a.b (c)', caseSensitive: false });
    if (!result.ok) throw new Error(result.error);
    expect('A.B   (C) and axb (c)'.match(result.value)).toEqual(['A.B   (C)']);
  });

  it('honours case sensitivity', () => {
    const sensitive = searchPattern({ kind: 'text', query: 'Secret', caseSensitive: true });
    if (!sensitive.ok) throw new Error(sensitive.error);
    expect('secret Secret SECRET'.match(sensitive.value)).toEqual(['Secret']);
  });

  it('matches emails, phone numbers and long numbers', () => {
    const find = (kind: 'email' | 'phone' | 'digits', text: string) => {
      const result = searchPattern({ kind, query: '', caseSensitive: false });
      if (!result.ok) throw new Error(result.error);
      return text.match(result.value);
    };
    expect(find('email', 'mail ada.l+x@example.co.uk now')).toEqual(['ada.l+x@example.co.uk']);
    expect(find('phone', 'call +1 (555) 010-2368 or 555.010.2368 today')).toEqual(['+1 (555) 010-2368', '555.010.2368']);
    expect(find('digits', 'card 4929123456781234, year 2026')).toEqual(['4929123456781234']);
  });

  it('does not take a short number or a plain word for a phone number', () => {
    const result = searchPattern({ kind: 'phone', query: '', caseSensitive: false });
    if (!result.ok) throw new Error(result.error);
    expect('page 12 of 340 in 2026'.match(result.value)).toBeNull();
  });
});

describe('findMatchBoxes', () => {
  it('boxes a match inside a run, in page fractions with the origin at the top left', () => {
    const pages = [page(run('Email: ada@example.com', 60, 700, 132))];
    const pattern = searchPattern({ kind: 'email', query: '', caseSensitive: false });
    if (!pattern.ok) throw new Error(pattern.error);
    const [box] = findMatchBoxes(pages, pattern.value);
    expect(box).toBeDefined();
    if (!box) return;
    expect(box.page).toBe(0);
    // "Email: " is 7 of 22 characters, so the match starts a third of the way along the run.
    expect(box.x * 600).toBeCloseTo(60 + (132 * 7) / 22 - 1, 0);
    expect((box.x + box.w) * 600).toBeCloseTo(60 + 132 + 1, 0);
    // The baseline is at 700 of 800 from the bottom, so the box sits around 100 from the top.
    expect(box.y * 800).toBeGreaterThan(80);
    expect((box.y + box.h) * 800).toBeLessThan(110);
  });

  it('finds a match split across two runs on one line, with one box per run', () => {
    const pages = [page(run('Contact ada@exa', 60, 700, 90), run('mple.com today', 150, 700, 84))];
    const pattern = searchPattern({ kind: 'email', query: '', caseSensitive: false });
    if (!pattern.ok) throw new Error(pattern.error);
    expect(findMatchBoxes(pages, pattern.value)).toHaveLength(2);
  });

  it('does not match across separate lines', () => {
    const pages = [page(run('first line ends with ada@', 60, 700), run('example.com starts the next', 60, 680))];
    const pattern = searchPattern({ kind: 'email', query: '', caseSensitive: false });
    if (!pattern.ok) throw new Error(pattern.error);
    expect(findMatchBoxes(pages, pattern.value)).toEqual([]);
  });

  it('marks every page a term appears on', () => {
    const pages = [page(run('secret one', 60, 700)), page(run('nothing', 60, 700)), page(run('a SECRET here', 60, 700))];
    const result = searchBoxes(pages, { kind: 'text', query: 'secret', caseSensitive: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.map((box) => box.page)).toEqual([0, 2]);
  });

  it('ignores pages whose size is unknown and pages with no text', () => {
    const pattern = searchPattern({ kind: 'digits', query: '', caseSensitive: false });
    if (!pattern.ok) throw new Error(pattern.error);
    expect(findMatchBoxes([{ runs: [run('123456789', 0, 0)] }, page()], pattern.value)).toEqual([]);
  });

  it('keeps boxes inside the page when text sits at the edge', () => {
    const pages = [page(run('edge 123456789', 590, 2, 120, 12))];
    const result = searchBoxes(pages, { kind: 'digits', query: '', caseSensitive: false });
    if (!result.ok) throw new Error(result.error);
    for (const box of result.value) {
      expect(box.x + box.w).toBeLessThanOrEqual(1);
      expect(box.y + box.h).toBeLessThanOrEqual(1);
    }
  });

  it('returns an error rather than boxes for an empty query', () => {
    expect(searchBoxes([page(run('x', 0, 0))], { kind: 'text', query: '', caseSensitive: false }).ok).toBe(false);
  });

  it('handles a very large document', () => {
    const pages = Array.from({ length: 200 }, () => page(...Array.from({ length: 40 }, (_, i) => run(`row ${i} id 123456789012`, 40, 780 - i * 18))));
    const result = searchBoxes(pages, { kind: 'digits', query: '', caseSensitive: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.value).toHaveLength(8000);
  });
});

describe('naming and wording', () => {
  it('names the output after the source', () => {
    expect(redactedFileName('Contract.PDF')).toBe('Contract-redacted.pdf');
    expect(redactedFileName('.pdf')).toBe('document-redacted.pdf');
  });

  it('describes counts', () => {
    expect(describeBoxCount(1, 1)).toBe('1 box on 1 page');
    expect(describeBoxCount(1200, 3)).toBe('1,200 boxes on 3 pages');
  });
});
