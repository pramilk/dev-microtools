import { describe, it, expect } from 'vitest';
import { marked } from 'marked';
import { blocksToMarkdown, escapeMarkdown } from './pdfToMarkdown';
import type { DocBlock } from './pdfTextExtract';

describe('escapeMarkdown', () => {
  it('escapes characters Markdown would treat as formatting', () => {
    expect(escapeMarkdown('a *b* _c_ `d` [e] <f> g|h')).toBe('a \\*b\\* \\_c\\_ \\`d\\` \\[e\\] \\<f\\> g\\|h');
  });

  it('escapes a line that starts like a heading, list or quote', () => {
    expect(escapeMarkdown('# not a heading')).toBe('\\# not a heading');
    expect(escapeMarkdown('- not a list')).toBe('\\- not a list');
    expect(escapeMarkdown('1. not numbered')).toBe('\\1. not numbered');
  });

  it('writes URLs as autolinks and leaves their underscores alone, without swallowing trailing punctuation', () => {
    expect(escapeMarkdown('See https://example.com/a_b_c. Then go on.')).toBe('See <https://example.com/a_b_c>. Then go on.');
    expect(escapeMarkdown('(http://x.test/p?q=1)')).toBe('(<http://x.test/p?q=1>)');
  });

  it('keeps Unicode and empty input intact', () => {
    expect(escapeMarkdown('日本語 — 😀')).toBe('日本語 — 😀');
    expect(escapeMarkdown('')).toBe('');
  });
});

describe('blocksToMarkdown', () => {
  const blocks: DocBlock[] = [
    { type: 'heading', level: 1, text: 'Title' },
    { type: 'paragraph', text: 'Some *text*.' },
    { type: 'list', ordered: false, items: ['one', 'two'] },
    { type: 'list', ordered: true, items: ['first', 'second'] },
    { type: 'code', text: 'npm test' },
  ];

  it('writes every block type', () => {
    expect(blocksToMarkdown(blocks)).toBe('# Title\n\nSome \\*text\\*.\n\n- one\n- two\n\n1. first\n2. second\n\n```\nnpm test\n```\n');
  });

  it('writes a table with a header separator and escapes pipes in cells', () => {
    expect(blocksToMarkdown([{ type: 'table', rows: [['a|b', 'c'], ['1', '2']] }])).toBe('| a\\|b | c |\n| --- | --- |\n| 1 | 2 |\n');
  });

  it('is empty for no blocks', () => {
    expect(blocksToMarkdown([])).toBe('');
  });

  it('uses a longer fence when the code contains backticks', () => {
    expect(blocksToMarkdown([{ type: 'code', text: 'a ``` b' }])).toBe('````\na ``` b\n````\n');
  });

  it('renders back to the expected structure', async () => {
    const html = await marked.parse(blocksToMarkdown(blocks));
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<pre><code>npm test');
    expect(html).toContain('Some *text*.');
  });

  it('handles a very large document', () => {
    const many: DocBlock[] = Array.from({ length: 20_000 }, (_, i) => ({ type: 'paragraph', text: `Paragraph ${i}` }));
    expect(blocksToMarkdown(many).split('\n\n')).toHaveLength(20_000);
  });
});
