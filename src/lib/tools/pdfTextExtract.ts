/**
 * Pure text-structure analysis shared by PDF to Word, PDF to Markdown and PDF to Text.
 *
 * A PDF stores text as positioned fragments, not as paragraphs: there is no "heading" or "list"
 * in the file. This module rebuilds that structure from what is observable — position, font
 * size, bold/italic and a monospace hint — which is inherently best-effort. It has no DOM,
 * pdf.js or framework imports; `islands/shared/pdfTextContent.ts` feeds it pdf.js output.
 */

/** One positioned piece of text. Coordinates are PDF-style: origin bottom-left, y grows upwards. */
export interface TextRun {
  text: string;
  x: number;
  y: number;
  width: number;
  /** Font size in points. */
  size: number;
  /** The font is a fixed-width face (Courier, Consolas, ...). */
  mono: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** A serif face (Times, Georgia, ...). */
  serif?: boolean;
}

/** A picture on a page, in the page as displayed (origin bottom-left, points). */
export interface PageImage {
  x: number;
  y: number;
  width: number;
  height: number;
  /** PNG bytes. */
  bytes: Uint8Array;
}

export interface PageContent {
  runs: TextRun[];
  /** The page's size in points (rotation applied), when the reader supplied it. */
  width?: number;
  height?: number;
  images?: PageImage[];
  /** The page's drawings (logos, diagrams, borders, shapes) with all text left out, as one transparent picture the size of the page. */
  background?: PageImage;
  /** Names of the fonts the page uses, when the reader could look them up. */
  fontNames?: string[];
  /** Why fonts, pictures or drawings could not be read for this page, when something went wrong. */
  richError?: string;
}

/** A stretch of text with one style. */
export interface Span {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export type DocBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: 'paragraph'; text: string; spans?: Span[] }
  | { type: 'list'; ordered: boolean; items: string[]; itemSpans?: Span[][]; levels?: number[]; start?: number }
  | { type: 'code'; text: string }
  | { type: 'table'; rows: string[][] }
  | { type: 'image'; image: PageImage };

export interface TextStats {
  pageCount: number;
  /** 1-based numbers of pages that carry no extractable text (scans, images, blank pages). */
  textlessPages: number[];
  characters: number;
}

/** The slice of pdf.js's `TextItem` this module reads — declared structurally so tests need no pdf.js. */
export interface PdfJsTextItem {
  str: string;
  transform: number[];
  width: number;
  fontName?: string;
}

export interface PdfJsTextStyle {
  fontFamily?: string;
}

export interface FontTraits {
  bold: boolean;
  italic: boolean;
}

/** Works out bold and italic from a font's PostScript name (`ABCDEF+Arial-BoldItalicMT`). */
export function traitsFromFontName(name: string): FontTraits {
  return {
    bold: /bold|black|heavy|semibold|demibold|extrabold/i.test(name),
    italic: /italic|oblique/i.test(name),
  };
}

/** Converts pdf.js text items into runs, dropping empty fragments and non-finite geometry. */
export function runsFromPdfJsItems(
  items: readonly PdfJsTextItem[],
  styles: Readonly<Record<string, PdfJsTextStyle>>,
  fonts: Readonly<Record<string, FontTraits>> = {}
): TextRun[] {
  const runs: TextRun[] = [];
  for (const item of items) {
    // pdf.js also emits a wide, whitespace-only item across every gap between columns; dropping those
    // leaves the real gap visible, which is what table and column detection measure.
    if (typeof item.str !== 'string' || item.str.trim() === '' || item.transform.length < 6) continue;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform;
    const size = Math.hypot(c, d) || Math.hypot(a, b);
    if (![e, f, size, item.width].every(Number.isFinite) || size <= 0) continue;
    const family = item.fontName ? (styles[item.fontName]?.fontFamily ?? '') : '';
    const traits = item.fontName ? fonts[item.fontName] : undefined;
    const run: TextRun = { text: item.str, x: e, y: f, width: Math.abs(item.width), size, mono: /mono|courier|consolas/i.test(family) };
    if (traits?.bold) run.bold = true;
    if (traits?.italic) run.italic = true;
    if (/serif/i.test(family) && !/sans/i.test(family)) run.serif = true;
    runs.push(run);
  }
  return runs;
}

