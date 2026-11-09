import { strToU8, zipSync } from 'fflate';
import { documentStyle, layoutPage, type DocBlock, type LayoutItem, type PageContent, type PageImage, type Span } from './pdfTextExtract';

/**
 * A small hand-written OOXML writer. No `docx` library — a Word file is a ZIP of a few XML
 * parts, and `fflate` is already a dependency. Two outputs:
 *
 * - `blocksToDocx`: an editable, reflowing document (headings, paragraphs with bold/italic,
 *   bulleted and numbered lists, tables, code and inline pictures).
 * - `pagesToFixedDocx`: one Word page per PDF page with every line of text placed at its exact
 *   coordinates in a text frame and pictures anchored to the page — it looks like the PDF, but
 *   editing it is fiddly, because nothing reflows.
 *
 * Imported through a dynamic `import()` by the PDF to Word island, so fflate is not part of the
 * page load.
 */

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

/** Escapes text for XML and drops characters XML 1.0 cannot represent at all. */
export function xmlText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface DocxOptions {
  /** Body text size in points — the document default. */
  bodyPt?: number;
  /** Use a serif face (Times New Roman) as the document default instead of Calibri. */
  serif?: boolean;
  now?: Date;
}

export interface MediaPart {
  /** Path inside the package, e.g. `word/media/image1.png`. */
  path: string;
  rId: string;
  bytes: Uint8Array;
}

const twips = (points: number): number => Math.round(points * 20);
const emu = (points: number): number => Math.round(points * 12700);

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** Half-points. */
  sizeHalf?: number;
  font?: string;
}

function run(text: string, style: RunStyle = {}): string {
  const props =
    (style.font ? `<w:rFonts w:ascii="${style.font}" w:hAnsi="${style.font}" w:cs="${style.font}"/>` : '') +
    (style.bold ? '<w:b/>' : '') +
    (style.italic ? '<w:i/>' : '') +
    (style.underline ? '<w:u w:val="single"/>' : '') +
    (style.sizeHalf ? `<w:sz w:val="${style.sizeHalf}"/><w:szCs w:val="${style.sizeHalf}"/>` : '');
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
}

function runsOf(text: string, spans?: readonly Span[]): string {
  if (!spans || spans.length === 0) return run(text);
  return spans.map((span) => run(span.text, { bold: span.bold, italic: span.italic, underline: span.underline })).join('');
}

function paragraph(style: string | null, text: string, options: { numId?: number; level?: number; spans?: readonly Span[] } = {}): string {
  const props = (style ? `<w:pStyle w:val="${style}"/>` : '') + (options.numId ? `<w:numPr><w:ilvl w:val="${options.level ?? 0}"/><w:numId w:val="${options.numId}"/></w:numPr>` : '');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runsOf(text, options.spans)}</w:p>`;
}

function codeParagraphs(text: string): string {
  return text
    .split('\n')
    .map((line) => paragraph('Code', line))
    .join('');
}

// ----------------------------------------------------------------------------- pictures

interface Media {
  parts: MediaPart[];
  nextDrawing: number;
}

function addMedia(media: Media, image: PageImage): MediaPart {
  const index = media.parts.length + 1;
  const part: MediaPart = { path: `word/media/image${index}.png`, rId: `rId${index + 2}`, bytes: image.bytes };
  media.parts.push(part);
  return part;
}

function graphic(part: MediaPart, cx: number, cy: number, id: number): string {
  return (
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${part.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>`
  );
}

/** The widest a picture may be inline: A4 text width between 1-inch margins. */
const MAX_INLINE_WIDTH_PT = 451;

function inlineImage(media: Media, image: PageImage): string {
  const part = addMedia(media, image);
  const widthPt = Math.min(image.width, MAX_INLINE_WIDTH_PT);
  const heightPt = (image.height * widthPt) / Math.max(image.width, 1);
  const id = (media.nextDrawing += 1);
  const [cx, cy] = [emu(widthPt), emu(heightPt)];
  return (
    `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${graphic(part, cx, cy, id)}</wp:inline></w:drawing></w:r></w:p>`
  );
}

