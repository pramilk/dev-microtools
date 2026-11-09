import { describe, it, expect } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  buildBlocks,
  documentStyle,
  layoutPage,
  normalizeSpans,
  runsFromPdfJsItems,
  traitsFromFontName,
  type PageContent,
  type PageImage,
  type TextRun,
} from './pdfTextExtract';
import { blocksToMarkdown, collectImages, spansToMarkdown } from './pdfToMarkdown';
import { blocksToDocx, documentXml, pagesToFixedDocx } from './pdfToDocx';
import { IDENTITY, fitWithin, imageBounds, isWorthKeeping, multiply, toRgba } from './pdfImagePlacement';
import { buildRichSamplePdf, gradientPng } from './pdfTextSample';

const run = (text: string, x: number, y: number, extra: Partial<TextRun> = {}): TextRun => ({ text, x, y, width: text.length * 5.2, size: 10, mono: false, ...extra });
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const image = (extra: Partial<PageImage> = {}): PageImage => ({ x: 56, y: 400, width: 120, height: 80, bytes: PNG, ...extra });

describe('font traits', () => {
  it('reads bold and italic from PostScript names', () => {
    expect(traitsFromFontName('ABCDEF+Arial-BoldMT')).toEqual({ bold: true, italic: false });
    expect(traitsFromFontName('Helvetica-Oblique')).toEqual({ bold: false, italic: true });
    expect(traitsFromFontName('Times-BoldItalic')).toEqual({ bold: true, italic: true });
    expect(traitsFromFontName('Calibri-Light')).toEqual({ bold: false, italic: false });
    expect(traitsFromFontName('')).toEqual({ bold: false, italic: false });
  });

  it('puts traits and serif onto runs', () => {
    const [bold, serif] = runsFromPdfJsItems(
      [
        { str: 'Hi', transform: [10, 0, 0, 10, 0, 0], width: 10, fontName: 'f1' },
        { str: 'Yo', transform: [10, 0, 0, 10, 0, 0], width: 10, fontName: 'f2' },
      ],
      { f1: { fontFamily: 'sans-serif' }, f2: { fontFamily: 'serif' } },
      { f1: { bold: true, italic: false } }
    );
    expect(bold).toMatchObject({ bold: true });
    expect(bold?.serif).toBeUndefined();
    expect(serif).toMatchObject({ serif: true });
  });
});

describe('whitespace-only items', () => {
  it('are dropped so the gap between table cells stays visible', () => {
    const runs = runsFromPdfJsItems(
      [
        { str: 'Item', transform: [11, 0, 0, 11, 56, 700], width: 23 },
        { str: ' ', transform: [11, 0, 0, 11, 79, 700], width: 137 },
        { str: 'Qty', transform: [11, 0, 0, 11, 216, 700], width: 18 },
        { str: 'Widget', transform: [11, 0, 0, 11, 56, 682], width: 34 },
        { str: ' ', transform: [11, 0, 0, 11, 90, 682], width: 126 },
        { str: '4', transform: [11, 0, 0, 11, 216, 682], width: 6 },
      ],
      {}
    );
    expect(runs.map((r) => r.text)).toEqual(['Item', 'Qty', 'Widget', '4']);
    expect(buildBlocks([{ runs }])[0]).toEqual({ type: 'table', rows: [['Item', 'Qty'], ['Widget', '4']] });
  });
});

