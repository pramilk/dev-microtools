import { describe, it, expect } from 'vitest';
import { coverage, findDrawingRegions } from './pdfImagePlacement';
import { buildBlocks, layoutPage, withoutWatermarks, type TextRun } from './pdfTextExtract';
import { pagesToFixedDocx } from './pdfToDocx';
import { strFromU8, unzipSync } from 'fflate';

/** An RGBA picture with opaque rectangles at the given pixel boxes. */
function picture(width: number, height: number, boxes: Array<[number, number, number, number]>): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y, w, h] of boxes) {
    for (let j = y; j < y + h; j += 1) for (let i = x; i < x + w; i += 1) data[(j * width + i) * 4 + 3] = 255;
  }
  return data;
}

describe('findDrawingRegions', () => {
  it('finds separate drawings and merges strokes that sit close together', () => {
    const data = picture(400, 300, [
      [20, 20, 60, 40],
      [90, 20, 40, 40], // 10px from the first: one drawing
      [250, 200, 80, 60], // far away: another
    ]);
    const boxes = findDrawingRegions(data, 400, 300).sort((a, b) => a.x - b.x);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatchObject({ x: 16, y: 16 });
    expect(boxes[0]?.width).toBeGreaterThanOrEqual(110);
    expect(boxes[1]?.x).toBeGreaterThanOrEqual(248);
  });

  it('returns nothing for an empty picture, bad sizes or short data', () => {
    expect(findDrawingRegions(new Uint8ClampedArray(400 * 300 * 4), 400, 300)).toEqual([]);
    expect(findDrawingRegions(new Uint8ClampedArray(10), 400, 300)).toEqual([]);
    expect(findDrawingRegions(new Uint8ClampedArray(0), 0, 0)).toEqual([]);
  });

  it('keeps boxes inside the picture even at the edges', () => {
    const [box] = findDrawingRegions(picture(100, 100, [[90, 90, 10, 10]]), 100, 100);
    expect(box && box.x + box.width).toBeLessThanOrEqual(100);
    expect(box && box.y + box.height).toBeLessThanOrEqual(100);
  });

  it('handles a large picture', () => {
    const boxes = findDrawingRegions(picture(2000, 2000, [[100, 100, 800, 800]]), 2000, 2000);
    expect(boxes).toHaveLength(1);
  });
});

describe('coverage', () => {
  it('measures how much of one box lies inside another', () => {
    const outer = { x: 0, y: 0, width: 100, height: 100 };
    expect(coverage({ x: 10, y: 10, width: 20, height: 20 }, outer)).toBe(1);
    expect(coverage({ x: 90, y: 0, width: 20, height: 10 }, outer)).toBeCloseTo(0.5);
    expect(coverage({ x: 200, y: 200, width: 5, height: 5 }, outer)).toBe(0);
    expect(coverage({ x: 0, y: 0, width: 0, height: 0 }, outer)).toBe(0);
  });
});

describe('watermarks', () => {
  const run = (text: string, size: number, y = 500): TextRun => ({ text, x: 100, y, width: text.length * size * 0.6, size, mono: false });

  it('drops a huge one-letter run and keeps normal and large headings', () => {
    const runs = [run('B', 300), run('Heading words here', 20, 700), run('Body text that is ordinary.', 11, 650)];
    expect(withoutWatermarks(runs, 11).map((r) => r.text)).toEqual(['Heading words here', 'Body text that is ordinary.']);
  });

  it('keeps a huge run of longer text', () => {
    expect(withoutWatermarks([run('Big title', 80)], 11)).toHaveLength(1);
  });

  it('keeps the watermark out of blocks and of the fixed layout', () => {
    const page = { runs: [run('B', 300), run('Some body text sits here.', 11, 650), run('More body text sits here.', 11, 636)], width: 595, height: 842 };
    expect(JSON.stringify(buildBlocks([page]))).not.toContain('"B"');
    expect(layoutPage(page, 11).map((i) => i.spans[0]?.text)).not.toContain('B');
    const xml = strFromU8(unzipSync(pagesToFixedDocx([page], 't'))['word/document.xml'] ?? new Uint8Array());
    expect(xml).not.toMatch(/<w:t[^>]*>B<\/w:t>/);
  });
});

describe('fixed layout drawings', () => {
  it('anchors the page drawings picture and not the separate pictures beside it', () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
    const page = {
      runs: [],
      width: 595,
      height: 842,
      background: { x: 0, y: 0, width: 595, height: 842, bytes: png },
      images: [{ x: 10, y: 10, width: 50, height: 50, bytes: Uint8Array.of(1, 2, 3, 4) }],
    };
    const files = unzipSync(pagesToFixedDocx([page], 't'));
    expect(Object.keys(files).filter((n) => n.startsWith('word/media/'))).toEqual(['word/media/image1.png']);
    expect(files['word/media/image1.png']).toEqual(png);
  });
});
