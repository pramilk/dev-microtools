export interface RasterizeOptions {
  /** Multiplies width and height, so a PNG stays crisp on high-DPI screens. Default 1. */
  scale?: number;
  /** What is being exported, used in error messages ("QR code", "barcode", "diagram"). Default "image". */
  subject?: string;
}

/**
 * Rasterises SVG markup to a PNG blob through an off-screen canvas. The one implementation
 * shared by every tool that exports an SVG it generated as a PNG (QR Code Generator, Barcode
 * Generator, Mermaid Diagram Generator, Code to Image Generator).
 *
 * `width` and `height` are the PNG's size before `scale` is applied.
 */
export async function rasterizeSvgToPng(svgMarkup: string, width: number, height: number, options: RasterizeOptions = {}): Promise<Blob> {
  const { scale = 1, subject = 'image' } = options;
  const svgUrl = URL.createObjectURL(new Blob([svgMarkup], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(`Could not render the ${subject} as an image.`));
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser does not support canvas image export.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(`Could not export a PNG from this ${subject}.`);
    return blob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

/** True when the browser can put an image on the clipboard (the async Clipboard API with ClipboardItem). */
export const supportsImageClipboard = (): boolean =>
  typeof ClipboardItem !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.clipboard?.write;