describe('bold and italic in blocks', () => {
  it('keeps styled spans inside a paragraph and omits spans when nothing is styled', () => {
    const blocks = buildBlocks([
      {
        runs: [run('Important:', 56, 700, { bold: true }), run(' read this carefully.', 56 + 52, 700), run('Plain line only.', 56, 640)],
      },
    ]);
    expect(blocks[0]).toEqual({
      type: 'paragraph',
      text: 'Important: read this carefully.',
      spans: [{ text: 'Important:', bold: true }, { text: ' read this carefully.' }],
    });
    expect(blocks[1]).toEqual({ type: 'paragraph', text: 'Plain line only.' });
  });

  it('keeps styling across wrapped lines and a hyphenated break', () => {
    const [block] = buildBlocks([{ runs: [run('an exam-', 56, 700, { italic: true }), run('ple of it.', 56, 688)] }]);
    expect(block).toMatchObject({ text: 'an example of it.', spans: [{ text: 'an exam', italic: true }, { text: 'ple of it.' }] });
  });

  it('keeps styling in list items', () => {
    const [block] = buildBlocks([{ runs: [run('• Key point', 72, 700, { bold: true }), run('• other', 72, 688)] }]);
    expect(block).toMatchObject({ type: 'list', items: ['Key point', 'other'], itemSpans: [[{ text: 'Key point', bold: true }], [{ text: 'other' }]] });
  });

  it('merges neighbours of the same style and trims', () => {
    expect(normalizeSpans([{ text: ' a ', bold: true }, { text: ' b', bold: true }, { text: ' c' }])).toEqual([{ text: 'a b', bold: true }, { text: ' c' }]);
  });
});

describe('two-column pages', () => {
  const left = ['The left column holds the first half of', 'the story and carries on for some lines', 'so that reading order matters a lot', 'when text is written row by row now'];
  const right = ['The right column holds the second half', 'of it and must come after all of the', 'left column when the words are read', 'back out in the order a person reads'];

  it('reads the left column fully, then the right, when rows were written across', () => {
    const runs = left.flatMap((text, i) => [run(text, 56, 700 - i * 14), run(right[i] ?? '', 310, 700 - i * 14)]);
    const text = buildBlocks([{ runs, width: 595, height: 842 }]).map((b) => (b.type === 'paragraph' ? b.text : '')).join(' | ');
    expect(text.indexOf('left column')).toBeLessThan(text.indexOf('back out'.slice(0, 4) === 'back' ? 'right column' : ''));
    expect(text.indexOf('when text is written row by row now')).toBeLessThan(text.indexOf('The right column'));
  });

  it('keeps a full-width heading above and a full-width footer below the columns', () => {
    const runs = [
      run('A heading that spans the whole page width and more', 56, 760, { size: 16, width: 420 }),
      ...left.flatMap((text, i) => [run(text, 56, 700 - i * 14), run(right[i] ?? '', 310, 700 - i * 14)]),
      run('Footer text spanning the full page width of this sample page.', 56, 300, { width: 420 }),
    ];
    const blocks = buildBlocks([{ runs }]);
    expect(blocks[0]).toMatchObject({ type: 'heading' });
    expect(JSON.stringify(blocks.at(-1))).toContain('Footer');
  });

  it('does not treat a table or a single column as columns', () => {
    const table = [run('Item', 56, 700, { width: 30 }), run('Qty', 300, 700, { width: 20 }), run('Widget', 56, 686, { width: 40 }), run('4', 300, 686, { width: 6 })];
    expect(buildBlocks([{ runs: table }])[0]).toMatchObject({ type: 'table' });
    const single = Array.from({ length: 10 }, (_, i) => run('One column of ordinary running prose that is quite long and wide', 56, 700 - i * 14, { width: 380 }));
    expect(buildBlocks([{ runs: single }])).toHaveLength(1);
  });
});

describe('pictures in blocks', () => {
  const page = (images: PageImage[]): PageContent => ({
    runs: [run('First paragraph sits above the picture.', 56, 700), run('Second paragraph sits below the picture.', 56, 300)],
    width: 595,
    height: 842,
    images,
  });

  it('puts a picture between the paragraphs it sits between', () => {
    const blocks = buildBlocks([page([image({ y: 400 })])]);
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'image', 'paragraph']);
  });

  it('appends a picture below all text to the end of its page', () => {
    expect(buildBlocks([page([image({ y: 50 })])]).map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'image']);
  });

  it('keeps several pictures in top-to-bottom order', () => {
    const blocks = buildBlocks([page([image({ y: 350, bytes: Uint8Array.of(9) }), image({ y: 500, bytes: Uint8Array.of(1) })])]);
    expect(collectImages(blocks).map((i) => i.bytes[0])).toEqual([1, 9]);
  });
});

