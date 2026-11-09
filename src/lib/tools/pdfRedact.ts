import { type ToolResult, ok, err } from './result';
import type { PageContent, TextRun } from './pdfTextExtract';

/**
 * Pure logic for Redact PDF: redaction boxes, searching a page's text for things to cover, and
 * the settings. No pdf-lib or pdf.js here — the island imports this on page load.
 *
 * Boxes are stored as fractions of the page (0–1, origin top-left), so they don't depend on the
 * resolution a page happens to be drawn at.
 */

export interface RedactionBox {
  /** 0-based page index. */
  page: number;
  /** Left, top, width and height as fractions of the page. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SearchKind = 'text' | 'email' | 'phone' | 'digits';

export interface SearchSettings {
  kind: SearchKind;
  query: string;
  caseSensitive: boolean;
}

export const SEARCH_KINDS: ReadonlyArray<{ kind: SearchKind; label: string; hint: string }> = [
  { kind: 'text', label: 'Words or phrase', hint: 'Every occurrence of the text you type' },
  { kind: 'email', label: 'Email addresses', hint: 'Anything shaped like name@example.com' },
  { kind: 'phone', label: 'Phone numbers', hint: 'Numbers of 7+ digits with spaces, dashes, dots or brackets' },
  { kind: 'digits', label: 'Long numbers', hint: 'Runs of 9+ digits — account, card, ID and tax numbers' },
];

export const DPI_CHOICES = [150, 200, 300] as const;
export type RedactDpi = (typeof DPI_CHOICES)[number];
export const DEFAULT_REDACT_DPI: RedactDpi = 150;

export const MAX_BOXES = 5_000;
/** The smallest box worth keeping, as a fraction of the page — filters out stray clicks. */
export const MIN_BOX_SIZE = 0.004;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** Builds a box from two drag corners (any order), clamped to the page; null if it is too small to be deliberate. */
export function boxFromCorners(page: number, ax: number, ay: number, bx: number, by: number): RedactionBox | null {
  const left = clamp01(Math.min(ax, bx));
  const top = clamp01(Math.min(ay, by));
  const right = clamp01(Math.max(ax, bx));
  const bottom = clamp01(Math.max(ay, by));
  const w = right - left;
  const h = bottom - top;
  if (w < MIN_BOX_SIZE || h < MIN_BOX_SIZE) return null;
  return { page, x: left, y: top, w, h };
}

/** Adds boxes without exact duplicates and without exceeding the cap. */
export function addBoxes(existing: readonly RedactionBox[], added: readonly RedactionBox[]): RedactionBox[] {
  const key = (box: RedactionBox) => [box.page, box.x, box.y, box.w, box.h].map((n) => n.toFixed(4)).join(':');
  const seen = new Set(existing.map(key));
  const out = [...existing];
  for (const box of added) {
    if (out.length >= MAX_BOXES) break;
    if (seen.has(key(box))) continue;
    seen.add(key(box));
    out.push(box);
  }
  return out;
}

export function pagesWithBoxes(boxes: readonly RedactionBox[]): number[] {
  return [...new Set(boxes.map((box) => box.page))].sort((a, b) => a - b);
}

// ----------------------------------------------------------------------------- search

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PHONE = /(?<![\w])\+?\(?\d[\d\s().-]{5,}\d(?![\w])/g;
const DIGITS = /\d{9,}/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The pattern for a search, or an error message when there is nothing to look for. */
export function searchPattern(settings: SearchSettings): ToolResult<RegExp> {
  switch (settings.kind) {
    case 'email':
      return ok(new RegExp(EMAIL.source, 'g'));
    case 'phone':
      return ok(new RegExp(PHONE.source, 'g'));
    case 'digits':
      return ok(new RegExp(DIGITS.source, 'g'));
    case 'text': {
      const query = settings.query.trim();
      if (query === '') return err('Type the word or phrase to search for.');
      // Whitespace in the query matches any run of whitespace, since the PDF's own spacing varies.
      const source = query.split(/\s+/).map(escapeRegExp).join('\\s+');
      return ok(new RegExp(source, settings.caseSensitive ? 'g' : 'gi'));
    }
  }
}

interface Segment {
  run: TextRun;
  start: number;
  end: number;
}

/** One searchable string for a page, remembering which run each character came from. */
function pageText(runs: readonly TextRun[]): { text: string; segments: Segment[] } {
  const segments: Segment[] = [];
  let text = '';
  let previous: TextRun | null = null;
  for (const run of runs) {
    if (previous) {
      const sameLine = Math.abs(run.y - previous.y) <= Math.max(run.size, 1) * 0.4;
      const gap = run.x - (previous.x + previous.width);
      // A newline keeps a match from spanning unrelated lines; a space joins words on one line.
      text += !sameLine ? '\n' : gap > Math.max(previous.size, run.size) * 0.15 ? ' ' : '';
    }
    segments.push({ run, start: text.length, end: text.length + run.text.length });
    text += run.text;
    previous = run;
  }
  return { text, segments };
}

/** Padding around a matched string, in points — covers descenders and ascenders. */
const PAD_X = 1;
const PAD_Y_BELOW = 0.22;
const PAD_Y_ABOVE = 0.9;

/**
 * Finds every match on every page and returns the boxes to cover them, one per run a match
 * touches (so a match across a line break becomes two boxes). Pages must carry their size.
 */
export function findMatchBoxes(pages: readonly PageContent[], pattern: RegExp): RedactionBox[] {
  const boxes: RedactionBox[] = [];
  pages.forEach((page, pageIndex) => {
    const { width, height } = page;
    if (!width || !height) return;
    const { text, segments } = pageText(page.runs);
    for (const match of text.matchAll(pattern)) {
      const from = match.index ?? 0;
      const to = from + match[0].length;
      if (to <= from) continue;
      for (const { run, start, end } of segments) {
        const overlapFrom = Math.max(from, start);
        const overlapTo = Math.min(to, end);
        if (overlapTo <= overlapFrom) continue;
        const length = Math.max(1, run.text.length);
        const left = run.x + (run.width * (overlapFrom - start)) / length - PAD_X;
        const right = run.x + (run.width * (overlapTo - start)) / length + PAD_X;
        const bottom = run.y - run.size * PAD_Y_BELOW;
        const top = run.y + run.size * PAD_Y_ABOVE;
        const box = boxFromCorners(pageIndex, left / width, 1 - top / height, right / width, 1 - bottom / height);
        if (box) boxes.push(box);
      }
    }
  });
  return boxes;
}

/** Runs a search over already-read page text. */
export function searchBoxes(pages: readonly PageContent[], settings: SearchSettings): ToolResult<RedactionBox[]> {
  const pattern = searchPattern(settings);
  if (!pattern.ok) return pattern;
  return ok(findMatchBoxes(pages, pattern.value));
}

export function redactedFileName(sourceName: string): string {
  const stem = sourceName.replace(/\.pdf$/i, '').trim() || 'document';
  return `${stem}-redacted.pdf`;
}

export function describeBoxCount(count: number, pages: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'box' : 'boxes'} on ${pages.toLocaleString('en-US')} ${pages === 1 ? 'page' : 'pages'}`;
}
