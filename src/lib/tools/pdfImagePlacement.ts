/**
 * Pure geometry and pixel helpers for finding pictures on a PDF page. pdf.js gives the page's
 * drawing operations; the image adapter walks them while tracking the current transformation
 * matrix (CTM), and uses these helpers for the maths. No DOM or pdf.js imports here.
 */

/** A PDF matrix `[a, b, c, d, e, f]`. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Canvas-style composition: the result applies `inner` first, then `outer`. */
export function multiply(outer: Matrix, inner: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = outer;
  const [a2, b2, c2, d2, e2, f2] = inner;
  return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1];
}

export function asMatrix(value: unknown): Matrix | null {
  if (!Array.isArray(value) || value.length < 6) return null;
  const numbers = value.slice(0, 6).map(Number);
  return numbers.every(Number.isFinite) ? (numbers as unknown as Matrix) : null;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The box a picture covers once drawn: PDF draws images into the unit square, so its four
 * corners go through the CTM and then `toPage` (user space -> displayed page, origin bottom-left).
 */
export function imageBounds(ctm: Matrix, toPage: (x: number, y: number) => readonly [number, number]): Bounds {
  const corners = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ].map(([u = 0, v = 0]) => toPage(ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Pictures that are not worth carrying: specks (rules, bullets) and full-page backgrounds (scans under a text layer). */
export const MIN_IMAGE_POINTS = 20;
export const MAX_PAGE_COVERAGE = 0.85;

export function isWorthKeeping(bounds: Bounds, pageWidth: number, pageHeight: number): boolean {
  if (bounds.width < MIN_IMAGE_POINTS || bounds.height < MIN_IMAGE_POINTS) return false;
  if (!(pageWidth > 0) || !(pageHeight > 0)) return true;
  return (bounds.width * bounds.height) / (pageWidth * pageHeight) < MAX_PAGE_COVERAGE;
}

/** pdf.js's `ImageKind`: 1 = 1-bit grey, 2 = RGB, 3 = RGBA. */
export const KIND_GRAY_1BPP = 1;
export const KIND_RGB_24BPP = 2;
export const KIND_RGBA_32BPP = 3;

/** Expands pdf.js image data to RGBA, or null for a layout this does not understand. */
export function toRgba(kind: number, data: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8ClampedArray | null {
  if (!(width > 0) || !(height > 0) || !Number.isInteger(width) || !Number.isInteger(height)) return null;
  const out = new Uint8ClampedArray(width * height * 4);
  if (kind === KIND_RGBA_32BPP) {
    if (data.length < out.length) return null;
    out.set(data.subarray(0, out.length));
    return out;
  }
  if (kind === KIND_RGB_24BPP) {
    if (data.length < width * height * 3) return null;
    for (let i = 0, j = 0; i < width * height; i += 1, j += 3) {
      out[i * 4] = data[j] ?? 0;
      out[i * 4 + 1] = data[j + 1] ?? 0;
      out[i * 4 + 2] = data[j + 2] ?? 0;
      out[i * 4 + 3] = 255;
    }
    return out;
  }
  if (kind === KIND_GRAY_1BPP) {
    const rowBytes = Math.ceil(width / 8);
    if (data.length < rowBytes * height) return null;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const bit = ((data[y * rowBytes + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
        const at = (y * width + x) * 4;
        out[at] = out[at + 1] = out[at + 2] = bit ? 255 : 0;
        out[at + 3] = 255;
      }
    }
    return out;
  }
  return null;
}

/** The size to draw at so the longer side is at most `limit`, keeping the aspect ratio. */
export function fitWithin(width: number, height: number, limit: number): { width: number; height: number } {
  const scale = Math.min(1, limit / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A thin horizontal line or bar drawn on the page - an underline, a rule or a table border. */
export interface HorizontalRule {
  x: number;
  /** Vertical position, origin bottom-left. */
  y: number;
  width: number;
}

export const MAX_RULE_THICKNESS = 2.5;
export const MIN_RULE_LENGTH = 3;

/**
 * Turns a drawn path's bounding box (`[minX, minY, maxX, maxY]` in the path's own space) into a
 * rule when, once placed on the page, it is a thin horizontal bar.
 */
export function ruleFromPath(minMax: ArrayLike<number> | null | undefined, ctm: Matrix, toPage: (x: number, y: number) => readonly [number, number]): HorizontalRule | null {
  if (!minMax || minMax.length < 4) return null;
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = Array.from(minMax);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  const corners = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ].map(([u = 0, v = 0]) => toPage(ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  if (width < MIN_RULE_LENGTH || height > MAX_RULE_THICKNESS) return null;
  return { x: Math.min(...xs), y: (Math.max(...ys) + Math.min(...ys)) / 2, width };
}

export interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Finds separate drawings in a picture of a page: groups of marked pixels that lie within `gap`
 * cells of each other become one box. `rgba` is the picture's pixel data; a pixel counts as marked
 * when its alpha is above `threshold`. Used on the page rendered without its text, so each box is
 * a logo, diagram or ornament.
 */
export function findDrawingRegions(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, cell = 8, gap = 2, threshold = 8): PixelBox[] {
  if (!(width > 0) || !(height > 0) || rgba.length < width * height * 4) return [];
  const gw = Math.ceil(width / cell);
  const gh = Math.ceil(height / cell);
  const marked = new Uint8Array(gw * gh);
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    const gridRow = Math.floor(y / cell) * gw;
    for (let x = 0; x < width; x += 1) {
      if ((rgba[row + x * 4 + 3] ?? 0) > threshold) marked[gridRow + Math.floor(x / cell)] = 1;
    }
  }
  const seen = new Uint8Array(gw * gh);
  const boxes: PixelBox[] = [];
  for (let start = 0; start < marked.length; start += 1) {
    if (!marked[start] || seen[start]) continue;
    let minX = gw;
    let minY = gh;
    let maxX = 0;
    let maxY = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const at = stack.pop() ?? 0;
      const cx = at % gw;
      const cy = Math.floor(at / gw);
      minX = Math.min(minX, cx);
      maxX = Math.max(maxX, cx);
      minY = Math.min(minY, cy);
      maxY = Math.max(maxY, cy);
      for (let dy = -gap; dy <= gap; dy += 1) {
        for (let dx = -gap; dx <= gap; dx += 1) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const next = ny * gw + nx;
          if (marked[next] && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    boxes.push({ x: minX * cell, y: minY * cell, width: Math.min(width, (maxX + 1) * cell) - minX * cell, height: Math.min(height, (maxY + 1) * cell) - minY * cell });
  }
  return boxes;
}

/** How much of `inner` lies inside `outer`, 0–1 (by area). */
export function coverage(inner: Bounds, outer: Bounds): number {
  const w = Math.min(inner.x + inner.width, outer.x + outer.width) - Math.max(inner.x, outer.x);
  const h = Math.min(inner.y + inner.height, outer.y + outer.height) - Math.max(inner.y, outer.y);
  const area = inner.width * inner.height;
  return w > 0 && h > 0 && area > 0 ? (w * h) / area : 0;
}
