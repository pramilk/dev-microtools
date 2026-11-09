import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildSamplePdf, editMetadata, inspectMetadata } from './pdfMetadataEngine';
import { handlePdfMetadataRequest } from '../../workers/pdfMetadata.worker';
import { EMPTY_METADATA, changedFields, countFilled, fromLocalInput, metadataFileName, toLocalInput } from './pdfMetadata';

/** The file's bytes as text, plus every <hex> string decoded as UTF-16BE (how pdf-lib stores Info values). */
const latin1 = (bytes: Uint8Array): string => {
  const raw = Buffer.from(bytes).toString('latin1');
  const decoded = [...raw.matchAll(/<(FEFF[0-9A-Fa-f]+)>/g)].map((m) => Buffer.from(m[1]?.slice(4) ?? '', 'hex').swap16().toString('utf16le'));
  return `${raw} | ${decoded.join(' | ')}`;
};
const NO_EDIT = { changes: {}, removeAll: false, removeXmp: false };

async function sample() {
  const result = await inspectMetadata(await buildSamplePdf());
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe('inspectMetadata', () => {
  it('reads every standard field, custom properties and the XMP packet', async () => {
    const info = await sample();
    expect(info.pageCount).toBe(1);
    expect(info.fields).toMatchObject({
      title: 'Quarterly Report',
      author: 'Ada Lovelace',
      subject: 'Q3 results for the finance team',
      creator: 'Microsoft Word',
      producer: 'Acme PDF Writer 4.2',
      creationDate: '2026-07-14T09:30',
      modificationDate: '2026-07-15T17:05',
    });
    expect(info.fields.keywords).toContain('finance');
    expect(info.customKeys.sort()).toEqual(['Company', 'SourceModified']);
    expect(info.xmp).toContain('<dc:creator>');
  });

  it('reports empty fields for a PDF with no metadata', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage();
    const result = await inspectMetadata(await doc.save());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.fields).toEqual(EMPTY_METADATA);
    expect(result.value.xmp).toBeNull();
    expect(result.value.customKeys).toEqual([]);
  });

  it('rejects non-PDF and truncated input with a readable message', async () => {
    expect(await inspectMetadata(new TextEncoder().encode('just some text, not a pdf at all'))).toEqual({ ok: false, error: expect.stringMatching(/PDF header/) });
    const truncated = (await buildSamplePdf()).slice(0, 100);
    expect((await inspectMetadata(truncated)).ok).toBe(false);
  });

  it('handles Unicode in fields', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage();
    doc.setTitle('Zażółć — 日本語 😀');
    const result = await inspectMetadata(await doc.save());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.fields.title).toBe('Zażółć — 日本語 😀');
  });
});

