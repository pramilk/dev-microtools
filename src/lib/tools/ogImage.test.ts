import { describe, it, expect } from 'vitest';
import {
  buildOgImage,
  buildMetaTags,
  wrapText,
  fitText,
  estimateTextWidth,
  escapeXml,
  ogFilenameStem,
  contrastRatio,
  validateOgOptions,
  OG_THEMES,
  OG_SIZES,
  OG_EXAMPLE,
  DEFAULT_OG_OPTIONS,
  MAX_TITLE_LENGTH,
  type TextMeasure,
} from './ogImage';

/** Fixed 10px-per-character metrics make wrapping assertions exact. */
const mono: TextMeasure = (text) => text.length * 10;

describe('wrapText', () => {
  it('keeps short text on one line', () => {
    expect(wrapText('hello world', 500, 20, false, mono)).toEqual(['hello world']);
  });
  it('wraps at word boundaries', () => {
    expect(wrapText('aaaa bbbb cccc', 90, 20, false, mono)).toEqual(['aaaa bbbb', 'cccc']);
  });
  it('honours explicit newlines and blank lines', () => {
    expect(wrapText('a\n\nb', 500, 20, false, mono)).toEqual(['a', '', 'b']);
  });
  it('breaks a word longer than the line by character', () => {
    expect(wrapText('abcdefghij', 40, 20, false, mono)).toEqual(['abcd', 'efgh', 'ij']);
  });
  it('wraps text with no spaces (CJK) instead of overflowing', () => {
    const lines = wrapText('日本語のテキストです', 50, 20, false, mono);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => line.length <= 5)).toBe(true);
  });
  it('returns a single empty line for empty text', () => {
    expect(wrapText('', 100, 20, false, mono)).toEqual(['']);
  });
});

describe('fitText', () => {
  it('uses the starting size when the text already fits', () => {
    const fitted = fitText('short', 1000, 60, 20, 3, true, (t, size) => t.length * size * 0.5);
    expect(fitted.fontSize).toBe(60);
    expect(fitted.truncated).toBe(false);
  });
  it('shrinks until the text fits in the allowed lines', () => {
    const measure: TextMeasure = (t, size) => t.length * size * 0.5;
    const fitted = fitText('word '.repeat(12).trim(), 600, 80, 20, 2, true, measure);
    expect(fitted.lines.length).toBeLessThanOrEqual(2);
    expect(fitted.fontSize).toBeLessThan(80);
    expect(fitted.truncated).toBe(false);
  });
  it('truncates with an ellipsis at the minimum size rather than overflowing', () => {
    const fitted = fitText('word '.repeat(200).trim(), 300, 40, 20, 2, true, (t, size) => t.length * size * 0.5);
    expect(fitted.truncated).toBe(true);
    expect(fitted.lines).toHaveLength(2);
    expect(fitted.lines[1]!.endsWith('…')).toBe(true);
    expect((fitted.lines[1]!.length * 20 * 0.5)).toBeLessThanOrEqual(300);
  });
});

describe('estimateTextWidth', () => {
  it('treats CJK and emoji as full width and bold as wider', () => {
    expect(estimateTextWidth('日', 100, false)).toBe(100);
    expect(estimateTextWidth('🙂', 100, false)).toBe(100);
    expect(estimateTextWidth('abc', 100, true)).toBeGreaterThan(estimateTextWidth('abc', 100, false));
  });
  it('treats narrow glyphs as narrower than wide ones', () => {
    expect(estimateTextWidth('iiii', 100, false)).toBeLessThan(estimateTextWidth('mmmm', 100, false));
  });
  it('is zero for empty text', () => {
    expect(estimateTextWidth('', 100, false)).toBe(0);
  });
});

describe('validateOgOptions', () => {
  it('requires a title', () => {
    expect(validateOgOptions(DEFAULT_OG_OPTIONS).ok).toBe(false);
    expect(validateOgOptions({ ...DEFAULT_OG_OPTIONS, title: '   ' }).ok).toBe(false);
  });
  it('rejects an over-long title, subtitle or short field', () => {
    expect(validateOgOptions({ ...DEFAULT_OG_OPTIONS, title: 'a'.repeat(MAX_TITLE_LENGTH + 1) }).ok).toBe(false);
    expect(validateOgOptions({ ...OG_EXAMPLE, subtitle: 'a'.repeat(301) }).ok).toBe(false);
    expect(validateOgOptions({ ...OG_EXAMPLE, brand: 'a'.repeat(61) }).ok).toBe(false);
  });
  it('accepts the example', () => {
    expect(validateOgOptions(OG_EXAMPLE).ok).toBe(true);
  });
});

