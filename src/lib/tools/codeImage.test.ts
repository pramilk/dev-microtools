import { describe, it, expect } from 'vitest';
import {
  tokenize,
  tokensToLines,
  buildCodeImage,
  normalizeCode,
  downloadStem,
  svgDataUrl,
  DEFAULT_CODE_IMAGE_OPTIONS,
  MAX_CODE_LENGTH,
  MAX_LINES,
  MAX_COLUMNS,
  CODE_LANGUAGES,
  type CodeImageOptions,
  type Token,
} from './codeImage';

const kinds = (tokens: Token[]) => tokens.filter((t) => t.kind !== 'plain').map((t) => `${t.kind}:${t.text}`);
const options = (over: Partial<CodeImageOptions> = {}): CodeImageOptions => ({ ...DEFAULT_CODE_IMAGE_OPTIONS, ...over });

describe('tokenize', () => {
  it('colours keywords, strings, numbers, comments and calls in JavaScript', () => {
    const tokens = tokenize("const x = 42; // note\nfoo('hi');", 'javascript');
    expect(kinds(tokens)).toEqual(['keyword:const', 'number:42', 'comment:// note', 'function:foo', "string:'hi'"]);
  });

  it('keeps a block comment together across lines', () => {
    const tokens = tokenize('a /* one\ntwo */ b', 'javascript');
    expect(kinds(tokens)).toEqual(['comment:/* one\ntwo */']);
    expect(tokensToLines(tokens)).toHaveLength(2);
  });

  it('handles template literals across lines and escaped quotes', () => {
    expect(kinds(tokenize('`a\nb`', 'javascript'))).toEqual(['string:`a\nb`']);
    expect(kinds(tokenize(String.raw`'it\'s'`, 'javascript'))).toEqual([String.raw`string:'it\'s'`]);
  });

  it('ends an unterminated single-line string at the line break', () => {
    const tokens = tokenize('x = "open\ny = 1', 'python');
    expect(kinds(tokens)).toEqual(['string:"open', 'number:1']);
  });

  it('supports Python triple-quoted strings', () => {
    expect(kinds(tokenize('"""doc\nstring"""', 'python'))).toEqual(['string:"""doc\nstring"""']);
  });

  it('is case-insensitive for SQL keywords', () => {
    expect(kinds(tokenize('SELECT a FROM t -- x', 'sql'))).toEqual(['keyword:SELECT', 'keyword:FROM', 'comment:-- x']);
  });

  it('colours HTML tag openers and comments', () => {
    expect(kinds(tokenize('<div class="a"><!-- c --></div>', 'html'))).toEqual([
      'tag:<div',
      'string:"a"',
      'comment:<!-- c -->',
      'tag:</div',
    ]);
  });

  it('does not treat digits inside an identifier as numbers', () => {
    expect(kinds(tokenize('abc123 4.5e3 0xFF', 'javascript'))).toEqual(['number:4.5e3', 'number:0xFF']);
  });

  it('leaves plain text uncoloured', () => {
    expect(kinds(tokenize('if (x) { "y" }', 'plaintext'))).toEqual([]);
  });

  it('never loses characters, for every language', () => {
    const sample = 'const a = "x"; // c\n/* b */ <p>1</p>\n`t`\t# z\n-- q';
    for (const language of CODE_LANGUAGES) {
      expect(tokenize(sample, language).map((t) => t.text).join('')).toBe(sample);
    }
  });
});

describe('normalizeCode', () => {
  it('converts CRLF, expands tabs and trims trailing blank lines', () => {
    expect(normalizeCode('a\r\n\tb\r\n\r\n')).toBe('a\n  b');
  });
});