describe('markdown output', () => {
  it('writes emphasis hugging the text and escapes inside it', () => {
    expect(spansToMarkdown([{ text: 'Note: ', bold: true }, { text: 'a_b ' }, { text: 'slanted', italic: true }, { text: '!' }])).toBe('**Note:** a\\_b *slanted*!');
    expect(spansToMarkdown([{ text: 'both', bold: true, italic: true }])).toBe('***both***');
    expect(spansToMarkdown([{ text: '# not a heading', bold: true }])).toBe('**\\# not a heading**'.replace('\\#', '#'));
  });

  it('links pictures only when asked, with stable names', () => {
    const blocks = buildBlocks([{ runs: [run('Before.', 56, 700), run('After.', 56, 300)], width: 595, height: 842, images: [image()] }]);
    expect(blocksToMarkdown(blocks)).toBe('Before.\n\nAfter.\n');
    expect(blocksToMarkdown(blocks, { images: true })).toBe('Before.\n\n![Image 1](images/image-1.png)\n\nAfter.\n');
  });

  it('writes list items with emphasis', () => {
    const blocks = buildBlocks([{ runs: [run('• Key point', 72, 700, { bold: true }), run('• other', 72, 688)] }]);
    expect(blocksToMarkdown(blocks)).toBe('- **Key point**\n- other\n');
  });
});

describe('docx output', () => {
  const parse = (xml: string) => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    return doc;
  };

  it('writes bold and italic runs', () => {
    const { xml } = documentXml([{ type: 'paragraph', text: 'ab', spans: [{ text: 'a', bold: true }, { text: 'b', italic: true }] }]);
    const doc = parse(xml);
    expect(doc.getElementsByTagName('w:b')).toHaveLength(1);
    expect(doc.getElementsByTagName('w:i')).toHaveLength(1);
  });

  it('embeds pictures with relationships, a media part and a content type', () => {
    const files = unzipSync(blocksToDocx([{ type: 'image', image: image() }], 'T'));
    expect(files['word/media/image1.png']).toEqual(PNG);
    expect(strFromU8(files['word/_rels/document.xml.rels'] ?? new Uint8Array())).toContain('Id="rId3"');
    expect(strFromU8(files['[Content_Types].xml'] ?? new Uint8Array())).toContain('Extension="png"');
    const doc = parse(strFromU8(files['word/document.xml'] ?? new Uint8Array()));
    expect(doc.getElementsByTagName('wp:inline')).toHaveLength(1);
    expect(doc.getElementsByTagName('a:blip')[0]?.getAttribute('r:embed')).toBe('rId3');
  });

  it('scales an oversized picture to the text width and keeps its aspect ratio', () => {
    const { xml } = documentXml([{ type: 'image', image: image({ width: 902, height: 451 }) }]);
    const extent = parse(xml).getElementsByTagName('wp:extent')[0];
    expect(Number(extent?.getAttribute('cx'))).toBe(451 * 12700);
    expect(Number(extent?.getAttribute('cy'))).toBe(Math.round(225.5 * 12700));
  });

  it('uses the document’s body size and serif face as defaults', () => {
    const styles = strFromU8(unzipSync(blocksToDocx([], 'T', { bodyPt: 9, serif: true }))['word/styles.xml'] ?? new Uint8Array());
    expect(styles).toContain('w:ascii="Times New Roman"');
    expect(styles).toContain('<w:sz w:val="18"/>');
  });

  it('derives the body size and face from the pages', () => {
    const pages: PageContent[] = [{ runs: [run('serif body text here', 0, 0, { size: 11, serif: true }), run('Title', 0, 50, { size: 24 })] }];
    expect(documentStyle(pages)).toEqual({ bodyPt: 11, serif: true });
  });
});

