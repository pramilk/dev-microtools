import { useEffect, useRef, useState } from 'preact/hooks';
import { validatePdfFile, looksLikePdf } from '../../lib/tools/pdfFile';
import { explainPdfJsError, textStats, type PageContent, type TextStats } from '../../lib/tools/pdfTextExtract';

/**
 * The file-to-text flow PDF to Word, PDF to Markdown and PDF to Text all start with: vet the
 * chosen file, read its text layer with pdf.js (loaded on demand), and report progress, errors
 * and statistics. The three tools differ only in what they do with the pages afterwards.
 */

export type ExtractionStatus = 'idle' | 'reading' | 'done' | 'error';

export interface PdfTextExtraction {
  file: File | null;
  status: ExtractionStatus;
  error: string | null;
  progress: { done: number; total: number } | null;
  pages: PageContent[] | null;
  stats: TextStats | null;
  loadingExample: boolean;
  select: (file: File | null) => void;
  loadExample: () => Promise<void>;
  clear: () => void;
  /** The bytes of the current file (for tools that need to render it again, such as OCR). */
  readBytes: () => Promise<Uint8Array>;
}

export interface ExtractionOptions {
  /** Read bold/italic and pictures too, and use the richer example PDF. */
  rich?: boolean;
}

export function usePdfTextExtraction(options: ExtractionOptions = {}): PdfTextExtraction {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<ExtractionStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [pages, setPages] = useState<PageContent[] | null>(null);
  const [loadingExample, setLoadingExample] = useState(false);
  const token = useRef(0);
  const fileRef = useRef<File | null>(null);

  useEffect(
    () => () => {
      token.current += 1;
    },
    []
  );

  const run = async (target: File): Promise<void> => {
    const mine = (token.current += 1);
    setStatus('reading');
    setError(null);
    setPages(null);
    setProgress(null);
    try {
      const bytes = new Uint8Array(await target.arrayBuffer());
      if (!looksLikePdf(bytes)) {
        throw Object.assign(new Error('missing header'), { name: 'InvalidPDFException' });
      }
      const { readPdfText } = await import('./pdfTextContent');
      const read = await readPdfText(bytes, (next) => mine === token.current && setProgress(next), () => mine !== token.current, options.rich ? { rich: true } : {});
      if (mine !== token.current) return;
      setPages(read);
      setStatus('done');
    } catch (thrown: unknown) {
      if (mine !== token.current) return;
      setError(explainPdfJsError(thrown));
      setStatus('error');
    }
  };

  const select = (next: File | null) => {
    token.current += 1; // Anything still running belongs to the previous file.
    fileRef.current = next;
    setPages(null);
    setProgress(null);
    setError(null);
    setStatus('idle');
    if (!next) {
      setFile(null);
      return;
    }
    const validation = validatePdfFile(next);
    if (!validation.ok) {
      setFile(null);
      fileRef.current = null;
      setError(validation.error);
      setStatus('error');
      return;
    }
    setFile(next);
    void run(next);
  };

  const loadExample = async () => {
    setLoadingExample(true);
    try {
      const sample = await import('../../lib/tools/pdfTextSample');
      const bytes = options.rich ? await sample.buildRichSamplePdf() : await sample.buildTextSamplePdf();
      select(new File([bytes as Uint8Array<ArrayBuffer>], options.rich ? sample.RICH_SAMPLE_PDF_NAME : sample.SAMPLE_PDF_NAME, { type: 'application/pdf' }));
    } catch (thrown: unknown) {
      setError(`Couldn’t generate the example PDF${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
      setStatus('error');
    } finally {
      setLoadingExample(false);
    }
  };

  return {
    file,
    status,
    error,
    progress,
    pages,
    stats: pages ? textStats(pages) : null,
    loadingExample,
    select,
    loadExample,
    clear: () => select(null),
    readBytes: async () => {
      const current = fileRef.current;
      if (!current) throw new Error('No PDF is open.');
      return new Uint8Array(await current.arrayBuffer());
    },
  };
}
