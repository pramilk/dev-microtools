import { type ToolResult, ok, err } from './result';

/**
 * Code snippet → image. Pure logic: a small dependency-free tokenizer for syntax colours and
 * an SVG builder. The SVG is the source of truth; the island rasterises it to PNG with the
 * browser's own canvas. No highlighter library is used — the colouring here is deliberately
 * simple (comments, strings, numbers, keywords, calls, tags) because a screenshot only needs
 * to look right, not to parse the language.
 */

// ----------------------------------------------------------------- languages

export type CodeLanguage =
  | 'plaintext'
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'json'
  | 'bash'
  | 'html'
  | 'css'
  | 'sql'
  | 'go'
  | 'rust'
  | 'java'
  | 'c';

export const CODE_LANGUAGES: readonly CodeLanguage[] = [
  'plaintext',
  'javascript',
  'typescript',
  'python',
  'json',
  'bash',
  'html',
  'css',
  'sql',
  'go',
  'rust',
  'java',
  'c',
];

export const CODE_LANGUAGE_LABELS: Record<CodeLanguage, string> = {
  plaintext: 'Plain text',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  json: 'JSON',
  bash: 'Shell',
  html: 'HTML',
  css: 'CSS',
  sql: 'SQL',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  c: 'C / C++',
};

interface LanguageSpec {
  lineComments: readonly string[];
  blockComments: readonly (readonly [string, string])[];
  /** Single-line string delimiters. */
  quotes: readonly string[];
  /** Delimiters whose strings may span lines (template literals, raw strings). */
  multilineQuotes: readonly string[];
  tripleQuotes?: boolean;
  keywords: ReadonlySet<string>;
  caseInsensitive?: boolean;
  /** Colour `<tag` and `</tag` openers. */
  tags?: boolean;
}

const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/).filter(Boolean));

const JS_KEYWORDS = words(
  `async await break case catch class const continue debugger default delete do else export extends
   finally for from function if import in instanceof let new of return static super switch this throw
   try typeof var void while with yield true false null undefined`
);
const TS_EXTRA = words(
  `interface type enum implements namespace declare abstract readonly private public protected as is keyof
   satisfies unknown never any string number boolean`
);

const SPECS: Record<CodeLanguage, LanguageSpec> = {
  plaintext: { lineComments: [], blockComments: [], quotes: [], multilineQuotes: [], keywords: new Set() },
  javascript: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    quotes: ['"', "'"],
    multilineQuotes: ['`'],
    keywords: JS_KEYWORDS,
  },
  typescript: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    quotes: ['"', "'"],
    multilineQuotes: ['`'],
    keywords: new Set([...JS_KEYWORDS, ...TS_EXTRA]),
  },
  python: {
    lineComments: ['#'],
    blockComments: [],
    quotes: ['"', "'"],
    multilineQuotes: [],
    tripleQuotes: true,
    keywords: words(
      `and as assert async await break class continue def del elif else except finally for from global if
       import in is lambda nonlocal not or pass raise return try while with yield True False None self`
    ),
  },
  json: {
    lineComments: [],
    blockComments: [],
    quotes: ['"'],
    multilineQuotes: [],
    keywords: words('true false null'),
  },
  bash: {
    lineComments: ['#'],
    blockComments: [],
    quotes: ['"', "'"],
    multilineQuotes: ['`'],
    keywords: words('if then else elif fi for while until do done case esac in function return exit export local readonly set unset'),
  },
  html: {
    lineComments: [],
    blockComments: [['<!--', '-->']],
    quotes: ['"', "'"],
    multilineQuotes: [],
    keywords: new Set(),
    tags: true,
  },
  css: {
    lineComments: [],
    blockComments: [['/*', '*/']],
    quotes: ['"', "'"],
    multilineQuotes: [],
    keywords: words('important inherit initial unset none auto'),
  },
  sql: {
    lineComments: ['--'],
    blockComments: [['/*', '*/']],
    quotes: ["'", '"'],
    multilineQuotes: [],
    caseInsensitive: true,
    keywords: words(
      `select from where and or not insert into values update set delete create table alter drop index join inner
       left right outer full on group by order having limit offset as distinct union all null is in like between
       exists case when then else end primary key foreign references default unique count sum avg min max`
    ),
  },
  go: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    quotes: ['"', "'"],
    multilineQuotes: ['`'],
    keywords: words(
      `break case chan const continue default defer else fallthrough for func go goto if import interface map
       package range return select struct switch type var true false nil`
    ),
  },
  rust: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    quotes: ['"'],
    multilineQuotes: [],
    keywords: words(
      `as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move
       mut pub ref return self Self static struct super trait type unsafe use where while true false`
    ),
  },
  java: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    quotes: ['"', "'"],
    multilineQuotes: [],
    keywords: words(
      `abstract boolean break byte case catch char class const continue default do double else enum extends final
       finally float for if implements import instanceof int interface long new package private protected public
       return short static super switch this throw throws try void volatile while true false null`
    ),
  },
  c: {
    lineComments: ['//'],
    blockComments: [['/*', '*/']],
    quotes: ['"', "'"],
    multilineQuotes: [],
    keywords: words(
      `auto break case char class const continue default do double else enum extern float for goto if inline int
       long namespace new private public register return short signed sizeof static struct switch template this
       typedef union unsigned using virtual void volatile while true false nullptr NULL`
    ),
  },
};