// ----------------------------------------------------------------------------- spans

export function plainText(spans: readonly Span[]): string {
  return spans.map((span) => span.text).join('');
}

export function hasStyle(spans: readonly Span[]): boolean {
  return spans.some((span) => span.bold || span.italic || span.underline);
}

const sameStyle = (a: Span, b: Span) => !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline;

/** Merges neighbours of one style, collapses spaces across span boundaries and trims both ends. */
export function normalizeSpans(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const span of spans) {
    let text = span.text.replace(/\s+/g, ' ');
    const before = out[out.length - 1];
    if (before && before.text.endsWith(' ') && text.startsWith(' ')) text = text.slice(1);
    if (text === '') continue;
    if (before && sameStyle(before, span)) before.text += text;
    else out.push({ ...span, text });
  }
  const first = out[0];
  if (first) first.text = first.text.trimStart();
  const last = out[out.length - 1];
  if (last) last.text = last.text.trimEnd();
  return out.filter((span) => span.text !== '');
}

/** Joins wrapped lines, removing the hyphen of a word split across a line break. */
function joinSpans(previous: readonly Span[], next: readonly Span[]): Span[] {
  const before = plainText(previous);
  if (/[A-Za-z]{2}-$/.test(before) && /^[a-z]/.test(plainText(next))) {
    const last = previous[previous.length - 1];
    if (last) return normalizeSpans([...previous.slice(0, -1), { ...last, text: last.text.slice(0, -1) }, ...next]);
  }
  return normalizeSpans([...previous, { text: ' ' }, ...next]);
}

/** Drops the first `count` characters (a list marker) and any space after them. */
function stripLeading(spans: readonly Span[], count: number): Span[] {
  let remaining = count;
  const out: Span[] = [];
  for (const span of spans) {
    if (remaining >= span.text.length) {
      remaining -= span.text.length;
      continue;
    }
    out.push({ ...span, text: span.text.slice(remaining) });
    remaining = 0;
  }
  return normalizeSpans(out);
}

function joinWrapped(previous: string, next: string): string {
  if (/[A-Za-z]{2}-$/.test(previous) && /^[a-z]/.test(next)) return previous.slice(0, -1) + next;
  return `${previous} ${next}`;
}

// ----------------------------------------------------------------------------- underlines

/**
 * Marks runs that sit on a thin horizontal rule: the rule is just below the baseline and covers
 * most of the run's width. `rules` are in the same space as the runs (origin bottom-left).
 */
export function markUnderlines(runs: readonly TextRun[], rules: ReadonlyArray<{ x: number; y: number; width: number }>): TextRun[] {
  if (rules.length === 0) return [...runs];
  return runs.map((run) => {
    if (run.width <= 0) return run;
    const covered = rules.some((rule) => {
      const below = run.y - rule.y;
      if (below < -run.size * 0.05 || below > run.size * 0.35) return false;
      const overlap = Math.min(run.x + run.width, rule.x + rule.width) - Math.max(run.x, rule.x);
      return overlap >= run.width * 0.6;
    });
    return covered ? { ...run, underline: true } : run;
  });
}

// ----------------------------------------------------------------------------- watermarks

/** A run this many times the body size, of three characters or fewer, is a page watermark or a drop-cap-style graphic, not text to carry over. */
export const WATERMARK_SIZE_FACTOR = 5;

export function withoutWatermarks(runs: readonly TextRun[], bodyPt: number): TextRun[] {
  return runs.filter((run) => !(run.size >= bodyPt * WATERMARK_SIZE_FACTOR && run.text.trim().length <= 3));
}

// ----------------------------------------------------------------------------- lines

interface Cell {
  text: string;
  spans: Span[];
  x: number;
  right: number;
  mono: boolean;
  serif: boolean;
}