describe('fixed layout', () => {
  const pages: PageContent[] = [
    { width: 595, height: 842, runs: [run('Hello', 100, 700, { size: 12, bold: true }), run('World', 300, 700, { size: 12 })], images: [image({ x: 50, y: 100, width: 100, height: 50 })] },
    { width: 400, height: 300, runs: [run('Second page', 40, 250)] },
  ];

  it('lists each cell with its exact position', () => {
    const items = layoutPage(pages[0] as PageContent);
    expect(items.map((i) => [i.x, i.y, i.spans[0]?.text])).toEqual([[100, 700, 'Hello'], [300, 700, 'World']]);
  });

  it('writes a framed paragraph per text item, one section per page and an anchored picture', () => {
    const files = unzipSync(pagesToFixedDocx(pages, 'Fixed'));
    const xml = strFromU8(files['word/document.xml'] ?? new Uint8Array());
    const doc = parse(xml);
    expect(doc.getElementsByTagName('w:framePr')).toHaveLength(3);
    expect(doc.getElementsByTagName('w:sectPr')).toHaveLength(2);
    expect(doc.getElementsByTagName('wp:anchor')).toHaveLength(1);
    const frame = doc.getElementsByTagName('w:framePr')[0];
    expect(frame?.getAttribute('w:x')).toBe(String(100 * 20));
    expect(Number(frame?.getAttribute('w:y'))).toBeCloseTo((842 - 700 - 12 * 0.92) * 20, -1);
    const pageSizes = [...doc.getElementsByTagName('w:pgSz')].map((node) => node.getAttribute('w:w'));
    expect(pageSizes).toEqual([String(595 * 20), String(400 * 20)]);
    expect(files['word/media/image1.png']).toEqual(PNG);
  });

  it('is valid for an empty document', () => {
    parse(strFromU8(unzipSync(pagesToFixedDocx([], 'Empty'))['word/document.xml'] ?? new Uint8Array()));
  });

  function parse(xml: string) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    return doc;
  }
});

describe('picture geometry', () => {
  it('composes matrices outer-after-inner', () => {
    expect(multiply([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 10, 20])).toEqual([2, 0, 0, 2, 20, 40]);
    expect(multiply(IDENTITY, [3, 0, 0, 4, 5, 6])).toEqual([3, 0, 0, 4, 5, 6]);
  });

  it('finds the box an image is drawn into', () => {
    const bounds = imageBounds([120, 0, 0, 80, 56, 400], (x, y) => [x, y]);
    expect(bounds).toEqual({ x: 56, y: 400, width: 120, height: 80 });
  });

  it('handles a rotated placement', () => {
    const bounds = imageBounds([0, 100, -50, 0, 200, 100], (x, y) => [x, y]);
    expect(bounds).toEqual({ x: 150, y: 100, width: 50, height: 100 });
  });

  it('drops specks and page-sized backgrounds', () => {
    expect(isWorthKeeping({ x: 0, y: 0, width: 10, height: 10 }, 595, 842)).toBe(false);
    expect(isWorthKeeping({ x: 0, y: 0, width: 595, height: 842 }, 595, 842)).toBe(false);
    expect(isWorthKeeping({ x: 0, y: 0, width: 200, height: 100 }, 595, 842)).toBe(true);
  });

  it('expands RGB, RGBA and 1-bit data to RGBA and refuses short or unknown data', () => {
    expect([...(toRgba(2, Uint8Array.of(1, 2, 3), 1, 1) ?? [])]).toEqual([1, 2, 3, 255]);
    expect([...(toRgba(3, Uint8Array.of(1, 2, 3, 4), 1, 1) ?? [])]).toEqual([1, 2, 3, 4]);
    expect([...(toRgba(1, Uint8Array.of(0b10000000), 2, 1) ?? [])]).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
    expect(toRgba(2, Uint8Array.of(1, 2), 1, 1)).toBeNull();
    expect(toRgba(9, Uint8Array.of(1), 1, 1)).toBeNull();
    expect(toRgba(2, Uint8Array.of(1, 2, 3), 0, 1)).toBeNull();
  });

  it('fits within a limit without enlarging', () => {
    expect(fitWithin(3200, 1600, 1600)).toEqual({ width: 1600, height: 800 });
    expect(fitWithin(100, 50, 1600)).toEqual({ width: 100, height: 50 });
  });
});

describe('rich sample PDF', () => {
  it('builds a PNG that starts with the PNG signature and a three-page PDF', async () => {
    expect([...gradientPng(8, 4).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(await buildRichSamplePdf())).getPageCount()).toBe(3);
  });
});
