import { useEffect, useRef, useState } from 'preact/hooks';
import {
  checkImageFile,
  cleanOcrText,
  describeConfidence,
  describeProgress,
  textFileName,
  textStats,
  EXAMPLE_LINES,
  type ConfidenceReport,
} from '../lib/tools/ocrText';
import { recognizeText, stopOcr } from './shared/ocrEngine';
import { ErrorMessage } from './shared/ErrorMessage';
import { OutputPane } from './shared/OutputPane';
import { DownloadButton } from './shared/DownloadButton';
import { FileDropzone } from './shared/FileDropzone';

interface Outcome {
  text: string;
  report: ConfidenceReport;
}

/** Draws the sample text onto a canvas and returns it as a PNG file, so the example needs no bundled image. */
function drawExampleImage(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 260;
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('This browser does not support drawing the example image.'));
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#111111';
  context.font = '600 44px Arial, Helvetica, sans-serif';
  context.textBaseline = 'top';
  EXAMPLE_LINES.forEach((line, index) => context.fillText(line, 40, 36 + index * 66));
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(new File([blob], 'example.png', { type: 'image/png' })) : reject(new Error('Could not draw the example image.'))), 'image/png');
  });
}

export default function ImageToText() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState('');
  const [fraction, setFraction] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runToken = useRef(0);

  // Free the preview URL and stop the OCR worker when the tool goes away.
  useEffect(
    () => () => {
      void stopOcr();
    },
    []
  );
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const choose = (candidate: File | null) => {
    runToken.current += 1;
    setOutcome(null);
    setError(null);
    setRunning(false);
    if (candidate === null) {
      setFile(null);
      return;
    }
    const checked = checkImageFile(candidate);
    if (!checked.ok) {
      setFile(null);
      setError(checked.error);
      return;
    }
    setFile(candidate);
  };

  // Pasting a screenshot is the fastest way to use this tool, so accept an image from the clipboard anywhere on the page.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const image = Array.from(event.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'));
      if (!image) return;
      event.preventDefault();
      choose(image);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const extract = async () => {
    if (!file) return;
    const token = (runToken.current += 1);
    setRunning(true);
    setError(null);
    setOutcome(null);
    setStage(describeProgress('loading tesseract core'));
    setFraction(0);
    try {
      const result = await recognizeText(file, (progress) => {
        if (token !== runToken.current) return;
        setStage(describeProgress(progress.status));
        setFraction(progress.progress);
      });
      if (token !== runToken.current) return;
      setOutcome({ text: cleanOcrText(result.text), report: describeConfidence(result.confidence) });
    } catch (e) {
      if (token === runToken.current) {
        setError(`Could not read the text in this image: ${e instanceof Error ? e.message : 'the recognition engine failed to start'}. Check your connection to this site and try again.`);
      }
    } finally {
      if (token === runToken.current) setRunning(false);
    }
  };

  const cancel = () => {
    runToken.current += 1;
    setRunning(false);
    void stopOcr();
  };

  const loadExample = async () => {
    try {
      choose(await drawExampleImage());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not draw the example image.');
    }
  };

  const text = outcome?.text ?? '';
  const stats = textStats(text);

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="field__hint">Read the text in an image. It stays on your device, and you can paste a screenshot too.</span>
        <span class="tool-bar__spacer" />
        {/* No share link: the input is an image file, whose contents cannot go in a URL. */}
        <button type="button" class="btn" onClick={() => void loadExample()} title="Draw a small sample image to read" disabled={running}>
          Load example
        </button>
        <button type="button" class="btn" onClick={() => choose(null)} disabled={file === null && outcome === null && error === null} title="Remove the image and the result">
          Clear
        </button>
      </div>

      <FileDropzone file={file} onFileSelected={choose} chooseLabel="Choose an image to read the text from" accept="image/*" />

      {previewUrl && (
        <div class="ocr-preview">
          <img src={previewUrl} alt="The image to read" />
        </div>
      )}

      <div class="tool-bar">
        <button type="button" class="btn btn--primary" onClick={() => void extract()} disabled={!file || running} title="Read the text in the image. The first time, this downloads the recognition engine (about 7 MB).">
          {running ? 'Reading…' : 'Extract text'}
        </button>
        {running && (
          <button type="button" class="btn" onClick={cancel}>
            Cancel
          </button>
        )}
        <span class="field__hint">English text. The first run downloads the engine (about 7 MB), then it is cached.</span>
      </div>

      {running && (
        <div class="ocr-progress" role="status" aria-live="polite">
          <progress max={1} value={fraction} aria-label={stage} />
          <span class="field__hint">{stage}</span>
        </div>
      )}

      <ErrorMessage message={error} />

      <OutputPane
        label="Extracted text"
        value={text}
        placeholder={outcome && text === '' ? 'No text was found in this image.' : 'The text appears here.'}
        tall
        describe="the extracted text"
        actions={<DownloadButton value={text} filename={textFileName(file?.name ?? '')} mimeType="text/plain" describe="the extracted text" />}
      />

      {outcome && (
        <div class="ocr-meta">
          <p class="field__hint tnum" role="status">
            {stats.words.toLocaleString()} word{stats.words === 1 ? '' : 's'} · {stats.characters.toLocaleString()} characters · {outcome.report.percent}% confidence
          </p>
          {outcome.report.advice && <p class="field__hint">{outcome.report.advice}</p>}
        </div>
      )}

      <style>{`
        .ocr-preview {
          /* Reserve the space so the image appearing never shifts the page (CLS). */
          min-height: 10rem;
          max-height: 22rem;
          display: flex;
          align-items: center;
          justify-content: center;
          border: 1px solid var(--border);
          border-radius: var(--radius);
          background: var(--surface-2);
          padding: var(--space-3);
          overflow: hidden;
        }
        .ocr-preview img { max-width: 100%; max-height: 20rem; object-fit: contain; }
        .ocr-progress { display: flex; align-items: center; gap: var(--space-3); }
        .ocr-progress progress { flex: 1 1 auto; max-width: 24rem; accent-color: var(--accent); }
        .ocr-meta { display: flex; flex-direction: column; gap: var(--space-1); }
      `}</style>
    </div>
  );
}
