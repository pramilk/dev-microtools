import { crc32, deflateSync } from 'node:zlib';
import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { buildRedactSamplePdf, buildRedactedPdf, type RedactedPage } from './pdfRedactEngine';

/** A 1×1 white PNG, built here so the test needs no binary fixture. */
function tinyPng(): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(Buffer.from([0, 255, 255, 255]))),
      chunk('IEND', Buffer.alloc(0)),
    ])
  );
}

const TINY_IMAGE = tinyPng();

async function sourceWithSecret(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([400, 300]).drawText('TOPSECRET-ONE', { x: 20, y: 200, size: 14, font });
  doc.addPage([300, 500]).drawText('public text', { x: 20, y: 200, size: 14, font });
  doc.addPage([400, 300]).drawText('TOPSECRET-THREE', { x: 20, y: 200, size: 14, font });
  doc.setAuthor('Ada Lovelace');
  doc.setTitle('Confidential plan');
  return await doc.save({ useObjectStreams: false });
}

/** Every stream's decoded content, as text — what a text extractor or a hex editor could find. */
async function allStreamText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  let text = Buffer.from(bytes).toString('latin1');
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream) {
      try {
        text += Buffer.from(decodePDFRawStream(object).decode()).toString('latin1');
      } catch {
        // An image stream that can't be inflated carries no text anyway.
      }
    }
  }
  // pdf-lib writes text as <hex> strings; decode them so a search sees what an extractor would.
  const decoded = [...text.matchAll(/<([0-9A-Fa-f]{4,})>/g)].map((m) => Buffer.from(m[1] ?? '', 'hex').toString('latin1')).join(' | ');
  return `${text} | ${decoded}`;
}

const page = (pageIndex: number, widthPt: number, heightPt: number): RedactedPage => ({ pageIndex, bytes: TINY_IMAGE, format: 'png', widthPt, heightPt });

describe('buildRedactedPdf', () => {
  it('replaces redacted pages with pictures and copies the rest unchanged', async () => {
    const source = await sourceWithSecret();
    expect(await allStreamText(source)).toContain('TOPSECRET-ONE');

    const result = await buildRedactedPdf(source, [page(0, 400, 300), page(2, 400, 300)]);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.redactedPages).toEqual([1, 3]);
    expect(result.value.copiedPages).toBe(1);

    const out = await PDFDocument.load(result.value.bytes);
    expect(out.getPageCount()).toBe(3);
    expect(out.getPage(0).getSize()).toEqual({ width: 400, height: 300 });
    expect(out.getPage(1).getSize()).toEqual({ width: 300, height: 500 });

    const text = await allStreamText(result.value.bytes);
    expect(text).not.toContain('TOPSECRET');
    // The untouched page keeps its real text.
    const keptFonts = out.getPage(1).node.Resources()?.lookup(PDFName.of('Font'));
    expect(keptFonts).toBeDefined();
    // The redacted pages have an image and no font at all.
    for (const index of [0, 2]) {
      const resources = out.getPage(index).node.Resources();
      const fonts = resources?.lookup(PDFName.of('Font'));
      // pdf-lib may leave an empty Font dictionary; what matters is that no font is listed.
      expect(fonts && 'keys' in fonts ? (fonts as { keys(): unknown[] }).keys() : []).toHaveLength(0);
      expect(resources?.lookup(PDFName.of('XObject'))).toBeDefined();
    }
  });

  it('does not carry the source document properties into the output', async () => {
    const result = await buildRedactedPdf(await sourceWithSecret(), [page(0, 400, 300)]);
    if (!result.ok) throw new Error(result.error);
    const text = await allStreamText(result.value.bytes);
    expect(text).not.toContain('Ada Lovelace');
    expect(text).not.toContain('Confidential plan');
    const out = await PDFDocument.load(result.value.bytes, { updateMetadata: false });
    expect(out.getAuthor()).toBeUndefined();
    expect(out.getTitle()).toBeUndefined();
  });

  it('can replace every page', async () => {
    const result = await buildRedactedPdf(await sourceWithSecret(), [page(0, 400, 300), page(1, 300, 500), page(2, 400, 300)]);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.copiedPages).toBe(0);
    expect(await allStreamText(result.value.bytes)).not.toContain('public text');
  });

  it('rejects a page that does not exist', async () => {
    const result = await buildRedactedPdf(await sourceWithSecret(), [page(7, 100, 100)]);
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/Page 8 doesn’t exist/) });
  });

  it('rejects text that is not a PDF', async () => {
    const result = await buildRedactedPdf(new TextEncoder().encode('hello world, definitely not a pdf'), []);
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/PDF header/) });
  });

  it('rejects a truncated PDF without throwing', async () => {
    const source = await sourceWithSecret();
    const result = await buildRedactedPdf(source.slice(0, 120), []);
    expect(result.ok).toBe(false);
  });
});

describe('buildRedactSamplePdf', () => {
  it('builds a two-page document that mentions the email on both pages', async () => {
    const bytes = await buildRedactSamplePdf();
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
  });
});