describe('buildCodeImage', () => {
  it('builds an SVG sized to the code', () => {
    const result = buildCodeImage('const a = 1;');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(result.value.svg).toContain('>const</tspan>');
    expect(result.value.lines).toBe(1);
    expect(result.value.width).toBeGreaterThan(result.value.columns);
  });

  it('grows with the number of lines and the padding', () => {
    const one = buildCodeImage('a', options({ padding: 0 }));
    const three = buildCodeImage('a\nb\nc', options({ padding: 0 }));
    const padded = buildCodeImage('a', options({ padding: 40 }));
    expect(one.ok && three.ok && padded.ok).toBe(true);
    if (!one.ok || !three.ok || !padded.ok) return;
    expect(three.value.height).toBeGreaterThan(one.value.height);
    expect(padded.value.width).toBe(one.value.width + 80);
  });

  it('escapes markup so code can never inject SVG', () => {
    const result = buildCodeImage('<script>alert("x & y")</script>', options({ language: 'plaintext' }));
    const svg = result.ok ? result.value.svg : '';
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('&quot;x &amp; y&quot;');
    expect(svg).not.toContain('<script');
  });

  it('escapes a title too', () => {
    const result = buildCodeImage('a', options({ title: '<b>"x"' }));
    expect(result.ok && result.value.svg).toContain('&lt;b&gt;&quot;x&quot;');
  });

  it('shows or hides the window chrome and line numbers', () => {
    const plain = buildCodeImage('a\nb', options({ windowChrome: false, lineNumbers: false }));
    const full = buildCodeImage('a\nb', options({ windowChrome: true, lineNumbers: true }));
    expect(plain.ok && full.ok).toBe(true);
    if (!plain.ok || !full.ok) return;
    expect(plain.value.svg).not.toContain('<circle');
    expect(full.value.svg.match(/<circle/g)).toHaveLength(3);
    expect(full.value.svg).toContain('text-anchor="end">2</text>');
    expect(full.value.height).toBeGreaterThan(plain.value.height);
  });

  it('uses a gradient, a solid colour or nothing for the background', () => {
    expect((buildCodeImage('a', options({ background: 'sunset' })) as { value: { svg: string } }).value.svg).toContain('linearGradient');
    expect((buildCodeImage('a', options({ background: 'white' })) as { value: { svg: string } }).value.svg).toContain('fill="#ffffff"');
    const none = buildCodeImage('a', options({ background: 'none' })) as { value: { svg: string } };
    expect(none.value.svg).not.toContain('url(#bg)');
  });

  it('clamps out-of-range font size and padding', () => {
    const result = buildCodeImage('a', options({ fontSize: 9999, padding: -5 }));
    expect(result.ok && result.value.svg).toContain('font-size="28"');
  });

  it('counts wide characters as two columns', () => {
    const narrow = buildCodeImage('abcd');
    const wide = buildCodeImage('日本語🌍');
    expect(narrow.ok && wide.ok).toBe(true);
    if (narrow.ok && wide.ok) expect(wide.value.columns).toBe(narrow.value.columns * 2);
  });

  it('rejects empty, oversized, too-tall and too-wide input with a helpful message', () => {
    const empty = buildCodeImage('   \n ');
    expect(!empty.ok && empty.error).toMatch(/paste some code/i);

    const long = buildCodeImage('a'.repeat(MAX_CODE_LENGTH + 1));
    expect(!long.ok && long.error).toMatch(/too long/i);

    const tall = buildCodeImage(Array.from({ length: MAX_LINES + 1 }, () => 'a').join('\n'));
    expect(!tall.ok && tall.error).toMatch(/lines/i);

    const wide = buildCodeImage('a'.repeat(MAX_COLUMNS + 1));
    expect(!wide.ok && wide.error).toMatch(/wide/i);
  });

  it('renders every theme and language without throwing', () => {
    for (const language of CODE_LANGUAGES) {
      expect(buildCodeImage('x = 1', options({ language })).ok).toBe(true);
    }
    for (const theme of ['night', 'daylight', 'midnight', 'sand'] as const) {
      expect(buildCodeImage('x', options({ theme })).ok).toBe(true);
    }
  });
});

describe('helpers', () => {
  it('builds an image data URL', () => {
    expect(svgDataUrl('<svg/>')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E');
  });

  it('derives a safe download stem from the title', () => {
    expect(downloadStem('app.test.ts')).toBe('app.test');
    expect(downloadStem('  My file!!  ')).toBe('My-file');
    expect(downloadStem('')).toBe('code');
    expect(downloadStem('../../etc')).toBe('..-..-etc');
  });
});