interface Line {
  text: string;
  spans: Span[];
  x: number;
  right: number;
  y: number;
  size: number;
  mono: boolean;
  /** Index of the page the line sits on. */
  page: number;
  /** The line split wherever the horizontal gap is too wide to be a word space — table cells. */
  cells: Cell[];
}

const BULLET = /^(?:[•●▪◦‣∙·*]|[-–—])\s+/;
const NUMBERED = /^(?:\d{1,3}|[a-zA-Z])[.)]\s+/;

function spansOfRuns(runs: readonly TextRun[]): Span[] {
  const spans: Span[] = [];
  let text = '';
  let previous: TextRun | null = null;
  for (const run of runs) {
    let piece = run.text;
    if (previous) {
      const gap = run.x - (previous.x + previous.width);
      const needsSpace = gap > Math.max(previous.size, run.size) * 0.15 && !/\s$/.test(text) && !/^\s/.test(run.text);
      if (needsSpace) piece = ` ${piece}`;
    }
    text += piece;
    spans.push({ text: piece, ...(run.bold ? { bold: true } : {}), ...(run.italic ? { italic: true } : {}), ...(run.underline ? { underline: true } : {}) });
    previous = run;
  }
  return normalizeSpans(spans);
}

function cellOf(runs: readonly TextRun[]): Cell | null {
  const spans = spansOfRuns(runs);
  const text = plainText(spans);
  if (text === '') return null;
  return {
    text,
    spans,
    x: Math.min(...runs.map((run) => run.x)),
    right: Math.max(...runs.map((run) => run.x + run.width)),
    mono: runs.every((run) => run.mono || run.text.trim() === ''),
    serif: runs.some((run) => run.serif),
  };
}

/** Groups a line's runs into cells; a gap of two or more em is a column boundary, not a word space. */
function splitCells(runs: readonly TextRun[]): Cell[] {
  const groups: TextRun[][] = [];
  let previous: TextRun | null = null;
  for (const run of runs) {
    const wide = previous !== null && run.x - (previous.x + previous.width) > Math.max(previous.size, run.size, 8) * 2;
    if (!previous || wide) groups.push([]);
    groups[groups.length - 1]?.push(run);
    previous = run;
  }
  return groups.map((group) => cellOf(group)).filter((cell): cell is Cell => cell !== null);
}

/** Stream order is kept; a new line starts when the baseline moves or the x position jumps back. */
function linesOfPage(runs: readonly TextRun[], page: number): Line[] {
  const lines: Line[] = [];
  let current: { runs: TextRun[]; y: number } | null = null;
  let previous: TextRun | null = null;

  const flush = () => {
    if (!current) return;
    const spans = spansOfRuns(current.runs);
    const text = plainText(spans);
    if (text !== '') {
      const dominant = current.runs.reduce((best, run) => (run.text.length > best.text.length ? run : best));
      lines.push({
        text,
        spans,
        x: Math.min(...current.runs.map((run) => run.x)),
        right: Math.max(...current.runs.map((run) => run.x + run.width)),
        y: current.y,
        size: dominant.size,
        mono: current.runs.every((run) => run.mono || run.text.trim() === ''),
        page,
        cells: splitCells(current.runs),
      });
    }
    current = null;
  };

  for (const run of runs) {
    const sameBaseline = current !== null && Math.abs(run.y - current.y) <= Math.max(run.size, 1) * 0.4;
    const movedBack = previous !== null && run.x < previous.x - Math.max(previous.size, 1);
    if (!current || !sameBaseline || movedBack) {
      flush();
      current = { runs: [], y: run.y };
    }
    current.runs.push(run);
    previous = run;
  }
  flush();
  return lines;
}

// ----------------------------------------------------------------------------- columns

const lineFromCell = (line: Line, cell: Cell): Line => ({ ...line, text: cell.text, spans: cell.spans, x: cell.x, right: cell.right, mono: cell.mono, cells: [cell] });