// ------------------------------------------------------------------ tokenizer

export type TokenKind = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'function' | 'tag';

export interface Token {
  text: string;
  kind: TokenKind;
}

const NUMBER = /(?:0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;
const IDENT = /[A-Za-z_$][\w$]*/y;
const TAG = /<\/?[A-Za-z][\w:-]*/y;
const IDENT_CHAR = /[\w$]/;

function matchAt(pattern: RegExp, text: string, index: number): string | null {
  pattern.lastIndex = index;
  const match = pattern.exec(text);
  return match ? match[0] : null;
}

/** Index just past a quoted string starting at `start`, honouring backslash escapes. */
function stringEnd(code: string, start: number, quote: string, multiline: boolean): number {
  let i = start + quote.length;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (code.startsWith(quote, i)) return i + quote.length;
    // An unterminated single-line string ends at the line break instead of swallowing the file.
    if (!multiline && ch === '\n') return i;
    i += 1;
  }
  return code.length;
}

/** Tokenises a whole snippet (so block comments and template literals can span lines). */
export function tokenize(code: string, language: CodeLanguage): Token[] {
  // Plain text is shown exactly as typed — no colouring of words that merely look like code.
  if (language === 'plaintext') return code === '' ? [] : [{ text: code, kind: 'plain' }];
  const spec = SPECS[language];
  const tokens: Token[] = [];
  const push = (text: string, kind: TokenKind) => {
    if (text === '') return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind && kind === 'plain') last.text += text;
    else tokens.push({ text, kind });
  };

  let i = 0;
  scan: while (i < code.length) {
    for (const marker of spec.lineComments) {
      if (code.startsWith(marker, i)) {
        const newline = code.indexOf('\n', i);
        const end = newline === -1 ? code.length : newline;
        push(code.slice(i, end), 'comment');
        i = end;
        continue scan;
      }
    }
    for (const [open, close] of spec.blockComments) {
      if (code.startsWith(open, i)) {
        const closeAt = code.indexOf(close, i + open.length);
        const end = closeAt === -1 ? code.length : closeAt + close.length;
        push(code.slice(i, end), 'comment');
        i = end;
        continue scan;
      }
    }
    if (spec.tripleQuotes) {
      for (const triple of ['"""', "'''"]) {
        if (code.startsWith(triple, i)) {
          const end = stringEnd(code, i, triple, true);
          push(code.slice(i, end), 'string');
          i = end;
          continue scan;
        }
      }
    }
    const ch = code[i] as string;
    const multiline = spec.multilineQuotes.includes(ch);
    if (multiline || spec.quotes.includes(ch)) {
      const end = stringEnd(code, i, ch, multiline);
      push(code.slice(i, end), 'string');
      i = end;
      continue;
    }
    if (spec.tags && ch === '<') {
      const tag = matchAt(TAG, code, i);
      if (tag) {
        push(tag, 'tag');
        i += tag.length;
        continue;
      }
    }
    const previous = code[i - 1];
    if (/\d/.test(ch) && !(previous && IDENT_CHAR.test(previous))) {
      const number = matchAt(NUMBER, code, i);
      if (number) {
        push(number, 'number');
        i += number.length;
        continue;
      }
    }
    const word = matchAt(IDENT, code, i);
    if (word) {
      const lookup = spec.caseInsensitive ? word.toLowerCase() : word;
      let kind: TokenKind = 'plain';
      if (spec.keywords.has(lookup)) kind = 'keyword';
      else if (/^[ \t]*\(/.test(code.slice(i + word.length, i + word.length + 8))) kind = 'function';
      push(word, kind);
      i += word.length;
      continue;
    }
    push(ch, 'plain');
    i += 1;
  }
  return tokens;
}

