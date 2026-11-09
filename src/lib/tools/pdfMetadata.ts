/**
 * Types and pure helpers for the PDF Metadata tool. No pdf-lib here: the island imports this
 * module on page load, the engine (`pdfMetadataEngine.ts`) only ever runs inside the worker.
 */

export interface PdfMetadataFields {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  /** `YYYY-MM-DDTHH:mm` in the visitor's local time (an `<input type="datetime-local">` value), or ''. */
  creationDate: string;
  modificationDate: string;
}

export type MetadataKey = keyof PdfMetadataFields;

export interface MetadataFieldInfo {
  key: MetadataKey;
  label: string;
  /** The entry's name in the PDF Info dictionary. */
  pdfName: string;
  kind: 'text' | 'date';
  hint: string;
}

export const METADATA_FIELDS: readonly MetadataFieldInfo[] = [
  { key: 'title', label: 'Title', pdfName: 'Title', kind: 'text', hint: 'Shown in the browser tab and PDF viewers’ title bar.' },
  { key: 'author', label: 'Author', pdfName: 'Author', kind: 'text', hint: 'Often the name of whoever created the file — the usual privacy leak.' },
  { key: 'subject', label: 'Subject', pdfName: 'Subject', kind: 'text', hint: 'A one-line description of what the document is about.' },
  { key: 'keywords', label: 'Keywords', pdfName: 'Keywords', kind: 'text', hint: 'Search terms, usually separated by commas or semicolons.' },
  { key: 'creator', label: 'Creator', pdfName: 'Creator', kind: 'text', hint: 'The application the content was written in, for example “Microsoft Word”.' },
  { key: 'producer', label: 'Producer', pdfName: 'Producer', kind: 'text', hint: 'The software that wrote the PDF file itself.' },
  { key: 'creationDate', label: 'Created', pdfName: 'CreationDate', kind: 'date', hint: 'When the file was first made, in your local time.' },
  { key: 'modificationDate', label: 'Modified', pdfName: 'ModDate', kind: 'date', hint: 'When the file was last changed, in your local time.' },
];

export const EMPTY_METADATA: PdfMetadataFields = {
  title: '',
  author: '',
  subject: '',
  keywords: '',
  creator: '',
  producer: '',
  creationDate: '',
  modificationDate: '',
};

export interface MetadataInspection {
  fields: PdfMetadataFields;
  pageCount: number;
  /** The raw XMP packet when the file has one. */
  xmp: string | null;
  /** Info-dictionary entries beyond the eight standard ones (custom properties). */
  customKeys: string[];
}

export interface MetadataEdit {
  /** Only the fields whose value changed; '' removes the entry. */
  changes: Partial<PdfMetadataFields>;
  /** Wipe the whole Info dictionary and delete the XMP packet. */
  removeAll: boolean;
  /** Also delete the XMP packet when editing (XMP repeats title/author and can contradict the new values). */
  removeXmp: boolean;
}

export interface MetadataOutput {
  bytes: Uint8Array;
  /** Info-dictionary entries and XMP packets that were removed, for the result message. */
  removedEntries: number;
  removedXmp: boolean;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** A Date as a `datetime-local` value in the local time zone. */
export function toLocalInput(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Parses a `datetime-local` value; null when it is empty or not a date. */
export function fromLocalInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  const date = new Date(year ?? 0, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The fields that differ from what the file had — only these are written back. */
export function changedFields(original: PdfMetadataFields, current: PdfMetadataFields): Partial<PdfMetadataFields> {
  const changes: Partial<PdfMetadataFields> = {};
  for (const { key } of METADATA_FIELDS) {
    if (original[key] !== current[key]) changes[key] = current[key];
  }
  return changes;
}

export function metadataFileName(sourceName: string, mode: 'edited' | 'clean'): string {
  const stem = sourceName.replace(/\.pdf$/i, '').trim() || 'document';
  return `${stem}-${mode === 'clean' ? 'clean' : 'edited'}.pdf`;
}

export function countFilled(fields: PdfMetadataFields): number {
  return METADATA_FIELDS.filter(({ key }) => fields[key] !== '').length;
}