/**
 * Puts a two-column page into reading order: any full-width heading above, the whole left
 * column, the whole right column, then any full-width footer. Prose rows that a generator wrote
 * left-then-right on one baseline are split back into the two columns. Returns the lines
 * unchanged unless the page clearly has two columns of running text — a table, a single column,
 * or a full-width line between the columns all rule it out.
 */
export function orderColumns(lines: readonly Line[]): Line[] {
  if (lines.length < 4) return [...lines];
  const minX = Math.min(...lines.map((line) => line.x));
  const maxRight = Math.max(...lines.map((line) => line.right));
  const span = maxRight - minX;
  if (span <= 0) return [...lines];
  const mid = minX + span / 2;
  const tolerance = span * 0.03;

  const expanded: Line[] = [];
  for (const line of lines) {
    const [first, second] = line.cells;
    if (line.cells.length === 2 && first && second && first.right <= mid + tolerance && second.x >= mid - tolerance && first.text.length >= 20 && second.text.length >= 20) {
      expanded.push(lineFromCell(line, first), lineFromCell(line, second));
    } else {
      expanded.push(line);
    }
  }

  const left = expanded.filter((line) => line.right <= mid + tolerance);
  const right = expanded.filter((line) => line.x >= mid - tolerance && line.right > mid + tolerance);
  const columns = new Set([...left, ...right]);
  if (left.length < 4 || right.length < 4) return [...lines];
  if ((left.concat(right).reduce((sum, line) => sum + line.text.length, 0)) / columns.size < 18) return [...lines];

  const top = Math.max(...[...columns].map((line) => line.y));
  const bottom = Math.min(...[...columns].map((line) => line.y));
  const across = expanded.filter((line) => !columns.has(line));
  if (across.some((line) => line.y <= top && line.y >= bottom)) return [...lines];

  // Both columns must cover roughly the same stretch of the page.
  const extent = (group: Line[]) => [Math.min(...group.map((l) => l.y)), Math.max(...group.map((l) => l.y))] as const;
  const [leftLow, leftHigh] = extent(left);
  const [rightLow, rightHigh] = extent(right);
  const overlap = Math.min(leftHigh, rightHigh) - Math.max(leftLow, rightLow);
  if (overlap < 0.5 * Math.min(leftHigh - leftLow, rightHigh - rightLow)) return [...lines];

  const byY = (a: Line, b: Line) => b.y - a.y;
  const header = across.filter((line) => line.y > top).sort(byY);
  const footer = across.filter((line) => line.y < bottom).sort(byY);
  return [...header, ...[...left].sort(byY), ...[...right].sort(byY), ...footer];
}

// ----------------------------------------------------------------------------- images

type Item = { line: Line } | { image: PageImage };

/** Places each picture before the first line below its top edge that sits over it, else at the end of the page. */
function withImages(ordered: readonly Line[], images: readonly PageImage[] | undefined): Item[] {
  const items: Item[] = [];
  if (!images || images.length === 0) return ordered.map((line) => ({ line }));
  const before = new Map<number, PageImage[]>();
  const atEnd: PageImage[] = [];
  for (const image of [...images].sort((a, b) => b.y + b.height - (a.y + a.height))) {
    const top = image.y + image.height;
    const index = ordered.findIndex((line) => {
      const overlap = Math.min(line.right, image.x + image.width) - Math.max(line.x, image.x);
      return line.y < top - 1 && overlap > 0.3 * Math.min(Math.max(line.right - line.x, 1), image.width);
    });
    if (index < 0) atEnd.push(image);
    else before.set(index, [...(before.get(index) ?? []), image]);
  }
  ordered.forEach((line, index) => {
    for (const image of before.get(index) ?? []) items.push({ image });
    items.push({ line });
  });
  for (const image of atEnd) items.push({ image });
  return items;
}

// ----------------------------------------------------------------------------- blocks

