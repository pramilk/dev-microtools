import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFString, StandardFonts, decodePDFRawStream, rgb, type PDFObject } from 'pdf-lib';
import { type ToolResult, ok, err } from './result';
import { looksLikePdf } from './pdfFile';
import {
  EMPTY_METADATA,
  METADATA_FIELDS,
  fromLocalInput,
  toLocalInput,
  type MetadataEdit,
  type MetadataInspection,
  type MetadataOutput,
  type PdfMetadataFields,
} from './pdfMetadata';

/**
 * The PDF Metadata pipeline. Imported only by `workers/pdfMetadata.worker.ts`, so pdf-lib never
 * loads on the page itself.
 *
 * Metadata lives in two places: the document Info dictionary (title, author, …) and an optional
 * XMP packet — an XML stream that repeats the same facts and more. Removing only one leaves the
 * other behind, so "remove all" clears both, and also deletes the orphaned objects from the
 * file (dropping a reference alone would leave the bytes in the output).
 */

const NOT_PDF_MESSAGE = 'This file doesn’t start with a PDF header, so it isn’t a PDF — it may be a different file type renamed to .pdf.';
const ENCRYPTED_MESSAGE =
  'This PDF is password-protected, so its metadata can’t be rewritten. Remove the password with Unlock PDF first, then edit the unlocked copy.';
const UNREADABLE_MESSAGE = 'This file couldn’t be read as a PDF — it may be damaged or truncated. Try re-exporting it from the app that created it.';

const name = (value: string): PDFName => PDFName.of(value);
const METADATA = name('Metadata');
const STANDARD_NAMES = new Set(METADATA_FIELDS.map((field) => field.pdfName));

async function load(bytes: Uint8Array): Promise<ToolResult<PDFDocument>> {
  if (!looksLikePdf(bytes)) return err(NOT_PDF_MESSAGE);
  let doc: PDFDocument;
  try {
    // `updateMetadata: false` stops pdf-lib stamping its own Producer and dates on load.
    doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false, ignoreEncryption: true });
  } catch {
    return err(UNREADABLE_MESSAGE);
  }
  if (doc.isEncrypted) return err(ENCRYPTED_MESSAGE);
  return ok(doc);
}

function infoDict(doc: PDFDocument): PDFDict | undefined {
  const entry = doc.context.trailerInfo.Info;
  const found = entry ? doc.context.lookup(entry) : undefined;
  return found instanceof PDFDict ? found : undefined;
}

function ensureInfoDict(doc: PDFDocument): PDFDict {
  const existing = infoDict(doc);
  if (existing) return existing;
  const created = doc.context.obj({});
  doc.context.trailerInfo.Info = doc.context.register(created);
  return created;
}

function textOf(object: PDFObject | undefined): string {
  if (object instanceof PDFString || object instanceof PDFHexString) return object.decodeText();
  return '';
}

function dateOf(object: PDFObject | undefined): string {
  if (!(object instanceof PDFString) && !(object instanceof PDFHexString)) return '';
  try {
    return toLocalInput(object.decodeDate());
  } catch {
    return '';
  }
}

function readXmp(doc: PDFDocument): string | null {
  const stream = doc.catalog.lookup(METADATA);
  if (!(stream instanceof PDFRawStream)) return null;
  try {
    return new TextDecoder('utf-8').decode(decodePDFRawStream(stream).decode());
  } catch {
    return null;
  }
}

export async function inspectMetadata(bytes: Uint8Array): Promise<ToolResult<MetadataInspection>> {
  const loaded = await load(bytes);
  if (!loaded.ok) return loaded;
  const doc = loaded.value;
  const info = infoDict(doc);
  const fields: PdfMetadataFields = { ...EMPTY_METADATA };
  const customKeys: string[] = [];
  if (info) {
    for (const field of METADATA_FIELDS) {
      const value = info.lookup(name(field.pdfName));
      fields[field.key] = field.kind === 'date' ? dateOf(value) : textOf(value);
    }
    for (const key of info.keys()) {
      const decoded = key.decodeText();
      if (!STANDARD_NAMES.has(decoded)) customKeys.push(decoded);
    }
  }
  return ok({ fields, pageCount: doc.getPageCount(), xmp: readXmp(doc), customKeys });
}

