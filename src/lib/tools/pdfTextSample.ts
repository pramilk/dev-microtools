import { zlibSync } from 'fflate';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * The sample PDF behind "Load example" on PDF to Word, PDF to Markdown and PDF to Text: real,
 * selectable text with a title, two section headings, a bulleted list, a numbered list, a
 * paragraph that wraps across two lines and a short code block. Built with pdf-lib, so the
 * island imports this module dynamically and only when the button is pressed.
 */

export const SAMPLE_PDF_NAME = 'sample-report.pdf';

export const SAMPLE_PDF_TITLE = 'Quarterly Report';

export async function buildTextSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(SAMPLE_PDF_TITLE);
  doc.setAuthor('DevMicroTools sample generator');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const ink = rgb(0.1, 0.12, 0.15);

  const first = doc.addPage([595, 842]);
  const text = (page: typeof first, value: string, x: number, y: number, size: number, font = regular) =>
    page.drawText(value, { x, y, size, font, color: ink });

  text(first, SAMPLE_PDF_TITLE, 56, 770, 26, bold);
  text(first, 'This report summarises the work completed in the last quarter and', 56, 735, 11);
  text(first, 'what is planned next. All figures are illustrative.', 56, 720, 11);

  text(first, 'Highlights', 56, 680, 17, bold);
  text(first, '• Page load time fell by 38 percent', 72, 654, 11);
  text(first, '• Three new tools shipped', 72, 638, 11);
  text(first, '• No open critical bugs', 72, 622, 11);

  text(first, 'Next steps', 56, 582, 17, bold);
  text(first, '1. Review the roadmap with the team', 72, 556, 11);
  text(first, '2. Publish the changelog at https://example.com/changelog', 72, 540, 11);
  text(first, '3. Plan the next release', 72, 524, 11);

  text(first, 'Run the build with:', 56, 484, 11);
  text(first, 'npm run build', 72, 462, 10, mono);
  text(first, 'npm run test', 72, 448, 10, mono);

  const second = doc.addPage([595, 842]);
  text(second, 'Appendix', 56, 770, 17, bold);
  text(second, 'The appendix lists the data sources used for this report. Every number', 56, 740, 11);
  text(second, 'was taken from the public dashboard on the first day of the quarter.', 56, 725, 11);

  return await doc.save();
}

// ----------------------------------------------------------------------------- rich sample

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A small colour-gradient PNG, built in code so the sample needs no image file. */
export function gradientPng(width: number, height: number): Uint8Array {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x += 1) {
      raw[row + 1 + x * 3] = Math.round((x / width) * 200) + 30;
      raw[row + 2 + x * 3] = Math.round((y / height) * 160) + 60;
      raw[row + 3 + x * 3] = 170;
    }
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const body = new Uint8Array(4 + data.length);
    body.set([...type].map((ch) => ch.charCodeAt(0)));
    body.set(data, 4);
    const out = new Uint8Array(8 + data.length + 4);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', header), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export const RICH_SAMPLE_PDF_NAME = 'sample-layout.pdf';

/**
 * The PDF to Word and PDF to Markdown example: bold and italic words, a two-column page written
 * row by row (the awkward way), a picture between paragraphs, and a table.
 */
export async function buildRichSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Layout sample');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const ink = rgb(0.1, 0.12, 0.15);
  const put = (page: ReturnType<typeof doc.addPage>, value: string, x: number, y: number, size: number, font = regular) => page.drawText(value, { x, y, size, font, color: ink });

  const first = doc.addPage([595, 842]);
  put(first, 'Layout Sample', 56, 770, 26, bold);
  put(first, 'Important:', 56, 730, 11, bold);
  put(first, ' every figure in this report is illustrative.', 56 + bold.widthOfTextAtSize('Important:', 11), 730, 11);
  put(first, 'This sentence is set in italic type.', 56, 712, 11, italic);
  put(first, 'Highlights', 56, 672, 17, bold);
  put(first, '• Page load time fell by 38 percent', 72, 646, 11);
  put(first, '• Three new tools shipped', 72, 630, 11);

  const second = doc.addPage([595, 842]);
  put(second, 'Two Columns', 56, 770, 17, bold);
  const left = ['The left column holds the first half of the', 'story. It begins here and carries on for a few', 'lines so that the reading order matters when', 'the text is written one row at a time across', 'both columns by the program that made it.'];
  const right = ['The right column holds the second half. A', 'converter that reads strictly row by row would', 'weave these lines into the left column and', 'produce nonsense, so the columns have to be', 'put back in order before the words are used.'];
  left.forEach((line, i) => {
    put(second, line, 56, 730 - i * 15, 10);
    put(second, right[i] ?? '', 310, 730 - i * 15, 10);
  });
  const png = await doc.embedPng(gradientPng(160, 100));
  second.drawImage(png, { x: 56, y: 520, width: 160, height: 100 });
  put(second, 'Figure 1 shows the gradient used in this sample, and this caption runs across the whole width.', 56, 490, 10, italic);

  const third = doc.addPage([595, 842]);
  put(third, 'A Table', 56, 770, 17, bold);
  [
    ['Item', 'Qty', 'Price'],
    ['Widget', '4', '$9.00'],
    ['Gadget', '10', '$2.50'],
  ].forEach((row, r) => row.forEach((cell, c) => put(third, cell, 56 + c * 160, 730 - r * 18, 11, r === 0 ? bold : regular)));
  return await doc.save();
}
