import { useMemo, useState } from 'preact/hooks';
import { buildBlocks, documentStyle, NO_TEXT_MESSAGE, outputFileName, plural, type DocBlock } from '../lib/tools/pdfTextExtract';
import { ErrorMessage } from './shared/ErrorMessage';
import { FileDropzone } from './shared/FileDropzone';
import { downloadUrl } from './shared/downloadUrl';
import { formatBytes } from './shared/formatBytes';
import { BlocksPreview, FixedPagesPreview, PdfCompare } from './shared/PdfCompare';
import { usePdfTextExtraction } from './shared/usePdfTextExtraction';

// Deliberately no ShareLinkButton — the input is a binary PDF from the visitor's own disk,
// which can't (and shouldn't) travel in a URL. Same reasoning as the other PDF tools.

type Mode = 'editable' | 'fixed';

const MODE_HINTS: Record<Mode, string> = {
  editable: 'Text flows like a normal Word document, so it is easy to edit. Layout is rebuilt, not copied.',
  fixed: 'Every line is placed exactly where it is in the PDF, so pages look the same — but nothing reflows, so editing is fiddly.',
};

export default function PdfToWord() {
  const extraction = usePdfTextExtraction({ rich: true });
  const { file, status, pages, stats, progress } = extraction;
  const [mode, setMode] = useState<Mode>('fixed');
  const [includeImages, setIncludeImages] = useState(true);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);

  const blocks = useMemo(() => (pages ? buildBlocks(pages) : []), [pages]);
  const imageCount = useMemo(() => blocks.filter((b) => b.type === 'image').length, [blocks]);
  const counts = useMemo(
    () => ({
      headings: blocks.filter((b) => b.type === 'heading').length,
      paragraphs: blocks.filter((b) => b.type === 'paragraph').length,
      lists: blocks.filter((b) => b.type === 'list').length,
      code: blocks.filter((b) => b.type === 'code').length,
      tables: blocks.filter((b) => b.type === 'table').length,
      styled: blocks.filter((b) => (b.type === 'paragraph' && b.spans) || (b.type === 'list' && b.itemSpans)).length,
    }),
    [blocks]
  );
  const hasText = stats !== null && stats.characters > 0;
  const hasPictures = useMemo(() => (pages ?? []).some((p) => p.background || (p.images?.length ?? 0) > 0), [pages]);
  const fontInfo = useMemo(() => {
    const names = [...new Set((pages ?? []).flatMap((p) => p.fontNames ?? []))].sort();
    const runs = (pages ?? []).flatMap((p) => p.runs);
    const problems = [...new Set((pages ?? []).flatMap((p) => (p.richError ? [p.richError] : [])))];
    return { names, bold: runs.filter((r) => r.bold).length, italic: runs.filter((r) => r.italic).length, underline: runs.filter((r) => r.underline).length, total: runs.length, problems };
  }, [pages]);
  const fileName = file ? outputFileName(file.name, 'docx') : 'document.docx';

  const download = async () => {
    if (!file || !pages) return;
    setBuilding(true);
    setBuildError(null);
    try {
      const writer = await import('../lib/tools/pdfToDocx');
      const title = file.name.replace(/\.pdf$/i, '');
      const style = documentStyle(pages);
      const kept: DocBlock[] = includeImages ? blocks : blocks.filter((b) => b.type !== 'image');
      const bytes =
        mode === 'fixed'
          ? writer.pagesToFixedDocx(includeImages ? pages : pages.map((page) => ({ ...page, images: undefined, background: undefined })), title)
          : writer.blocksToDocx(kept, title, style);
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: writer.DOCX_MIME }));
      try {
        downloadUrl(url, fileName);
      } finally {
        // Revoked a moment later so the browser has started the download first.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (thrown: unknown) {
      setBuildError(`Couldn’t build the Word file${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
    } finally {
      setBuilding(false);
    }
  };

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="tool-bar__spacer" />
        <button type="button" class="btn" onClick={() => void extraction.loadExample()} disabled={extraction.loadingExample || status === 'reading'} title="Generate a three-page sample PDF with bold and italic text, two columns, a picture and a table to try the tool with">
          {extraction.loadingExample ? 'Generating…' : 'Load example'}
        </button>
        <button type="button" class="btn" onClick={extraction.clear} disabled={!file && !extraction.error} title="Remove the PDF and its result">
          Clear
        </button>
      </div>

      <FileDropzone file={file} onFileSelected={extraction.select} chooseLabel="Choose a PDF to convert to Word" accept="application/pdf,.pdf" />

      <ErrorMessage message={extraction.error ?? buildError} />

      {status === 'reading' && (
        <p class="field__hint" role="status">
          <span class="job__spinner" aria-hidden="true" /> Reading the text, fonts and pictures{progress ? ` — page ${progress.done} of ${progress.total}` : '…'}
        </p>
      )}

      {file && stats && status === 'done' && (
        <div class="p2w-result" data-testid="p2w-result">
          {!hasText ? (
            <p class="msg msg--info">
              <span class="msg__icon" aria-hidden="true">
                i
              </span>
              <span>
                {NO_TEXT_MESSAGE} <a href="/pdf-to-text/">Open PDF to Text (OCR)</a>
              </span>
            </p>
          ) : (
            <>
              <p class="p2w-summary">
                <strong>{plural(stats.pageCount, 'page')}</strong> read · {plural(counts.headings, 'heading')}, {plural(counts.paragraphs, 'paragraph')}, {plural(counts.lists, 'list')}
                {counts.code > 0 ? `, ${plural(counts.code, 'code block')}` : ''}
                {counts.tables > 0 ? `, ${plural(counts.tables, 'table')}` : ''}
                {imageCount > 0 ? `, ${plural(imageCount, 'picture')}` : ''}
                {counts.styled > 0 ? ` · bold, italic or underline kept in ${plural(counts.styled, 'block')}` : ''}
              </p>
              {stats.textlessPages.length > 0 && (
                <p class="field__hint">
                  {plural(stats.textlessPages.length, 'page')} ({stats.textlessPages.slice(0, 8).join(', ')}
                  {stats.textlessPages.length > 8 ? ', …' : ''}) had no selectable text and are left out — <a href="/pdf-to-text/">use PDF to Text (OCR)</a> for scanned pages.
                </p>
              )}

              <div class="field">
                <div class="field__label">
                  <span id="p2w-mode-label">Layout</span>
                </div>
                <div class="seg" role="group" aria-labelledby="p2w-mode-label">
                  <button type="button" class="seg__btn" aria-pressed={mode === 'editable'} onClick={() => setMode('editable')} title={MODE_HINTS.editable}>
                    Editable
                  </button>
                  <button type="button" class="seg__btn" aria-pressed={mode === 'fixed'} onClick={() => setMode('fixed')} title={MODE_HINTS.fixed}>
                    Same as PDF (fixed)
                  </button>
                </div>
                <span class="field__hint">{MODE_HINTS[mode]}</span>
              </div>

              {(mode === 'fixed' ? hasPictures : imageCount > 0) && (
                <label class="checkbox" title={mode === 'fixed' ? 'Put the page drawings — logos, diagrams, borders and shapes — behind the text' : 'Put the pictures found in the PDF into the Word file'}>
                  <input type="checkbox" checked={includeImages} onChange={(event) => setIncludeImages((event.target as HTMLInputElement).checked)} />
                  <span>{mode === 'fixed' ? 'Include logos, diagrams and drawings' : 'Include pictures'}</span>
                </label>
              )}
              {mode === 'editable' && <p class="field__hint">Vector drawings such as logos, borders and diagrams are only kept in the Same as PDF layout.</p>}

              <details class="p2w-fonts" data-testid="p2w-fonts">
                <summary>What was detected in this PDF</summary>
                <p class="field__hint">
                  Bold text in {fontInfo.bold.toLocaleString('en-US')}, italic in {fontInfo.italic.toLocaleString('en-US')} and underlined text in {fontInfo.underline.toLocaleString('en-US')} of {fontInfo.total.toLocaleString('en-US')} text fragments.{' '}
                  {fontInfo.names.length > 0 ? `Fonts: ${fontInfo.names.slice(0, 12).join(', ')}${fontInfo.names.length > 12 ? ', …' : ''}.` : 'Font names could not be read for this file.'}
                </p>
                {fontInfo.problems.length > 0 && (
                  <p class="field__hint" role="status" data-testid="p2w-rich-problems">
                    Some extras could not be read, so the result may lack styling or pictures: {fontInfo.problems.slice(0, 3).join(' | ')}
                  </p>
                )}
              </details>

              <PdfCompare file={file} resultLabel={mode === 'fixed' ? 'Word preview (same as PDF)' : 'Word preview (editable)'}>
                {mode === 'fixed' ? (
                  <FixedPagesPreview pages={pages ?? []} bodyPt={documentStyle(pages ?? []).bodyPt ?? 11} includeDrawings={includeImages} />
                ) : (
                  <BlocksPreview blocks={includeImages ? blocks : blocks.filter((b) => b.type !== 'image')} />
                )}
              </PdfCompare>

              <p class="field__hint">Best-effort: merged table cells, text boxes, exact fonts and picture masks are not reproduced.</p>
              <div class="tool-bar">
                <button type="button" class="btn btn--primary" onClick={() => void download()} disabled={building} title={`Save as ${fileName}`}>
                  <span aria-hidden="true">⭳</span> {building ? 'Building…' : `Download ${fileName}`}
                </button>
                <span class="field__hint">{formatBytes(file.size)} PDF</span>
              </div>
            </>
          )}
        </div>
      )}

      <style>{`
        .p2w-result { margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-3); }
        .p2w-summary { margin: 0; color: var(--text); }
      `}</style>
    </div>
  );
}