/** Splits a token stream at newlines so each rendered line is its own list of tokens. */
export function tokensToLines(tokens: readonly Token[]): Token[][] {
  const lines: Token[][] = [[]];
  for (const token of tokens) {
    const parts = token.text.split('\n');
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part !== '') (lines[lines.length - 1] as Token[]).push({ text: part, kind: token.kind });
    });
  }
  return lines;
}

// --------------------------------------------------------------------- themes

export type ThemeId = 'night' | 'daylight' | 'midnight' | 'sand';

export interface CodeTheme {
  label: string;
  window: string;
  chrome: string;
  text: string;
  lineNumber: string;
  colors: Record<Exclude<TokenKind, 'plain'>, string>;
}

export const CODE_THEMES: Record<ThemeId, CodeTheme> = {
  night: {
    label: 'Night',
    window: '#1e1e2e',
    chrome: '#181825',
    text: '#cdd6f4',
    lineNumber: '#6c7086',
    colors: { keyword: '#cba6f7', string: '#a6e3a1', comment: '#9399b2', number: '#fab387', function: '#89b4fa', tag: '#f38ba8' },
  },
  daylight: {
    label: 'Daylight',
    window: '#ffffff',
    chrome: '#f3f4f6',
    text: '#24292f',
    lineNumber: '#8c959f',
    colors: { keyword: '#cf222e', string: '#0a3069', comment: '#6e7781', number: '#0550ae', function: '#8250df', tag: '#116329' },
  },
  midnight: {
    label: 'Midnight',
    window: '#011627',
    chrome: '#010e1a',
    text: '#d6deeb',
    lineNumber: '#5f7e97',
    colors: { keyword: '#c792ea', string: '#ecc48d', comment: '#7a8f9c', number: '#f78c6c', function: '#82aaff', tag: '#7fdbca' },
  },
  sand: {
    label: 'Sand',
    window: '#fbf7ef',
    chrome: '#efe8d8',
    text: '#3b3a36',
    lineNumber: '#8a8578',
    colors: { keyword: '#b3541e', string: '#2f6f4e', comment: '#7c7769', number: '#7a4fb5', function: '#1f5f99', tag: '#a1264f' },
  },
};

export const THEME_IDS = Object.keys(CODE_THEMES) as ThemeId[];

export type BackgroundId = 'none' | 'white' | 'sunset' | 'ocean' | 'violet' | 'mint' | 'slate';

export interface CodeBackground {
  label: string;
  /** Solid colour, or two gradient stops; `null` is transparent. */
  fill: string | readonly [string, string] | null;
}