/** The most common font size by character count — what ordinary body text looks like in this file. */
export function bodyFontSize(pages: readonly PageContent[]): number {
  const weight = new Map<number, number>();
  for (const page of pages) {
    for (const run of page.runs) {
      const key = Math.round(run.size * 2) / 2;
      weight.set(key, (weight.get(key) ?? 0) + run.text.trim().length);
    }
  }
  let best = 12;
  let bestWeight = -1;
  for (const [size, total] of weight) {
    if (total > bestWeight || (total === bestWeight && size < best)) {
      best = size;
      bestWeight = total;
    }
  }
  return best;
}

/** Body size and whether most body text is serif — used to pick the Word document's default font. */
export function documentStyle(pages: readonly PageContent[]): { bodyPt: number; serif: boolean } {
  const bodyPt = bodyFontSize(pages);
  let serif = 0;
  let other = 0;
  for (const page of pages) {
    for (const run of page.runs) {
      if (Math.abs(run.size - bodyPt) > 0.6 || run.mono) continue;
      if (run.serif) serif += run.text.length;
      else other += run.text.length;
    }
  }
  return { bodyPt, serif: serif > other };
}

const TERMINAL = /[.!?:;"”’)\]]$/;

/** Rebuilds headings, paragraphs, lists, tables, code and pictures from positioned text. */
export function buildBlocks(pages: readonly PageContent[]): DocBlock[] {
  const body = bodyFontSize(pages);
  const items: Item[] = pages.flatMap((page, index) => withImages(orderColumns(linesOfPage(withoutWatermarks(page.runs, body), index)), page.images));
  const lines = items.flatMap((item) => ('line' in item ? [item.line] : []));

  // Heading sizes: distinct sizes clearly above body, largest first -> h1, h2, ...
  const headingSizes = [...new Set(lines.filter((l) => l.size >= body * 1.15 && l.text.length <= 140 && !l.mono).map((l) => Math.round(l.size * 2) / 2))].sort((a, b) => b - a);
  const levelOf = (size: number): 1 | 2 | 3 | 4 | 5 | 6 => Math.min(6, headingSizes.indexOf(Math.round(size * 2) / 2) + 1) as 1 | 2 | 3 | 4 | 5 | 6;
  const isHeading = (line: Line) => line.size >= body * 1.15 && line.text.length <= 140 && !line.mono;

  const blocks: DocBlock[] = [];
  let paragraph: { spans: Span[]; lastLine: Line } | null = null;
  let list: { ordered: boolean; items: Span[][]; xs: number[]; firstNumber: number | null; lastLine: Line; itemX: number } | null = null;
  let code: { lines: string[]; lastLine: Line } | null = null;
  let table: { rows: string[][]; xs: number[]; lastLine: Line } | null = null;
  let heading: { level: 1 | 2 | 3 | 4 | 5 | 6; text: string; lastLine: Line; size: number } | null = null;

  const flushAll = () => {
    if (paragraph) {
      const text = plainText(paragraph.spans);
      blocks.push(hasStyle(paragraph.spans) ? { type: 'paragraph', text, spans: paragraph.spans } : { type: 'paragraph', text });
    }
    if (list) {
      const texts = list.items.map(plainText);
      const block: DocBlock = { type: 'list', ordered: list.ordered, items: texts };
      if (list.items.some(hasStyle)) block.itemSpans = list.items;
      // Items indented further than the first are a nested level (1. / a. / i.).
      const columns = [...new Set(list.xs.map((x) => Math.round(x / 6)))].sort((a, b) => a - b);
      if (columns.length > 1) block.levels = list.xs.map((x) => Math.min(3, columns.indexOf(Math.round(x / 6))));
      if (list.ordered && list.firstNumber !== null && list.firstNumber > 1) block.start = list.firstNumber;
      blocks.push(block);
    }
    if (code) blocks.push({ type: 'code', text: code.lines.join('\n') });
    if (heading) blocks.push({ type: 'heading', level: heading.level, text: heading.text });
    if (table) {
      // One lonely row is just a line with wide spacing, not a table.
      if (table.rows.length >= 2) blocks.push({ type: 'table', rows: table.rows });
      else blocks.push({ type: 'paragraph', text: (table.rows[0] ?? []).join(' ') });
    }
    paragraph = null;
    table = null;
    list = null;
    code = null;
    heading = null;
  };

  const closeToGap = (last: Line, line: Line) => last.page === line.page && last.y - line.y > 0 && last.y - line.y <= Math.max(last.size, line.size) * 1.6;

  const COLUMN_TOLERANCE = 30;
  for (const item of items) {
    if ('image' in item) {
      flushAll();
      blocks.push({ type: 'image', image: item.image });
      continue;
    }
    const line = item.line;
    // A row of two or more well-separated cells is a table row when it lines up with the rows above it.
    if (line.cells.length >= 2 && !line.mono && !isHeading(line)) {
      const fits =
        table !== null &&
        table.rows[0]?.length === line.cells.length &&
        table.lastLine.page === line.page &&
        table.lastLine.y - line.y > 0 &&
        table.lastLine.y - line.y <= Math.max(table.lastLine.size, line.size) * 2.4 &&
        line.cells.every((cell, i) => Math.abs(cell.x - (table?.xs[i] ?? Number.POSITIVE_INFINITY)) <= COLUMN_TOLERANCE);
      if (table && fits) {
        table.rows.push(line.cells.map((cell) => cell.text));
        table.lastLine = line;
        continue;
      }
      flushAll();
      table = { rows: [line.cells.map((cell) => cell.text)], xs: line.cells.map((cell) => cell.x), lastLine: line };
      continue;
    }
    if (isHeading(line)) {
      if (heading && closeToGap(heading.lastLine, line) && Math.abs(heading.size - line.size) < 1) {
        heading.text = joinWrapped(heading.text, line.text);
        heading.lastLine = line;
        continue;
      }
      flushAll();
      heading = { level: levelOf(line.size), text: line.text, lastLine: line, size: line.size };
      continue;
    }

    if (line.mono) {
      if (code && (closeToGap(code.lastLine, line) || (code.lastLine.page === line.page && code.lastLine.y - line.y <= line.size * 2.6 && code.lastLine.y > line.y))) {
        code.lines.push(line.text);
        code.lastLine = line;
        continue;
      }
      flushAll();
      code = { lines: [line.text], lastLine: line };
      continue;
    }

    const bullet = BULLET.exec(line.text);
    const numbered = bullet ? null : NUMBERED.exec(line.text);
    if (bullet || numbered) {
      const marker = (bullet ?? numbered)?.[0] ?? '';
      const ordered = numbered !== null;
      const itemSpans = stripLeading(line.spans, marker.length);
      if (list && list.ordered === ordered && (list.lastLine.page !== line.page || closeToGap(list.lastLine, line))) {
        list.items.push(itemSpans);
        list.xs.push(line.x);
        list.lastLine = line;
        list.itemX = line.x;
        continue;
      }
      flushAll();
      const firstNumber: number | null = ordered && /^\d/.test(marker) ? Number.parseInt(marker, 10) : null;
      list = { ordered, items: [itemSpans], xs: [line.x], firstNumber, lastLine: line, itemX: line.x };
      continue;
    }

    // A continuation of the current list item: tight, and not left of the marker.
    if (list && closeToGap(list.lastLine, line) && line.x >= list.itemX - 1) {
      const lastIndex = list.items.length - 1;
      list.items[lastIndex] = joinSpans(list.items[lastIndex] ?? [], line.spans);
      list.lastLine = line;
      continue;
    }

    if (paragraph && closeToGap(paragraph.lastLine, line) && Math.abs(paragraph.lastLine.size - line.size) < 1) {
      paragraph.spans = joinSpans(paragraph.spans, line.spans);
      paragraph.lastLine = line;
      continue;
    }

    // A paragraph interrupted by a page break carries on when the sentence clearly isn't over.
    if (paragraph && paragraph.lastLine.page !== line.page && !TERMINAL.test(plainText(paragraph.spans)) && /^[a-z]/.test(line.text)) {
      paragraph.spans = joinSpans(paragraph.spans, line.spans);
      paragraph.lastLine = line;
      continue;
    }

    flushAll();
    paragraph = { spans: line.spans, lastLine: line };
  }
  flushAll();
  return blocks;
}

// ----------------------------------------------------------------------------- fixed layout

/** One piece of text with its exact place on the page — for the "looks identical" Word mode. */
export interface LayoutItem {
  x: number;
  /** Baseline, origin bottom-left. */
  y: number;
  width: number;
  size: number;
  spans: Span[];
  mono: boolean;
  serif: boolean;
}

export function layoutPage(page: PageContent, bodyPt?: number): LayoutItem[] {
  return linesOfPage(bodyPt === undefined ? page.runs : withoutWatermarks(page.runs, bodyPt), 0).flatMap((line) =>
    line.cells.map((cell) => ({ x: cell.x, y: line.y, width: cell.right - cell.x, size: line.size, spans: cell.spans, mono: cell.mono, serif: cell.serif }))
  );
}

// ----------------------------------------------------------------------------- plain text and stats

/** One page's text as plain lines (blank line between paragraphs), for the PDF to Text tool. */
export function pageToPlainText(page: PageContent): string {
  const blocks = buildBlocks([{ ...page, images: undefined }]);
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
        case 'code':
          return block.text;
        case 'table':
          return block.rows.map((row) => row.join('\t')).join('\n');
        case 'list':
          return block.items.map((item, i) => `${'  '.repeat(block.levels?.[i] ?? 0)}${block.ordered ? `${i + 1}.` : '•'} ${item}`).join('\n');
        case 'image':
          return '';
      }
    })
    .filter((text) => text !== '')
    .join('\n\n');
}

