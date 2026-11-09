import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { rasterizeSvgToPng, supportsImageClipboard } from './rasterizeSvg';

/** jsdom cannot decode an SVG into an <img> or draw on a canvas, so both are replaced with controllable fakes. */
let imageOutcome: 'load' | 'error';
let canvasSize: { width: number; height: number } | null;
let drawn: unknown[][];
let toBlobResult: Blob | null;

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => (imageOutcome === 'load' ? this.onload?.() : this.onerror?.()));
  }
}

beforeEach(() => {
  imageOutcome = 'load';
  canvasSize = null;
  drawn = [];
  toBlobResult = new Blob(['png'], { type: 'image/png' });
  vi.stubGlobal('Image', FakeImage);
  URL.createObjectURL = vi.fn(() => 'blob:svg');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage: (...args: unknown[]) => drawn.push(args),
  })) as unknown as HTMLCanvasElement['getContext']);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
    canvasSize = { width: this.width, height: this.height };
    callback(toBlobResult);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('rasterizeSvgToPng', () => {
  it('draws the SVG onto a canvas of the requested size and returns the PNG blob', async () => {
    const blob = await rasterizeSvgToPng('<svg/>', 120, 80);

    expect(blob.type).toBe('image/png');
    expect(canvasSize).toEqual({ width: 120, height: 80 });
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.slice(1)).toEqual([0, 0, 120, 80]);
  });

  it('multiplies the size by the scale, rounding to whole pixels', async () => {
    await rasterizeSvgToPng('<svg/>', 101, 33, { scale: 2.5 });

    expect(canvasSize).toEqual({ width: 253, height: 83 });
    expect(drawn[0]!.slice(1)).toEqual([0, 0, 253, 83]);
  });

  it('frees the temporary SVG URL, on success and on failure', async () => {
    await rasterizeSvgToPng('<svg/>', 10, 10);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:svg');

    imageOutcome = 'error';
    await expect(rasterizeSvgToPng('<svg/>', 10, 10)).rejects.toThrow();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('names what was being exported in its error messages, so each tool keeps its own wording', async () => {
    imageOutcome = 'error';
    await expect(rasterizeSvgToPng('<svg/>', 10, 10, { subject: 'QR code' })).rejects.toThrow('Could not render the QR code as an image.');
    await expect(rasterizeSvgToPng('<svg/>', 10, 10)).rejects.toThrow('Could not render the image as an image.');

    imageOutcome = 'load';
    toBlobResult = null;
    await expect(rasterizeSvgToPng('<svg/>', 10, 10, { subject: 'barcode' })).rejects.toThrow('Could not export a PNG from this barcode.');
    await expect(rasterizeSvgToPng('<svg/>', 10, 10, { subject: 'diagram' })).rejects.toThrow('Could not export a PNG from this diagram.');
  });

  it('explains when the browser cannot draw on a canvas', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => null) as unknown as HTMLCanvasElement['getContext']);

    await expect(rasterizeSvgToPng('<svg/>', 10, 10)).rejects.toThrow(/does not support canvas image export/);
  });
});

describe('supportsImageClipboard', () => {
  it('is true only when ClipboardItem and clipboard.write both exist', () => {
    vi.stubGlobal('ClipboardItem', class {});
    vi.stubGlobal('navigator', { clipboard: { write: () => Promise.resolve() } });
    expect(supportsImageClipboard()).toBe(true);

    vi.stubGlobal('navigator', { clipboard: {} });
    expect(supportsImageClipboard()).toBe(false);

    vi.stubGlobal('navigator', {});
    expect(supportsImageClipboard()).toBe(false);
  });

  it('is false without ClipboardItem', () => {
    vi.stubGlobal('ClipboardItem', undefined);
    vi.stubGlobal('navigator', { clipboard: { write: () => Promise.resolve() } });
    expect(supportsImageClipboard()).toBe(false);
  });
});