export const CODE_BACKGROUNDS: Record<BackgroundId, CodeBackground> = {
  none: { label: 'Transparent', fill: null },
  white: { label: 'White', fill: '#ffffff' },
  sunset: { label: 'Sunset', fill: ['#f97316', '#ec4899'] },
  ocean: { label: 'Ocean', fill: ['#06b6d4', '#3b82f6'] },
  violet: { label: 'Violet', fill: ['#8b5cf6', '#ec4899'] },
  mint: { label: 'Mint', fill: ['#34d399', '#3b82f6'] },
  slate: { label: 'Slate', fill: ['#475569', '#0f172a'] },
};

export const BACKGROUND_IDS = Object.keys(CODE_BACKGROUNDS) as BackgroundId[];

// -------------------------------------------------------------------- options

export interface CodeImageOptions {
  language: CodeLanguage;
  theme: ThemeId;
  background: BackgroundId;
  /** Space between the window and the image edge, in px. */
  padding: number;
  fontSize: number;
  lineNumbers: boolean;
  windowChrome: boolean;
  /** Shown centred in the window bar (e.g. a file name). */
  title: string;
}

export const DEFAULT_CODE_IMAGE_OPTIONS: CodeImageOptions = {
  language: 'javascript',
  theme: 'night',
  background: 'violet',
  padding: 48,
  fontSize: 16,
  lineNumbers: false,
  windowChrome: true,
  title: '',
};

export const PADDING_RANGE = { min: 0, max: 128 } as const;
export const FONT_SIZE_RANGE = { min: 10, max: 28 } as const;

export const MAX_CODE_LENGTH = 20_000;
export const MAX_LINES = 300;
export const MAX_COLUMNS = 200;
const TAB_SIZE = 2;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));

export interface CodeImage {
  svg: string;
  width: number;
  height: number;
  lines: number;
  columns: number;
}

/**
 * Width of one character in monospace cells: CJK and emoji occupy two. A cell is estimated at
 * 0.6 em — right for Menlo, SF Mono and DejaVu Sans Mono, a touch wide for Consolas — so the
 * window can be sized without measuring text in a browser (this layer has no DOM).
 */
function cellWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  const wide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0x1f300 && code <= 0x1faff);
  return wide ? 2 : 1;
}

const lineColumns = (line: readonly Token[]): number =>
  line.reduce((sum, token) => sum + Array.from(token.text).reduce((n, ch) => n + cellWidth(ch), 0), 0);

const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch] as string);

const FONT_FAMILY = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";
const SAFE_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Normalises line endings, expands tabs and drops trailing blank lines. */
export function normalizeCode(code: string): string {
  return code
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' '.repeat(TAB_SIZE))
    .replace(/\s+$/, '');
}