/** Removes the catalog's XMP packet and the stream object behind it. */
function removeXmp(doc: PDFDocument): boolean {
  const entry = doc.catalog.get(METADATA);
  if (entry === undefined) return false;
  doc.catalog.delete(METADATA);
  if (entry instanceof PDFRef) doc.context.delete(entry);
  return true;
}

export async function editMetadata(bytes: Uint8Array, edit: MetadataEdit): Promise<ToolResult<MetadataOutput>> {
  const loaded = await load(bytes);
  if (!loaded.ok) return loaded;
  const doc = loaded.value;
  let removedEntries = 0;

  if (edit.removeAll) {
    const info = infoDict(doc);
    if (info) {
      for (const key of [...info.keys()]) {
        info.delete(key);
        removedEntries += 1;
      }
    }
  } else {
    const info = ensureInfoDict(doc);
    for (const field of METADATA_FIELDS) {
      const value = edit.changes[field.key];
      if (value === undefined) continue;
      const key = name(field.pdfName);
      if (value === '') {
        if (info.has(key)) removedEntries += 1;
        info.delete(key);
      } else if (field.kind === 'date') {
        const date = fromLocalInput(value);
        if (!date) return err(`“${field.label}” isn’t a valid date and time — pick one from the date picker, or clear the field.`);
        info.set(key, PDFString.fromDate(date));
      } else {
        info.set(key, PDFHexString.fromText(value));
      }
    }
  }

  const removedXmp = edit.removeAll || edit.removeXmp ? removeXmp(doc) : false;
  try {
    // Classic cross-reference output: object streams would hide nothing here, but keep every
    // value readable to simple tools and consistent with the other PDF tools.
    return ok({ bytes: await doc.save({ useObjectStreams: false }), removedEntries, removedXmp });
  } catch {
    return err('The PDF couldn’t be saved — the file may be damaged. Try re-exporting it from the app that created it.');
  }
}

/** The "Load example" PDF: one page, a full Info dictionary, two custom properties and an XMP packet. */
export async function buildSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([595, 842]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText('Quarterly Report', { x: 56, y: 770, size: 26, font: bold, color: rgb(0.1, 0.12, 0.15) });
  page.drawText('Open the metadata fields below to see what this file reveals about its author.', { x: 56, y: 735, size: 11, font: regular, color: rgb(0.1, 0.12, 0.15) });

  doc.setTitle('Quarterly Report');
  doc.setAuthor('Ada Lovelace');
  doc.setSubject('Q3 results for the finance team');
  doc.setKeywords(['finance', 'q3', 'internal']);
  doc.setCreator('Microsoft Word');
  doc.setProducer('Acme PDF Writer 4.2');
  doc.setCreationDate(new Date(2026, 6, 14, 9, 30));
  doc.setModificationDate(new Date(2026, 6, 15, 17, 5));
  const info = infoDict(doc);
  info?.set(name('Company'), PDFHexString.fromText('Analytical Engines Ltd'));
  info?.set(name('SourceModified'), PDFString.of('D:20260714093000'));

  const xmp =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">' +
    '<dc:creator><rdf:Seq><rdf:li>Ada Lovelace</rdf:li></rdf:Seq></dc:creator><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Quarterly Report</rdf:li></rdf:Alt></dc:title>' +
    '<xmp:CreatorTool>Microsoft Word</xmp:CreatorTool></rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>';
  const stream = doc.context.stream(xmp, { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(METADATA, doc.context.register(stream));
  return await doc.save({ useObjectStreams: false });
}
