import { AnnotationMode, GlobalWorkerOptions, OPS, getDocument, version } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  markUnderlines,
  runsFromPdfJsItems,
  traitsFromFontName,
  type FontTraits,
  type PageContent,
  type PageImage,
  type PdfJsTextItem,
  type PdfJsTextStyle,
  type TextRun,
} from '../../lib/tools/pdfTextExtract';
import { IDENTITY, asMatrix, coverage, findDrawingRegions, fitWithin, imageBounds, isWorthKeeping, multiply, ruleFromPath, toRgba, type Bounds, type HorizontalRule, type Matrix } from '../../lib/tools/pdfImagePlacement';

/**
 * Reads the text layer of a PDF with pdf.js — and, when asked, its fonts' bold/italic and the
 * pictures on each page. Only ever reached through a dynamic `import()` (see
 * `usePdfTextExtraction`) once a file has been chosen. Like `pdfThumbnails.ts`, pdf.js is
 * handed the bytes directly and only ever requests its own same-origin data files under
 * `/vendor/pdfjs-<version>/`, so nothing leaves the device.
 */

GlobalWorkerOptions.workerSrc = workerUrl;

const ASSETS = `/vendor/pdfjs-${version}/`;

export interface ReadProgress {
  done: number;
  total: number;
}

export interface ReadOptions {
  /**
   * Report run positions in the page as displayed (rotation and crop box applied, origin
   * bottom-left in points) and fill in each page's width and height — what Redact PDF needs to
   * line text matches up with the page image. Off by default: the text tools only need order.
   */
  displayedSpace?: boolean;
  /** Also read fonts' bold/italic and extract pictures (implies `displayedSpace`). Slower: it runs the page's drawing operations. */
  rich?: boolean;
}

/** Keeps a document with thousands of pictures from exhausting the tab. */
const MAX_IMAGES = 150;
const MAX_IMAGE_BYTES = 60 * 1024 * 1024;
const MAX_IMAGE_SIDE = 1600;

type Viewport = ReturnType<Awaited<ReturnType<Awaited<ReturnType<typeof getDocument>['promise']>['getPage']>>['getViewport']>;
type PdfPage = Awaited<ReturnType<Awaited<ReturnType<typeof getDocument>['promise']>['getPage']>>;

/** Maps a run from PDF user space into the displayed page (origin bottom-left, y up, in points). */
function toDisplayedSpace(run: TextRun, viewport: Viewport): TextRun {
  const [x1 = 0, y1 = 0] = viewport.convertToViewportPoint(run.x, run.y) as number[];
  const [x2 = 0, y2 = 0] = viewport.convertToViewportPoint(run.x + run.width, run.y + run.size) as number[];
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  return { ...run, x: left, y: viewport.height - bottom, width: right - left, size: bottom - top };
}

/** Yields to the event loop so a long document doesn't freeze the page between pages. */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface PdfObjects {
  has(id: string): boolean;
  get(id: string, callback?: (value: unknown) => void): unknown;
}