export function textStats(pages: readonly PageContent[]): TextStats {
  const textlessPages: number[] = [];
  let characters = 0;
  pages.forEach((page, index) => {
    const count = page.runs.reduce((sum, run) => sum + run.text.replace(/\s/g, '').length, 0);
    characters += count;
    if (count === 0) textlessPages.push(index + 1);
  });
  return { pageCount: pages.length, textlessPages, characters };
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/** `report.pdf` -> `report.docx` (any extension swapped, name kept). */
export function outputFileName(sourceName: string, extension: string): string {
  const stem = sourceName.replace(/\.pdf$/i, '').trim() || 'document';
  return `${stem}.${extension}`;
}

/** Messages for the ways reading a PDF's text can fail — shared so the three tools word them identically. */
export const NO_TEXT_MESSAGE =
  'This PDF has no selectable text — it is probably a scan or a set of images. Use PDF to Text (OCR) to read it with text recognition.';
export const ENCRYPTED_MESSAGE = 'This PDF is password-protected. Remove the password with Unlock PDF first, then convert the unlocked copy.';
export const UNREADABLE_PDF_MESSAGE = 'This file couldn’t be read as a PDF. It may be damaged or truncated — try downloading or exporting it again.';

/** Turns whatever pdf.js threw while opening or reading a file into a message the visitor can act on. */
export function explainPdfJsError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'PasswordException') return ENCRYPTED_MESSAGE;
  if (name === 'InvalidPDFException' || name === 'FormatError' || name === 'MissingPDFException') return UNREADABLE_PDF_MESSAGE;
  const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
  return `${UNREADABLE_PDF_MESSAGE}${detail}`;
}

/** Joins per-page text into one document; with `separators`, each page after a rule line naming it. */
export function assemblePageTexts(pageTexts: readonly string[], separators: boolean): string {
  const parts = pageTexts.map((text, index) => {
    const body = text.trim();
    return separators && pageTexts.length > 1 ? `--- Page ${index + 1} ---\n\n${body}` : body;
  });
  return parts.filter((part, i) => part !== '' && (separators || pageTexts[i]?.trim() !== '')).join('\n\n');
}

/** The 1-based pages OCR should read: every page when forced, otherwise only those with no text layer. */
export function pagesToOcr(stats: Pick<TextStats, 'pageCount' | 'textlessPages'>, all: boolean): number[] {
  return all ? Array.from({ length: stats.pageCount }, (_, i) => i + 1) : [...stats.textlessPages];
}
