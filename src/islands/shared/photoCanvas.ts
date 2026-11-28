import type { Frame } from '../../lib/tools/passportPhoto';
import type { BackgroundRemoveWorkerRequest, BackgroundRemoveWorkerResult } from '../../workers/backgroundRemove.worker';

/** Canvas work for the photo maker: loading, cropping, filling the background and encoding. */

/** Larger photos are scaled down to this: far more than any photo output needs. */
const MAX_SIDE = 2400;

function blank(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser does not support canvas image editing.');
  context.imageSmoothingQuality = 'high';
  return { canvas, context };
}

/** Parts of an image, as fractions of its size. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Decodes a picture, honouring its orientation, optionally keeping only a part of it. */
export async function loadPhoto(file: Blob, region: Region = { x: 0, y: 0, width: 1, height: 1 }): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This image could not be opened. Choose a JPEG, PNG or WebP photo.');
  }
  const sw = bitmap.width * region.width;
  const sh = bitmap.height * region.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const { canvas, context } = blank(sw * scale, sh * scale);
  context.drawImage(bitmap, bitmap.width * region.x, bitmap.height * region.y, sw, sh, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** The crop, turned and scaled to the output size. Anything outside the photo gets `fill`. */
export function renderPhoto(source: HTMLCanvasElement, frame: Frame, width: number, height: number, fill: string): HTMLCanvasElement {
  const { canvas, context } = blank(width, height);
  context.fillStyle = fill;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / frame.width, canvas.height / frame.height);
  context.translate(-frame.x, -frame.y);
  context.translate(frame.pivot.x, frame.pivot.y);
  context.rotate((frame.angle * Math.PI) / 180);
  context.translate(-frame.pivot.x, -frame.pivot.y);
  context.drawImage(source, 0, 0);
  return canvas;
}

export function readPixels(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser does not support canvas image editing.');
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

export type RunCutout = (request: BackgroundRemoveWorkerRequest, options: { transfer: Transferable[] }) => Promise<BackgroundRemoveWorkerResult>;

/** The person on a plain colour: the on-device model finds the outline. */
export async function replaceBackground(source: HTMLCanvasElement, colour: string, run: RunCutout): Promise<HTMLCanvasElement> {
  const data = new Uint8ClampedArray(readPixels(source));
  const cutout = await run({ image: { data, width: source.width, height: source.height } }, { transfer: [data.buffer] });
  const layer = blank(cutout.width, cutout.height);
  layer.context.putImageData(new ImageData(new Uint8ClampedArray(cutout.data), cutout.width, cutout.height), 0, 0);
  const { canvas, context } = blank(source.width, source.height);
  context.fillStyle = colour;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(layer.canvas, 0, 0);
  return canvas;
}

export function encodeJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The photo could not be saved as a JPEG.'))), 'image/jpeg', quality);
  });
}

/** Copies of the photo on a sheet of paper, each with a thin cutting line. Sizes in pixels. */
export function renderSheet(photo: HTMLCanvasElement, width: number, height: number, spots: readonly { x: number; y: number }[]): HTMLCanvasElement {
  const { canvas, context } = blank(width, height);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#9a9a9a';
  context.lineWidth = 1;
  for (const { x, y } of spots) {
    context.drawImage(photo, x, y);
    context.strokeRect(x - 0.5, y - 0.5, photo.width + 1, photo.height + 1);
  }
  return canvas;
}
