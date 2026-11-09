import { describe, it, expect } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { blocksToDocx, documentXml, xmlText } from './pdfToDocx';
import type { DocBlock } from './pdfTextExtract';

const BLOCKS: DocBlock[] = [
  { type: 'heading', level: 1, text: 'Title & <more>' },
  { type: 'paragraph', text: 'Plain text with “quotes” and 日本語.' },
  { type: 'list', ordered: false, items: ['bullet a', 'bullet b'] },
  { type: 'list', ordered: true, items: ['one', 'two'] },
  { type: 'list', ordered: true, items: ['again one'] },
  { type: 'code', text: 'line 1\nline 2' },
];

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
}

describe('xmlText', () => {
  it('escapes markup and drops characters XML cannot hold', () => {
    expect(xmlText('a & b < c > d')).toBe('a &amp; b &lt; c &gt; d');
    expect(xmlText('ok\u0000\u0008\u000B￾end')).toBe('okend');
    expect(xmlText('tab\tand\nnewline')).toBe('tab\tand\nnewline');
  });
});

describe('documentXml', () => {
  it('writes well-formed XML with the right styles and one numbering instance per ordered list', () => {
    const { xml, orderedLists } = documentXml(BLOCKS);
    const doc = parse(xml);
    expect(orderedLists).toBe(2);
    const styles = [...doc.getElementsByTagName('w:pStyle')].map((node) => node.getAttribute('w:val'));
    expect(styles).toEqual(['Heading1', 'ListParagraph', 'ListParagraph', 'ListParagraph', 'ListParagraph', 'ListParagraph', 'Code', 'Code']);
    const numIds = [...doc.getElementsByTagName('w:numId')].map((node) => node.getAttribute('w:val'));
    expect(numIds).toEqual(['1', '1', '2', '2', '3']);
    expect(doc.documentElement.textContent).toContain('Title & <more>');
    expect(doc.documentElement.textContent).toContain('日本語');
  });

  it('still produces a valid document body for no blocks', () => {
    const doc = parse(documentXml([]).xml);
    expect(doc.getElementsByTagName('w:p').length).toBe(1);
  });
});

describe('tables in documentXml', () => {
  it('writes a well-formed table with a trailing paragraph and pads short rows', () => {
    const { xml } = documentXml([{ type: 'table', rows: [['a', 'b', 'c'], ['d']] }]);
    const doc = parse(xml);
    expect(doc.getElementsByTagName('w:tr')).toHaveLength(2);
    expect(doc.getElementsByTagName('w:tc')).toHaveLength(6);
    expect(doc.getElementsByTagName('w:gridCol')).toHaveLength(3);
  });
});

describe('blocksToDocx', () => {
  it('builds a ZIP with every required OOXML part, all well-formed', () => {
    const files = unzipSync(blocksToDocx(BLOCKS, 'My <Report>', { now: new Date('2026-11-08T10:00:00Z') }));
    expect(Object.keys(files).sort()).toEqual(
      ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/numbering.xml', 'word/styles.xml'].sort()
    );
    for (const bytes of Object.values(files)) parse(strFromU8(bytes));
    expect(strFromU8(files['docProps/core.xml'] ?? new Uint8Array())).toContain('<dc:title>My &lt;Report&gt;</dc:title>');
    expect(strFromU8(files['word/numbering.xml'] ?? new Uint8Array())).toContain('w:numId="3"');
  });

  it('declares every style the document uses', () => {
    const files = unzipSync(blocksToDocx(BLOCKS, 't'));
    const styles = strFromU8(files['word/styles.xml'] ?? new Uint8Array());
    for (const id of ['Normal', 'Heading1', 'Heading6', 'ListParagraph', 'Code']) expect(styles).toContain(`w:styleId="${id}"`);
  });

  it('handles a very large document', () => {
    const many: DocBlock[] = Array.from({ length: 10_000 }, (_, i) => ({ type: 'paragraph', text: `Paragraph ${i}` }));
    const files = unzipSync(blocksToDocx(many, 'big'));
    expect(strFromU8(files['word/document.xml'] ?? new Uint8Array()).match(/<w:p>/g)).toHaveLength(10_000);
  });
});
