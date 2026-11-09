import { hasStyle, type DocBlock, type PageImage, type Span } from './pdfTextExtract';

/**
 * Turns the blocks rebuilt from a PDF into Markdown. Pure string work — see `pdfTextExtract.ts`
 * for how headings, lists, tables, code and emphasis are detected.
 */

const URL_PATTERN = /\bhttps?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"”’]/g;

function escapeSegment(text: string): string {
  return text.replace(/[\\`*_[\]<>|]/g, (char) => `\\${char}`);
}

/** Escapes characters that Markdown would otherwise read as formatting; bare URLs become autolinks. */
function escapeInline(text: string, atLineStart: boolean): string {
  let out = '';
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index ?? 0;
    out += escapeSegment(text.slice(last, index)) + `<${match[0]}>`;
    last = index + match[0].length;
  }
  out += escapeSegment(text.slice(last));
  // A line that starts like Markdown syntax would turn into a heading, list or quote.
  return atLineStart ? out.replace(/^(#{1,6}\s|[+>-]\s|\d{1,9}[.)]\s)/, (start) => `\\${start}`) : out;
}

export function escapeMarkdown(text: string): string {
  return escapeInline(text, true);
}

/** Emphasis markers must hug the text, so surrounding spaces are moved outside them. */
function emphasise(text: string, span: Span): string {
  const marker = span.bold && span.italic ? '***' : span.bold ? '**' : span.italic ? '*' : '';
  if (marker === '') return text;
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  const [, before = '', core = '', after = ''] = match ?? [];
  return core === '' ? text : `${before}${marker}${core}${marker}${after}`;
}

/** Text with its bold and italic runs written as `**` and `*`. */
export function spansToMarkdown(input: readonly Span[]): string {
  // Markdown has no underline, so neighbours that differ only by it are one run of emphasis.
  const spans: Span[] = [];
  for (const span of input) {
    const last = spans[spans.length - 1];
    if (last && !!last.bold === !!span.bold && !!last.italic === !!span.italic) last.text += span.text;
    else spans.push({ text: span.text, ...(span.bold ? { bold: true } : {}), ...(span.italic ? { italic: true } : {}) });
  }
  return spans.map((span, index) => emphasise(escapeInline(span.text, index === 0 && !span.bold && !span.italic), span)).join('');
}

/** Picks a fence longer than any run of backticks inside the code. */
function fenceFor(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** Every picture in the document, in order — `images/image-1.png` is the first. */
export function collectImages(blocks: readonly DocBlock[]): PageImage[] {
  return blocks.flatMap((block) => (block.type === 'image' ? [block.image] : []));
}

export const imagePath = (number: number): string => `images/image-${number}.png`;

export interface MarkdownOptions {
  /** Write `![Image n](images/image-n.png)` for each picture. Without it, pictures are left out. */
  images?: boolean;
}

type ListBlock = Extract<DocBlock, { type: 'list' }>;

/** Nested levels are indented, and each level counts up on its own, restarting after a shallower item. */
function listToMarkdown(block: ListBlock): string {
  const counters: number[] = [];
  return block.items
    .map((item, i) => {
      const level = block.levels?.[i] ?? 0;
      counters.length = level + 1;
      counters[level] = (counters[level] ?? (level === 0 ? (block.start ?? 1) : 1) - 1) + 1;
      const spans = block.itemSpans?.[i];
      const text = spans && hasStyle(spans) ? spansToMarkdown(spans) : escapeMarkdown(item);
      const marker = block.ordered ? `${counters[level]}.` : '-';
      return `${(block.ordered ? '   ' : '  ').repeat(level)}${marker} ${text}`;
    })
    .join('\n');
}

export function blocksToMarkdown(blocks: readonly DocBlock[], options: MarkdownOptions = {}): string {
  let imageNumber = 0;
  const parts = blocks.map((block) => {
    switch (block.type) {
      case 'heading':
        return `${'#'.repeat(block.level)} ${escapeMarkdown(block.text)}`;
      case 'paragraph':
        return block.spans && hasStyle(block.spans) ? spansToMarkdown(block.spans) : escapeMarkdown(block.text);
      case 'list':
        return listToMarkdown(block);
      case 'table': {
        const width = Math.max(...block.rows.map((row) => row.length));
        const cell = (row: string[], i: number) => escapeMarkdown(row[i] ?? '').replace(/\n/g, ' ');
        const lines = block.rows.map((row) => `| ${Array.from({ length: width }, (_, i) => cell(row, i)).join(' | ')} |`);
        lines.splice(1, 0, `| ${Array.from({ length: width }, () => '---').join(' | ')} |`);
        return lines.join('\n');
      }
      case 'code': {
        const fence = fenceFor(block.text);
        return `${fence}\n${block.text}\n${fence}`;
      }
      case 'image': {
        imageNumber += 1;
        return options.images ? `![Image ${imageNumber}](${imagePath(imageNumber)})` : '';
      }
    }
  });
  const kept = parts.filter((part) => part !== '');
  return kept.length === 0 ? '' : `${kept.join('\n\n')}\n`;
}
