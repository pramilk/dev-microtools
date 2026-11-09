import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { assemblePageTexts, outputFileName, pageToPlainText, pagesToOcr, plural } from '../lib/tools/pdfTextExtract';
import { cleanOcrText, describeConfidence, describeProgress } from '../lib/tools/ocrText';
import { DownloadButton } from './shared/DownloadButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { FileDropzone } from './shared/FileDropzone';
import { OutputPane } from './shared/OutputPane';
import { usePdfTextExtraction } from './shared/usePdfTextExtraction';
import { stopOcr } from './shared/ocrEngine';

// Deliberately no ShareLinkButton — the input is a binary PDF from the visitor's own disk,
// which can't (and shouldn't) travel in a URL. Same reasoning as the other PDF tools.

/** 200 DPI is the usual sweet spot for text recognition: sharper than 150, far lighter than 300. */
const OCR_DPI = 200;

interface OcrPage {
  text: string;
  confidence: number;
}

interface OcrProgress {
  page: number;
  of: number;
  stage: string;
  fraction: number;
}

export default function PdfToText() {
  const extraction = usePdfTextExtraction();
  const { file, status, pages, stats, progress } = extraction;
  const [ocrPages, setOcrPages] = useState<Record<number, OcrPage>>({});
  const [ocrAll, setOcrAll] = useState(false);
  const [separators, setSeparators] = useState(true);
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const ocrToken = useRef(0);

  // A new, cleared or replaced file invalidates any OCR in flight and every OCR result.
  useEffect(() => {
    ocrToken.current += 1;
    setOcrPages({});
    setOcrProgress(null);
    setOcrError(null);
    void stopOcr();
  }, [file]);
  useEffect(
    () => () => {
      ocrToken.current += 1;
      void stopOcr();
    },
    []
  );

  const layerTexts = useMemo(() => (pages ? pages.map((page) => pageToPlainText(page)) : []), [pages]);
  const finalTexts = layerTexts.map((layer, index) => ocrPages[index + 1]?.text ?? layer);
  const text = status === 'done' ? assemblePageTexts(finalTexts, separators) : '';
  const targets = stats ? pagesToOcr(stats, ocrAll) : [];
  const ocrRunning = ocrProgress !== null;
  const ocrDone = Object.keys(ocrPages).length;
  const confidence = ocrDone === 0 ? null : describeConfidence(Object.values(ocrPages).reduce((sum, p) => sum + p.confidence, 0) / ocrDone);

  const runOcr = async () => {
    if (!file || targets.length === 0) return;
    const mine = (ocrToken.current += 1);
    setOcrError(null);
    setOcrProgress({ page: 0, of: targets.length, stage: describeProgress('loading tesseract core'), fraction: 0 });
    try {
      const bytes = await extraction.readBytes();
      const [{ openThumbnailDocument }, { recognizeText }] = await Promise.all([import('./shared/pdfThumbnails'), import('./shared/ocrEngine')]);
      const doc = await openThumbnailDocument(bytes);
      try {
        for (const [position, pageNumber] of targets.entries()) {
          if (mine !== ocrToken.current) return;
          setOcrProgress({ page: position + 1, of: targets.length, stage: 'Drawing the page…', fraction: 0 });
          const image = await doc.renderImage(pageNumber - 1, { format: 'png', quality: 1, dpi: OCR_DPI, transparent: false });
          const result = await recognizeText(image.blob, (next) => {
            if (mine === ocrToken.current) setOcrProgress({ page: position + 1, of: targets.length, stage: describeProgress(next.status), fraction: next.progress });
          });
          if (mine !== ocrToken.current) return;
          setOcrPages((current) => ({ ...current, [pageNumber]: { text: cleanOcrText(result.text), confidence: result.confidence } }));
        }
      } finally {
        await doc.destroy();
      }
    } catch (thrown: unknown) {
      if (mine === ocrToken.current) {
        setOcrError(`Could not read the text on these pages: ${thrown instanceof Error && thrown.message ? thrown.message : 'the recognition engine failed to start'}. Check your connection to this site and try again.`);
      }
    } finally {
      if (mine === ocrToken.current) setOcrProgress(null);
    }
  };

  const cancelOcr = () => {
    ocrToken.current += 1;
    setOcrProgress(null);
    void stopOcr();
  };

  const clearAll = () => {
    extraction.clear();
    setOcrAll(false);
  };

  const needsOcr = stats !== null && stats.textlessPages.length > 0;

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="tool-bar__spacer" />
        <button type="button" class="btn" onClick={() => void extraction.loadExample()} disabled={extraction.loadingExample || status === 'reading' || ocrRunning} title="Generate a two-page sample PDF with selectable text to try the tool with">
          {extraction.loadingExample ? 'Generating…' : 'Load example'}
        </button>
        <button type="button" class="btn" onClick={clearAll} disabled={!file && !extraction.error} title="Remove the PDF and its text">
          Clear
        </button>
      </div>

      <FileDropzone file={file} onFileSelected={extraction.select} chooseLabel="Choose a PDF to extract text from" accept="application/pdf,.pdf" />

      <ErrorMessage message={extraction.error ?? ocrError} />

      {status === 'reading' && (
        <p class="field__hint" role="status">
          <span class="job__spinner" aria-hidden="true" /> Reading the text{progress ? ` — page ${progress.done} of ${progress.total}` : '…'}
        </p>
      )}

      {file && stats && status === 'done' && (
        <div class="p2t-result" data-testid="p2t-result">
          <div class="tool-bar">
            <label class="checkbox" title="Run text recognition on every page, even those that already have selectable text">
              <input type="checkbox" checked={ocrAll} disabled={ocrRunning} onChange={(event) => setOcrAll((event.target as HTMLInputElement).checked)} />
              <span>Read every page with OCR</span>
            </label>
            <label class="checkbox" title="Put a “--- Page N ---” line before each page's text">
              <input type="checkbox" checked={separators} onChange={(event) => setSeparators((event.target as HTMLInputElement).checked)} />
              <span>Page separators</span>
            </label>
          </div>

          {(needsOcr || ocrAll) && (
            <div class="tool-bar">
              <button type="button" class="btn btn--primary" onClick={() => void runOcr()} disabled={ocrRunning || targets.length === 0} title="Read the text on these pages with text recognition. The first time, this downloads the engine (about 7 MB).">
                {ocrRunning ? 'Reading…' : `Run OCR on ${plural(targets.length, 'page')}`}
              </button>
              {ocrRunning && (
                <button type="button" class="btn" onClick={cancelOcr}>
                  Cancel
                </button>
              )}
              <span class="field__hint">
                {needsOcr && !ocrAll ? `${plural(stats.textlessPages.length, 'page')} ha${stats.textlessPages.length === 1 ? 's' : 've'} no selectable text. ` : ''}English only. The first run downloads the engine (about 7 MB), then it is cached.
              </span>
            </div>
          )}

          {ocrProgress && (
            <div class="p2t-progress" role="status" aria-live="polite">
              <p class="field__hint">
                Page {ocrProgress.page} of {ocrProgress.of} — {ocrProgress.stage}
              </p>
              <progress max={1} value={ocrProgress.fraction} aria-label="Text recognition progress" />
            </div>
          )}

          {confidence && !ocrRunning && (
            <p class={`field__hint p2t-confidence p2t-confidence--${confidence.level}`} data-testid="p2t-confidence">
              OCR confidence {confidence.percent}%{confidence.advice ? ` — ${confidence.advice}` : '.'}
            </p>
          )}

          {text === '' && !needsOcr ? (
            <p class="msg msg--info">
              <span class="msg__icon" aria-hidden="true">
                i
              </span>
              <span>This PDF has no text on any page.</span>
            </p>
          ) : (
            <OutputPane
              label="Text"
              value={text}
              placeholder={needsOcr ? 'These pages have no selectable text yet — run OCR above to read them.' : 'The text appears here.'}
              tall
              describe="the text"
              actions={<DownloadButton value={text} filename={outputFileName(file.name, 'txt')} describe="the text" />}
            />
          )}
        </div>
      )}

      <style>{`
        .p2t-result { margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-3); }
        .p2t-progress progress { width: 100%; }
        .p2t-confidence--low { color: var(--danger); }
      `}</style>
    </div>
  );
}