export function buildCodeImage(code: string, options: CodeImageOptions = DEFAULT_CODE_IMAGE_OPTIONS): ToolResult<CodeImage> {
  if (code.trim() === '') return err('Paste some code to turn into an image.');
  if (code.length > MAX_CODE_LENGTH) {
    return err(`This snippet is too long to render (${code.length.toLocaleString()} characters, limit ${MAX_CODE_LENGTH.toLocaleString()}). Trim it to the part you want to show.`);
  }

  const lines = tokensToLines(tokenize(normalizeCode(code), options.language));
  if (lines.length > MAX_LINES) {
    return err(`This snippet has ${lines.length} lines; the limit is ${MAX_LINES}. Trim it to the part you want to show.`);
  }
  const columns = Math.max(1, ...lines.map(lineColumns));
  if (columns > MAX_COLUMNS) {
    return err(`A line is ${columns} characters wide; the limit is ${MAX_COLUMNS}. Wrap or shorten long lines first.`);
  }

  const theme = CODE_THEMES[options.theme];
  const background = CODE_BACKGROUNDS[options.background];
  const fontSize = clamp(options.fontSize, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max);
  const padding = clamp(options.padding, PADDING_RANGE.min, PADDING_RANGE.max);

  const cell = fontSize * 0.6;
  const lineHeight = Math.round(fontSize * 1.55);
  const inner = 20;
  const chromeHeight = options.windowChrome ? 40 : 0;
  const gutter = options.lineNumbers ? String(lines.length).length * cell + 20 : 0;

  const windowWidth = Math.max(220, Math.ceil(columns * cell + gutter + inner * 2));
  const windowHeight = chromeHeight + lines.length * lineHeight + inner * 2;
  const width = windowWidth + padding * 2;
  const height = windowHeight + padding * 2;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT_FAMILY}" font-size="${fontSize}">`
  );

  parts.push('<defs>');
  if (Array.isArray(background.fill)) {
    const [from, to] = background.fill as readonly [string, string];
    parts.push(
      `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`
    );
  }
  if (padding > 0) {
    parts.push(
      '<filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000000" flood-opacity="0.35"/></filter>'
    );
  }
  parts.push(`<clipPath id="win"><rect x="${padding}" y="${padding}" width="${windowWidth}" height="${windowHeight}" rx="12"/></clipPath>`);
  parts.push('</defs>');

  if (background.fill !== null) {
    const fill = Array.isArray(background.fill) ? 'url(#bg)' : (background.fill as string);
    parts.push(`<rect width="${width}" height="${height}" fill="${fill}"/>`);
  }

  const shadow = padding > 0 ? ' filter="url(#shadow)"' : '';
  parts.push(`<rect x="${padding}" y="${padding}" width="${windowWidth}" height="${windowHeight}" rx="12" fill="${theme.window}"${shadow}/>`);

  if (options.windowChrome) {
    parts.push(`<g clip-path="url(#win)"><rect x="${padding}" y="${padding}" width="${windowWidth}" height="${chromeHeight}" fill="${theme.chrome}"/></g>`);
    const dotY = padding + chromeHeight / 2;
    ['#ff5f56', '#ffbd2e', '#27c93f'].forEach((color, index) => {
      parts.push(`<circle cx="${padding + 20 + index * 20}" cy="${dotY}" r="6" fill="${color}"/>`);
    });
    const title = options.title.trim().slice(0, 80);
    if (title !== '') {
      parts.push(
        `<text x="${padding + windowWidth / 2}" y="${dotY + fontSize * 0.2}" fill="${theme.lineNumber}" font-size="${Math.round(fontSize * 0.8)}" text-anchor="middle">${escapeXml(title)}</text>`
      );
    }
  }

  const codeX = padding + inner + gutter;
  lines.forEach((line, index) => {
    const y = padding + chromeHeight + inner + index * lineHeight + Math.round(fontSize * 1.1);
    if (options.lineNumbers) {
      parts.push(
        `<text x="${padding + inner + gutter - 20}" y="${y}" fill="${theme.lineNumber}" text-anchor="end">${index + 1}</text>`
      );
    }
    if (line.length === 0) return;
    const spans = line
      .map((token) => {
        const color = token.kind === 'plain' ? theme.text : theme.colors[token.kind];
        return `<tspan fill="${SAFE_COLOR.test(color) ? color : theme.text}">${escapeXml(token.text)}</tspan>`;
      })
      .join('');
    parts.push(`<text x="${codeX}" y="${y}" xml:space="preserve" fill="${theme.text}">${spans}</text>`);
  });

  parts.push('</svg>');
  return ok({ svg: parts.join(''), width, height, lines: lines.length, columns });
}

/** A `data:` URL for the SVG, safe to use as an `<img src>`. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** File-name stem for downloads: the title if one is set, else "code". */
export function downloadStem(title: string): string {
  const stem = title
    .trim()
    .replace(/\.[A-Za-z0-9]{1,8}$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return stem === '' ? 'code' : stem;
}