function anchoredImage(media: Media, image: PageImage, pageHeightPt: number): string {
  const part = addMedia(media, image);
  const id = (media.nextDrawing += 1);
  const [cx, cy] = [emu(image.width), emu(image.height)];
  return (
    `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${id}" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(image.x)}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="page"><wp:posOffset>${emu(pageHeightPt - image.y - image.height)}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
    `<wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${graphic(part, cx, cy, id)}</wp:anchor></w:drawing></w:r>`
  );
}

// ----------------------------------------------------------------------------- editable document

function tableXml(rows: readonly (readonly string[])[]): string {
  const width = Math.max(...rows.map((row) => row.length));
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
  const body = rows
    .map((row) => `<w:tr>${Array.from({ length: width }, (_, i) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${paragraph('TableText', row[i] ?? '')}</w:tc>`).join('')}</w:tr>`)
    .join('');
  const grid = Array.from({ length: width }, () => '<w:gridCol/>').join('');
  // A table must be followed by a paragraph before the section properties.
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl><w:p/>`;
}

export function documentXml(blocks: readonly DocBlock[]): { xml: string; orderedLists: number; starts: number[]; media: MediaPart[] } {
  const starts: number[] = [];
  const media: Media = { parts: [], nextDrawing: 0 };
  const body = blocks
    .map((block) => {
      switch (block.type) {
        case 'heading':
          return paragraph(`Heading${block.level}`, block.text);
        case 'paragraph':
          return paragraph(null, block.text, { spans: block.spans });
        case 'code':
          return codeParagraphs(block.text);
        case 'table':
          return tableXml(block.rows);
        case 'image':
          return inlineImage(media, block.image);
        case 'list': {
          // Each numbered list is its own `w:num`, so it can start at its own number (a list the PDF began at 4 stays at 4).
          if (block.ordered) starts.push(block.start ?? 1);
          const numId = block.ordered ? 1 + starts.length : 1;
          return block.items.map((item, i) => paragraph('ListParagraph', item, { numId, level: block.levels?.[i] ?? 0, spans: block.itemSpans?.[i] })).join('');
        }
      }
    })
    .join('');
  // An empty body is still a valid document, but Word is happier with one paragraph.
  const content = body === '' ? '<w:p/>' : body;
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document ${NS}><w:body>${content}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return { xml, orderedLists: starts.length, starts, media: media.parts };
}

function headingStyle(level: number, size: number): string {
  return (
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="${level === 1 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`
  );
}

function stylesXml(options: DocxOptions): string {
  const bodyHalf = Math.min(28, Math.max(16, Math.round((options.bodyPt ?? 11) * 2)));
  const font = options.serif ? 'Times New Roman' : 'Calibri';
  // Headings keep their proportions to the body size.
  const sizes = [1.8, 1.5, 1.35, 1.2, 1.1, 1.05].map((factor) => Math.round(bodyHalf * factor));
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/><w:sz w:val="${bodyHalf}"/><w:szCs w:val="${bodyHalf}"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    sizes.map((size, i) => headingStyle(i + 1, size)).join('') +
    `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style></w:styles>`
  );
}

/** Four levels, like a legal outline: 1. / a. / i. / (1) for numbers, and three bullet styles. */
const NUMBER_LEVELS: ReadonlyArray<readonly [string, string]> = [
  ['decimal', '%1.'],
  ['lowerLetter', '%2.'],
  ['lowerRoman', '%3.'],
  ['decimal', '(%4)'],
];
const BULLET_LEVELS: ReadonlyArray<readonly [string, string]> = [
  ['bullet', '•'],
  ['bullet', '–'],
  ['bullet', '▪'],
  ['bullet', '•'],
];

function abstractNumbering(id: number, levels: ReadonlyArray<readonly [string, string]>): string {
  const body = levels
    .map(
      ([format, text], level) =>
        `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + level * 360}" w:hanging="360"/></w:pPr></w:lvl>`
    )
    .join('');
  return `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>${body}</w:abstractNum>`;
}

