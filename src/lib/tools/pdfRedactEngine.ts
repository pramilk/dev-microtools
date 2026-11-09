import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { type ToolResult, ok, err } from './result';
import { looksLikePdf } from './pdfFile';

/**
 * The Redact PDF assembler. Imported dynamically by the island, so pdf-lib never loads on the
 * page itself.
 *
 * Redaction here is done the only way that is actually safe: every page that has a box is
 * replaced by a picture of itself with the boxes already burned in. The original text, fonts
 * and vector content of that page are not in the output at all — there is nothing underneath
 * a box to select, copy or un-hide. Pages without boxes are copied across unchanged.
 *
 * The output is a brand-new document, so the source's document metadata, bookmarks, form
 * fields and attachments are not carried over either.
 */

export interface RedactedPage {
  /** 0-based index of the source page this image replaces. */
  pageIndex: number;
  bytes: Uint8Array;
  format: 'jpeg' | 'png';
  /** The size the page should have in the output, in points. */
  widthPt: number;
  heightPt: number;
}

export interface RedactedPdf {
  bytes: Uint8Array;
  /** 1-based numbers of pages that were replaced by images. */
  redactedPages: number[];
  copiedPages: number;
}

const NOT_PDF_MESSAGE = 'This file doesn’t start with a PDF header, so it isn’t a PDF — it may be a different file type renamed to .pdf.';
const ENCRYPTED_MESSAGE = 'This PDF is password-protected. Remove the password with Unlock PDF first, then redact the unlocked copy.';
const UNREADABLE_MESSAGE = 'This file couldn’t be read as a PDF — it may be damaged or truncated. Try re-exporting it from the app that created it.';

export async function buildRedactedPdf(source: Uint8Array, replaced: readonly RedactedPage[]): Promise<ToolResult<RedactedPdf>> {
  if (!looksLikePdf(source)) return err(NOT_PDF_MESSAGE);
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(source, { updateMetadata: false, throwOnInvalidObject: false, ignoreEncryption: true });
  } catch {
    return err(UNREADABLE_MESSAGE);
  }
  if (src.isEncrypted) return err(ENCRYPTED_MESSAGE);

  const pageCount = src.getPageCount();
  const byIndex = new Map<number, RedactedPage>();
  for (const page of replaced) {
    if (!Number.isInteger(page.pageIndex) || page.pageIndex < 0 || page.pageIndex >= pageCount) {
      return err(`Page ${page.pageIndex + 1} doesn’t exist in this PDF (it has ${pageCount}).`);
    }
    byIndex.set(page.pageIndex, page);
  }

  try {
    const out = await PDFDocument.create({ updateMetadata: false });
    const keep = Array.from({ length: pageCount }, (_, i) => i).filter((i) => !byIndex.has(i));
    const copied = keep.length > 0 ? await out.copyPages(src, keep) : [];
    let nextCopied = 0;
    for (let i = 0; i < pageCount; i += 1) {
      const redacted = byIndex.get(i);
      if (!redacted) {
        const page = copied[nextCopied];
        nextCopied += 1;
        if (page) out.addPage(page);
        continue;
      }
      const image = redacted.format === 'png' ? await out.embedPng(redacted.bytes) : await out.embedJpg(redacted.bytes);
      const page = out.addPage([redacted.widthPt, redacted.heightPt]);
      page.drawImage(image, { x: 0, y: 0, width: redacted.widthPt, height: redacted.heightPt });
    }
    const bytes = await out.save({ useObjectStreams: false });
    return ok({ bytes, redactedPages: [...byIndex.keys()].sort((a, b) => a - b).map((i) => i + 1), copiedPages: keep.length });
  } catch (thrown: unknown) {
    return err(`The redacted PDF couldn’t be built${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
  }
}

/** The "Load example" PDF: an employee record with an email, phone and account number, plus a second page repeating the email. */
export async function buildRedactSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.12, 0.15);
  const first = doc.addPage([595, 842]);
  first.drawText('Employee record', { x: 56, y: 770, size: 24, font: bold, color: ink });
  const lines = [
    'Name: Grace Hopper',
    'Email: grace.hopper@example.com',
    'Phone: +1 (555) 010-2368',
    'Account number: 4929123456781234',
    'Department: Engineering',
  ];
  lines.forEach((line, i) => first.drawText(line, { x: 56, y: 725 - i * 26, size: 13, font: regular, color: ink }));
  const second = doc.addPage([595, 842]);
  second.drawText('Notes', { x: 56, y: 770, size: 20, font: bold, color: ink });
  second.drawText('Contact grace.hopper@example.com to arrange access.', { x: 56, y: 735, size: 12, font: regular, color: ink });
  second.drawText('This page is otherwise public.', { x: 56, y: 713, size: 12, font: regular, color: ink });
  doc.setTitle('Employee record (sample)');
  return await doc.save({ useObjectStreams: false });
}