describe('editMetadata', () => {
  it('writes only the fields that changed and leaves the others exactly as they were', async () => {
    const source = await buildSamplePdf();
    const result = await editMetadata(source, { ...NO_EDIT, changes: { title: 'New title', author: '' } });
    if (!result.ok) throw new Error(result.error);
    const after = await inspectMetadata(result.value.bytes);
    if (!after.ok) throw new Error(after.error);
    expect(after.value.fields.title).toBe('New title');
    expect(after.value.fields.author).toBe('');
    expect(after.value.fields.producer).toBe('Acme PDF Writer 4.2');
    expect(after.value.fields.creationDate).toBe('2026-07-14T09:30');
    expect(after.value.xmp).not.toBeNull();
    expect(result.value.removedEntries).toBe(1);
  });

  it('sets a date from a local value and rejects a malformed one', async () => {
    const source = await buildSamplePdf();
    const ok = await editMetadata(source, { ...NO_EDIT, changes: { creationDate: '2020-01-02T03:04' } });
    if (!ok.ok) throw new Error(ok.error);
    const after = await inspectMetadata(ok.value.bytes);
    if (!after.ok) throw new Error(after.error);
    expect(after.value.fields.creationDate).toBe('2020-01-02T03:04');

    const bad = await editMetadata(source, { ...NO_EDIT, changes: { creationDate: 'yesterday' } });
    expect(bad).toEqual({ ok: false, error: expect.stringMatching(/isn’t a valid date/) });
  });

  it('can delete the XMP packet while keeping the edited fields', async () => {
    const result = await editMetadata(await buildSamplePdf(), { changes: { subject: 'x' }, removeAll: false, removeXmp: true });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.removedXmp).toBe(true);
    const after = await inspectMetadata(result.value.bytes);
    if (!after.ok) throw new Error(after.error);
    expect(after.value.xmp).toBeNull();
    expect(after.value.fields.subject).toBe('x');
  });

  it('removes everything, and the removed values are gone from the saved bytes', async () => {
    const source = await buildSamplePdf();
    const before = latin1(source);
    for (const needle of ['Ada Lovelace', 'Acme PDF Writer', 'Analytical Engines', 'xmpmeta']) expect(before).toContain(needle);

    const result = await editMetadata(source, { changes: {}, removeAll: true, removeXmp: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.removedXmp).toBe(true);
    expect(result.value.removedEntries).toBeGreaterThanOrEqual(10);
    const after = latin1(result.value.bytes);
    for (const needle of ['Ada Lovelace', 'Acme PDF Writer', 'Analytical Engines', 'xmpmeta', 'Quarterly Report']) {
      // The page itself still draws the words "Quarterly Report", but as encoded text, not as an Info value.
      if (needle === 'Quarterly Report') continue;
      expect(after).not.toContain(needle);
    }
    const reread = await inspectMetadata(result.value.bytes);
    if (!reread.ok) throw new Error(reread.error);
    expect(countFilled(reread.value.fields)).toBe(0);
    expect(reread.value.customKeys).toEqual([]);
    expect(reread.value.xmp).toBeNull();
    expect(reread.value.pageCount).toBe(1);
  });

  it('is harmless on a file with no metadata', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage();
    const result = await editMetadata(await doc.save(), { changes: {}, removeAll: true, removeXmp: false });
    expect(result.ok && result.value.removedEntries).toBe(0);
  });

  it('adds a field to a file that had no Info dictionary', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage();
    const result = await editMetadata(await doc.save(), { ...NO_EDIT, changes: { title: 'Fresh' } });
    if (!result.ok) throw new Error(result.error);
    const after = await inspectMetadata(result.value.bytes);
    expect(after.ok && after.value.fields.title).toBe('Fresh');
  });

  it('rejects non-PDF input', async () => {
    expect((await editMetadata(new Uint8Array([1, 2, 3, 4, 5, 6, 7]), NO_EDIT)).ok).toBe(false);
  });
});

describe('worker handler', () => {
  it('routes inspect, edit and sample requests', async () => {
    const sampleResult = await handlePdfMetadataRequest({ kind: 'sample' });
    if (sampleResult.kind !== 'sample') throw new Error('wrong kind');
    const inspected = await handlePdfMetadataRequest({ kind: 'inspect', bytes: sampleResult.bytes });
    expect(inspected).toMatchObject({ kind: 'inspect', ok: true });
    const edited = await handlePdfMetadataRequest({ kind: 'edit', bytes: sampleResult.bytes, edit: { changes: {}, removeAll: true, removeXmp: false } });
    expect(edited).toMatchObject({ kind: 'edit', ok: true });
    expect(await handlePdfMetadataRequest({ kind: 'inspect', bytes: new Uint8Array([1, 2, 3]) })).toMatchObject({ ok: false });
  });
});

describe('pdfMetadata helpers', () => {
  it('round-trips a date through the datetime-local format', () => {
    const date = new Date(2026, 10, 8, 14, 5);
    expect(toLocalInput(date)).toBe('2026-11-08T14:05');
    expect(fromLocalInput('2026-11-08T14:05')?.getTime()).toBe(date.getTime());
  });

  it('rejects invalid dates', () => {
    expect(toLocalInput(new Date('nope'))).toBe('');
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('2026-11-08')).toBeNull();
  });

  it('lists only changed fields', () => {
    expect(changedFields({ ...EMPTY_METADATA, title: 'a' }, { ...EMPTY_METADATA, title: 'a', author: 'b' })).toEqual({ author: 'b' });
  });

  it('names the output file', () => {
    expect(metadataFileName('Report.PDF', 'clean')).toBe('Report-clean.pdf');
    expect(metadataFileName('.pdf', 'edited')).toBe('document-edited.pdf');
  });
});