describe('buildOgImage', () => {
  it('returns an error instead of an image when the title is empty', () => {
    const result = buildOgImage(DEFAULT_OG_OPTIONS);
    expect(result.ok).toBe(false);
  });

  it('builds an SVG at the preset size with every text element', () => {
    const result = buildOgImage(OG_EXAMPLE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.width).toBe(1200);
    expect(result.value.height).toBe(630);
    expect(result.value.svg).toContain('viewBox="0 0 1200 630"');
    for (const text of ['How we cut our build', 'times by 70%', 'Engineering', 'Acme Engineering Blog', 'acme.dev/blog']) {
      expect(result.value.svg).toContain(text);
    }
  });

  it('uses each size preset’s dimensions', () => {
    for (const size of OG_SIZES) {
      const result = buildOgImage({ ...OG_EXAMPLE, size: size.id });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.width).toBe(size.width);
        expect(result.value.height).toBe(size.height);
      }
    }
  });

  it('escapes markup so user text cannot inject elements', () => {
    const result = buildOgImage({ ...OG_EXAMPLE, title: '<script>alert(1)</script> & "q"', badge: '</text><rect/>' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.svg).not.toContain('<script>');
    expect(result.value.svg).not.toContain('</text><rect/>');
    expect(result.value.svg).toContain('&lt;script&gt;');
    expect(result.value.svg).toContain('&amp;');
  });

  it('omits optional elements when their fields are empty', () => {
    const result = buildOgImage({ ...DEFAULT_OG_OPTIONS, title: 'Just a title', pattern: 'none' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.svg).not.toContain('url(#pat)');
    expect((result.value.svg.match(/<text /g) ?? []).length).toBe(1);
  });

  it('centres text when asked', () => {
    const result = buildOgImage({ ...OG_EXAMPLE, align: 'center' });
    expect(result.ok && result.value.svg).toContain('text-anchor="middle"');
  });

  it('flags overflow when the title cannot fit even at the smallest size', () => {
    // Metrics wide enough that 198 characters cannot fit in four lines at any allowed size.
    const result = buildOgImage({ ...OG_EXAMPLE, title: 'abcdefghij '.repeat(18).trim() }, (text) => text.length * 30);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.truncated).toBe(true);
  });

  it('handles Unicode and emoji titles', () => {
    const result = buildOgImage({ ...OG_EXAMPLE, title: '日本語のタイトル 🚀 Ünïcödé' });
    expect(result.ok).toBe(true);
  });

  it('falls back to defaults for unknown ids rather than throwing', () => {
    const result = buildOgImage({ ...OG_EXAMPLE, theme: 'nope', size: 'nope', font: 'nope' as never });
    expect(result.ok).toBe(true);
  });
});

describe('themes', () => {
  it('give the headline at least 4.5:1 contrast on both gradient stops', () => {
    for (const theme of OG_THEMES) {
      expect(contrastRatio(theme.text, theme.from), `${theme.id} start`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.text, theme.to), `${theme.id} end`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('give badge text at least 4.5:1 contrast on the accent fill', () => {
    for (const theme of OG_THEMES) {
      expect(contrastRatio(theme.onAccent, theme.accent), theme.id).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('contrastRatio matches known values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });
});

describe('helpers', () => {
  it('escapeXml escapes the five characters and strips control characters', () => {
    expect(escapeXml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;\'');
    expect(escapeXml('a\u0000b\u001fc')).toBe('abc');
  });

  it('buildMetaTags includes size, escapes values and omits an empty description', () => {
    const tags = buildMetaTags({ ...OG_EXAMPLE, title: 'A "quoted" <title>', subtitle: '' }, 'https://x.test/a.png');
    expect(tags).toContain('og:title" content="A &quot;quoted&quot; &lt;title&gt;"');
    expect(tags).not.toContain('og:description');
    expect(tags).toContain('og:image:width" content="1200"');
    expect(tags).toContain('https://x.test/a.png');
  });

  it('ogFilenameStem makes a safe, bounded file name', () => {
    expect(ogFilenameStem('Hello, World!')).toBe('og-hello-world');
    expect(ogFilenameStem('Crème brûlée')).toBe('og-creme-brulee');
    expect(ogFilenameStem('日本語')).toBe('og-image');
    expect(ogFilenameStem('')).toBe('og-image');
    expect(ogFilenameStem('x'.repeat(200)).length).toBeLessThanOrEqual(43);
  });
});