function numberingXml(starts: readonly number[]): string {
  const nums = starts
    .map((start, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`)
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${NS}>` +
    abstractNumbering(0, BULLET_LEVELS) +
    abstractNumbering(1, NUMBER_LEVELS) +
    `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${nums}</w:numbering>`
  );
}

function contentTypes(hasImages: boolean): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    (hasImages ? `<Default Extension="png" ContentType="image/png"/>` : '') +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`
  );
}

const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;

function documentRels(media: readonly MediaPart[]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
    media.map((part) => `<Relationship Id="${part.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${part.path.replace('word/', '')}"/>`).join('') +
    `</Relationships>`
  );
}

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function packageDocx(documentPart: string, starts: readonly number[], media: readonly MediaPart[], title: string, options: DocxOptions): Uint8Array {
  const now = options.now ?? new Date();
  const core =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${xmlText(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now.toISOString()}</dcterms:created></cp:coreProperties>`;
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypes(media.length > 0)),
    '_rels/.rels': strToU8(ROOT_RELS),
    'word/document.xml': strToU8(documentPart),
    'word/_rels/document.xml.rels': strToU8(documentRels(media)),
    'word/styles.xml': strToU8(stylesXml(options)),
    'word/numbering.xml': strToU8(numberingXml(starts)),
    'docProps/core.xml': strToU8(core),
  };
  for (const part of media) files[part.path] = part.bytes;
  return zipSync(files);
}

/** Builds the editable `.docx`. `title` goes into the document properties. */
export function blocksToDocx(blocks: readonly DocBlock[], title: string, options: DocxOptions = {}): Uint8Array {
  const { xml, starts, media } = documentXml(blocks);
  return packageDocx(xml, starts, media, title, options);
}

// ----------------------------------------------------------------------------- fixed layout

function fontFor(item: LayoutItem): string {
  if (item.mono) return 'Consolas';
  return item.serif ? 'Times New Roman' : 'Arial';
}

function frameParagraph(item: LayoutItem, pageHeightPt: number, underline: boolean): string {
  const widthPt = item.width * 1.15 + 6;
  const top = pageHeightPt - item.y - item.size * 0.92;
  const sizeHalf = Math.max(2, Math.round(item.size * 2));
  const runs = item.spans.map((span) => run(span.text, { bold: span.bold, italic: span.italic, underline: underline && span.underline, sizeHalf, font: fontFor(item) })).join('');
  return (
    `<w:p><w:pPr><w:framePr w:w="${twips(widthPt)}" w:hSpace="0" w:vSpace="0" w:wrap="around" w:vAnchor="page" w:hAnchor="page" w:x="${twips(item.x)}" w:y="${twips(Math.max(0, top))}"/>` +
    `<w:spacing w:before="0" w:after="0" w:line="${twips(item.size * 1.2)}" w:lineRule="exact"/></w:pPr>${runs}</w:p>`
  );
}

const pageSize = (width: number, height: number) => `<w:pgSz w:w="${twips(width)}" w:h="${twips(height)}"/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/>`;

/** One Word page per PDF page, text in frames at exact positions and pictures anchored to the page. */
export function pagesToFixedDocx(pages: readonly PageContent[], title: string, options: DocxOptions = {}): Uint8Array {
  const media: Media = { parts: [], nextDrawing: 0 };
  const bodyPt = documentStyle(pages).bodyPt;
  const sections = pages.map((page, index) => {
    const width = page.width ?? 595;
    const height = page.height ?? 842;
    const frames = layoutPage(page, bodyPt)
      // When the page's drawings are placed behind the text they already contain the underline rules.
      .map((item) => frameParagraph(item, height, !page.background))
      .join('');
    // A page's drawings come as one picture behind the text; without it, fall back to the separate pictures.
    const pictures = page.background ? [page.background] : (page.images ?? []);
    const anchors = pictures.map((image) => anchoredImage(media, image, height)).join('');
    const last = index === pages.length - 1;
    // Every page but the last ends with a paragraph that carries its own section (page size) properties.
    const closing = last ? `<w:p>${anchors}</w:p>` : `<w:p><w:pPr><w:sectPr>${pageSize(width, height)}</w:sectPr></w:pPr>${anchors}</w:p>`;
    return frames + closing;
  });
  const lastPage = pages[pages.length - 1];
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${sections.join('') || '<w:p/>'}` +
    `<w:sectPr>${pageSize(lastPage?.width ?? 595, lastPage?.height ?? 842)}</w:sectPr></w:body></w:document>`;
  return packageDocx(xml, [], media.parts, title, { ...options, ...documentStyle(pages) });
}
