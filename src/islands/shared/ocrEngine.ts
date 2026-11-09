/**
 * Browser adapter for OCR: Tesseract.js (the Tesseract engine compiled to WebAssembly, run in a
 * Web Worker), loaded on first use.
 *
 * Every one of the library's defaults points at a public CDN, which would send a request to a
 * third party on every use. The worker script, the OCR core and the language data are instead
 * served from this site under `__TESSERACT_ASSET_BASE__` (see `tesseractAssets` in
 * astro.config.mjs), and are passed to the library explicitly below, so nothing leaves the site.
 *
 * Only English is shipped. The engine runs in LSTM-only mode, which is also what the language
 * data and the three core variants that are deployed were chosen for.
 */

declare const __TESSERACT_ASSET_BASE__: string;

export interface OcrProgress {
  status: string;
  /** 0–1 within the current stage. */
  progress: number;
}

export interface OcrOutcome {
  text: string;
  /** Mean confidence, 0–100. */
  confidence: number;
}

type OcrWorker = Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>;

let workerPromise: Promise<OcrWorker> | null = null;
let reportProgress: ((progress: OcrProgress) => void) | null = null;

async function getWorker(): Promise<OcrWorker> {
  if (workerPromise === null) {
    const { createWorker, OEM } = await import('tesseract.js');
    const base = __TESSERACT_ASSET_BASE__;
    const pending = createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}core`,
      langPath: `${base}lang`,
      // Load the worker straight from its same-origin URL rather than through a blob: wrapper.
      workerBlobURL: false,
      logger: (message) => reportProgress?.({ status: message.status, progress: message.progress }),
    });
    // If startup fails (offline, blocked), forget it so the next attempt can try again.
    workerPromise = pending.catch((error: unknown) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

/** Reads the text in an image. `onProgress` is called as the engine loads and then recognises. */
export async function recognizeText(image: Blob, onProgress: (progress: OcrProgress) => void): Promise<OcrOutcome> {
  reportProgress = onProgress;
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(image);
    return { text: data.text, confidence: data.confidence };
  } finally {
    reportProgress = null;
  }
}

/** Stops the worker and frees its memory. Safe to call when none is running. */
export async function stopOcr(): Promise<void> {
  const pending = workerPromise;
  workerPromise = null;
  reportProgress = null;
  if (pending === null) return;
  // If startup itself failed there is no worker to stop; that failure was already reported to
  // the visitor when they tried to read an image, so the rejection handler is deliberately a no-op.
  await pending.then(
    (worker) => worker.terminate(),
    () => undefined
  );
}