/** An object pdf.js has decoded (a font, an image), waiting briefly if it is still being decoded. */
function resolved(objects: PdfObjects, id: string): Promise<unknown> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 4000);
    try {
      objects.get(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

async function fontTraits(page: PdfPage, fontNames: ReadonlySet<string>): Promise<{ traits: Record<string, FontTraits>; names: string[] }> {
  const out: Record<string, FontTraits> = {};
  const names: string[] = [];
  for (const name of fontNames) {
    if (!page.commonObjs.has(name)) continue;
    const font = (await resolved(page.commonObjs as unknown as PdfObjects, name)) as { name?: string; bold?: boolean; italic?: boolean } | null;
    if (!font) continue;
    const fromName = traitsFromFontName(typeof font.name === 'string' ? font.name : '');
    out[name] = { bold: fromName.bold || font.bold === true, italic: fromName.italic || font.italic === true };
    if (typeof font.name === 'string' && font.name !== '') names.push(font.name);
  }
  return { traits: out, names };
}

const TEXT_OPERATIONS: ReadonlySet<number> = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
/** The drawings picture is made at up to twice the page's point size, but never wider than this. */
const MAX_BACKGROUND_SIDE = 2200;

/**
 * Draws the page with every text operation skipped, leaving its logos, diagrams, borders and
 * shapes — and any watermark made of text — as one transparent picture. Null if nothing was drawn.
 */
async function drawingsPicture(
  page: PdfPage,
  viewport: Viewport,
  fnArray: readonly number[],
  budget: { bytes: number },
  existing: readonly Bounds[]
): Promise<{ background: PageImage | null; pieces: PageImage[] }> {
  const none = { background: null, pieces: [] };
  if (budget.bytes >= MAX_IMAGE_BYTES) return none;
  const scale = Math.min(2, MAX_BACKGROUND_SIDE / Math.max(viewport.width, viewport.height));
  const view = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(view.width));
  canvas.height = Math.max(1, Math.ceil(view.height));
  // The first getContext call fixes a canvas's attributes. Asking for one with an alpha channel (and
  // pixel read-back) before pdf.js does stops it creating an opaque one, whose empty areas come out black.
  const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!context) return none;
  try {
    await page.render({
      canvas,
      viewport: view,
      annotationMode: AnnotationMode.DISABLE,
      background: 'rgba(0, 0, 0, 0)',
      // The list this callback receives is the one actually being drawn, so its indexes are the right ones.
      operationsFilter: (index: number, operatorList: { fnArray: ArrayLike<number> }) => !TEXT_OPERATIONS.has(operatorList.fnArray[index] ?? -1),
    }).promise;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const regions = findDrawingRegions(data, canvas.width, canvas.height);
    if (regions.length === 0) return none;
    // The picture behind the text is flattened onto white: some Word-compatible programs show the
    // transparent parts of a page-sized picture as black, which would hide all the text.
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const flatContext = flat.getContext('2d');
    if (!flatContext) return none;
    flatContext.fillStyle = '#ffffff';
    flatContext.fillRect(0, 0, flat.width, flat.height);
    flatContext.drawImage(canvas, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => flat.toBlob(resolve, 'image/png'));
    flat.width = 0;
    flat.height = 0;
    if (!blob) return none;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    budget.bytes += bytes.length;
    const background: PageImage = { x: 0, y: 0, width: viewport.width, height: viewport.height, bytes };

    // Each separate drawing, cut out on its own, for the layouts that flow (Editable Word, Markdown).
    const pieces: PageImage[] = [];
    for (const region of regions.slice(0, 40)) {
      if (pieces.length >= 12 || budget.bytes >= MAX_IMAGE_BYTES) break;
      const bounds: Bounds = { x: region.x / scale, y: viewport.height - (region.y + region.height) / scale, width: region.width / scale, height: region.height / scale };
      if (!isWorthKeeping(bounds, viewport.width, viewport.height)) continue;
      // A picture the page already carries is not a drawing to cut out again.
      if (existing.some((other) => coverage(bounds, other) > 0.5)) continue;
      const crop = document.createElement('canvas');
      crop.width = region.width;
      crop.height = region.height;
      crop.getContext('2d')?.drawImage(canvas, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
      const cropped = await new Promise<Blob | null>((resolve) => crop.toBlob(resolve, 'image/png'));
      crop.width = 0;
      crop.height = 0;
      if (!cropped) continue;
      const pieceBytes = new Uint8Array(await cropped.arrayBuffer());
      budget.bytes += pieceBytes.length;
      pieces.push({ ...bounds, bytes: pieceBytes });
    }
    return { background, pieces };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

interface PathDraw {
  minMax: unknown;
  ctm: Matrix;
}

interface ImageDraw {
  id: string | null;
  inline: unknown;
  ctm: Matrix;
}

/** Walks the page's drawing operations, tracking the CTM, and lists every picture drawn. */
function imageDraws(fnArray: readonly number[], argsArray: readonly unknown[]): { images: ImageDraw[]; paths: PathDraw[] } {
  const draws: ImageDraw[] = [];
  const paths: PathDraw[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = IDENTITY;
  fnArray.forEach((fn, index) => {
    const args = argsArray[index];
    const list = Array.isArray(args) ? (args as unknown[]) : [];
    switch (fn) {
      case OPS.save:
        stack.push(ctm);
        break;
      case OPS.restore:
        ctm = stack.pop() ?? IDENTITY;
        break;
      case OPS.transform: {
        const matrix = asMatrix(list);
        if (matrix) ctm = multiply(ctm, matrix);
        break;
      }
      case OPS.paintFormXObjectBegin: {
        stack.push(ctm);
        const matrix = asMatrix(list[0]);
        if (matrix) ctm = multiply(ctm, matrix);
        break;
      }
      case OPS.paintFormXObjectEnd:
        ctm = stack.pop() ?? ctm;
        break;
      case OPS.constructPath:
        // Filled or stroked paths only: a clip draws nothing. The path's bounding box is argument 3.
        if (list[0] === OPS.fill || list[0] === OPS.stroke || list[0] === OPS.eoFill || list[0] === OPS.fillStroke || list[0] === OPS.closeStroke || list[0] === OPS.closeFillStroke) paths.push({ minMax: list[2], ctm });
        break;
      case OPS.paintImageXObject:
        if (typeof list[0] === 'string') draws.push({ id: list[0], inline: null, ctm });
        break;
      case OPS.paintInlineImageXObject:
        draws.push({ id: null, inline: list[0], ctm });
        break;
    }
  });
  return { images: draws, paths };
}

interface DecodedImage {
  width: number;
  height: number;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray;
  bitmap?: ImageBitmap;
}

async function toPng(image: DecodedImage): Promise<Uint8Array | null> {
  if (!(image.width > 0) || !(image.height > 0)) return null;
  const size = fitWithin(image.width, image.height, MAX_IMAGE_SIDE);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  if (image.bitmap) {
    context.drawImage(image.bitmap, 0, 0, size.width, size.height);
  } else if (image.data && image.kind !== undefined) {
    const rgba = toRgba(image.kind, image.data, image.width, image.height);
    if (!rgba) return null;
    if (size.width === image.width && size.height === image.height) {
      context.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
    } else {
      const source = document.createElement('canvas');
      source.width = image.width;
      source.height = image.height;
      source.getContext('2d')?.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
      context.drawImage(source, 0, 0, size.width, size.height);
    }
  } else {
    return null;
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  canvas.width = 0;
  canvas.height = 0;
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

async function pageImages(page: PdfPage, viewport: Viewport, draws: readonly ImageDraw[], budget: { images: number; bytes: number }): Promise<PageImage[]> {
  const found: PageImage[] = [];
  const seen = new Set<string>();
  for (const draw of draws) {
    if (budget.images >= MAX_IMAGES || budget.bytes >= MAX_IMAGE_BYTES) break;
    const bounds = imageBounds(draw.ctm, (x, y) => {
      const [vx = 0, vy = 0] = viewport.convertToViewportPoint(x, y) as number[];
      return [vx, viewport.height - vy] as const;
    });
    if (!isWorthKeeping(bounds, viewport.width, viewport.height)) continue;
    const key = `${draw.id ?? 'inline'}:${bounds.x.toFixed(1)}:${bounds.y.toFixed(1)}:${bounds.width.toFixed(1)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const decoded = (draw.id ? await resolved(page.objs as unknown as PdfObjects, draw.id) : draw.inline) as DecodedImage | null;
    if (!decoded) continue;
    const bytes = await toPng(decoded).catch(() => null);
    if (!bytes) continue;
    budget.images += 1;
    budget.bytes += bytes.length;
    found.push({ ...bounds, bytes });
  }
  return found;
}

/**
 * Returns each page's text as positioned runs. `isCancelled` is polled between pages so a
 * replaced or cleared file stops the work early. Throws pdf.js's own errors — callers map them
 * with `explainPdfJsError`.
 */
export async function readPdfText(
  bytes: Uint8Array,
  onProgress: (progress: ReadProgress) => void,
  isCancelled: () => boolean,
  options: ReadOptions = {}
): Promise<PageContent[]> {
  const displayed = options.displayedSpace === true || options.rich === true;
  const task = getDocument({
    data: bytes,
    enableXfa: false,
    // Without this pdf.js hides each font's real name, and bold and italic cannot be read from it.
    fontExtraProperties: options.rich === true,
    wasmUrl: `${ASSETS}wasm/`,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    cMapUrl: `${ASSETS}cmaps/`,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const pages: PageContent[] = [];
    const budget = { images: 0, bytes: 0 };
    for (let number = 1; number <= doc.numPages; number += 1) {
      if (isCancelled()) break;
      const page = await doc.getPage(number);
      try {
        const content = await page.getTextContent();
        const items = content.items.filter((item): item is typeof item & PdfJsTextItem => 'str' in item);
        let fonts: Record<string, FontTraits> = {};
        let fontNames: string[] = [];
        let images: PageImage[] = [];
        let background: PageImage | null = null;
        let rules: HorizontalRule[] = [];
        let richError: string | undefined;
        const viewport = page.getViewport({ scale: 1 });
        if (options.rich) {
          const toPage = (x: number, y: number) => {
            const [vx = 0, vy = 0] = viewport.convertToViewportPoint(x, y) as number[];
            return [vx, viewport.height - vy] as const;
          };
          const problems: string[] = [];
          let walked: ReturnType<typeof imageDraws> = { images: [], paths: [] };
          let operators: Awaited<ReturnType<PdfPage['getOperatorList']>> | null = null;
          try {
            // Running the drawing operations loads each font (for its real name) and lists the pictures.
            operators = await page.getOperatorList();
            walked = imageDraws(operators.fnArray, operators.argsArray);
            rules = walked.paths.flatMap((path) => {
              const rule = ruleFromPath(Array.isArray(path.minMax) || ArrayBuffer.isView(path.minMax) ? (path.minMax as ArrayLike<number>) : null, path.ctm, toPage);
              return rule ? [rule] : [];
            });
          } catch (thrown: unknown) {
            problems.push(`drawing operations: ${thrown instanceof Error ? thrown.message : String(thrown)}`);
          }
          try {
            const looked = await fontTraits(page, new Set(items.map((item) => item.fontName).filter((name): name is string => typeof name === 'string')));
            fonts = looked.traits;
            fontNames = looked.names;
          } catch (thrown: unknown) {
            problems.push(`fonts: ${thrown instanceof Error ? thrown.message : String(thrown)}`);
          }
          try {
            images = await pageImages(page, viewport, walked.images, budget);
          } catch (thrown: unknown) {
            problems.push(`pictures: ${thrown instanceof Error ? thrown.message : String(thrown)}`);
          }
          if (operators) {
            try {
              const drawn = await drawingsPicture(page, viewport, operators.fnArray, budget, images);
              background = drawn.background;
              images = [...images, ...drawn.pieces];
            } catch (thrown: unknown) {
              problems.push(`page drawings: ${thrown instanceof Error ? thrown.message : String(thrown)}`);
            }
          }
          // Styling and pictures are extras: the text is still returned, but the reason is kept so it can be shown.
          if (problems.length > 0) richError = problems.join('; ');
        }
        const parsed = runsFromPdfJsItems(items, content.styles as Record<string, PdfJsTextStyle>, fonts);
        pages.push(
          displayed
            ? {
                runs: markUnderlines(parsed.map((run) => toDisplayedSpace(run, viewport)), rules),
                width: viewport.width,
                height: viewport.height,
                ...(images.length > 0 ? { images } : {}),
                ...(background ? { background } : {}),
                ...(fontNames.length > 0 ? { fontNames } : {}),
                ...(richError ? { richError } : {}),
              }
            : { runs: parsed }
        );
      } finally {
        page.cleanup();
      }
      onProgress({ done: number, total: doc.numPages });
      if (number % 5 === 0) await yieldToBrowser();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
