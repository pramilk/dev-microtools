import { useMemo, useState } from 'preact/hooks';
import { estimateTokens } from '../lib/tools/tokenCount';
import { blocksToMarkdown, collectImages, imagePath } from '../lib/tools/pdfToMarkdown';
import { buildBlocks, NO_TEXT_MESSAGE, outputFileName, plural } from '../lib/tools/pdfTextExtract';
import { DownloadButton } from './shared/DownloadButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { FileDropzone } from './shared/FileDropzone';
import { OutputPane } from './shared/OutputPane';
import { downloadZip } from './shared/downloadZip';
import { BlocksPreview, PdfCompare } from './shared/PdfCompare';
import { usePdfTextExtraction } from './shared/usePdfTextExtraction';

// Deliberately no ShareLinkButton — the input is a binary PDF from the visitor's own disk,
// which can't (and shouldn't) travel in a URL. Same reasoning as the other PDF tools.

export default function PdfToMarkdown() {
  const extraction = usePdfTextExtraction({ rich: true });
  const { file, status, pages, stats, progress } = extraction;
  const [includeImages, setIncludeImages] = useState(true);
  const [zipping, setZipping] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);

  const blocks = useMemo(() => (pages ? buildBlocks(pages) : []), [pages]);
  const images = useMemo(() => collectImages(blocks), [blocks]);
  const withImages = includeImages && images.length > 0;
  const markdown = useMemo(() => blocksToMarkdown(blocks, { images: withImages }), [blocks, withImages]);
  const tokens = useMemo(() => (markdown ? estimateTokens(markdown, 'o200k_base') : 0), [markdown]);
  const hasText = stats !== null && stats.characters > 0;
  const problems = useMemo(() => [...new Set((pages ?? []).flatMap((p) => (p.richError ? [p.richError] : [])))], [pages]);

  const downloadBundle = async () => {
    if (!file) return;
    setZipping(true);
    setZipError(null);
    try {
      const stem = outputFileName(file.name, 'md').replace(/\.md$/, '');
      await downloadZip(
        [
          { name: outputFileName(file.name, 'md'), blob: new Blob([markdown], { type: 'text/markdown;charset=utf-8' }) },
          ...images.map((image, i) => ({ name: imagePath(i + 1), blob: new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }) })),
        ],
        `${stem}.zip`
      );
    } catch (thrown: unknown) {
      setZipError(`Couldn’t build the ZIP${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
    } finally {
      setZipping(false);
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

      <FileDropzone file={file} onFileSelected={extraction.select} chooseLabel="Choose a PDF to convert to Markdown" accept="application/pdf,.pdf" />

      <ErrorMessage message={extraction.error ?? zipError} />

      {status === 'reading' && (
        <p class="field__hint" role="status">
          <span class="job__spinner" aria-hidden="true" /> Reading the text, fonts and pictures{progress ? ` — page ${progress.done} of ${progress.total}` : '…'}
        </p>
      )}

      {file && stats && status === 'done' && !hasText && (
        <p class="msg msg--info">
          <span class="msg__icon" aria-hidden="true">
            i
          </span>
          <span>
            {NO_TEXT_MESSAGE} <a href="/pdf-to-text/">Open PDF to Text (OCR)</a>
          </span>
        </p>
      )}

      {file && stats && status === 'done' && hasText && (
        <div data-testid="p2m-result">
          {images.length > 0 && (
            <label class="checkbox" title="Link each picture from the Markdown and save the pictures in an images folder inside a ZIP">
              <input type="checkbox" checked={includeImages} onChange={(event) => setIncludeImages((event.target as HTMLInputElement).checked)} />
              <span>Include {plural(images.length, 'picture')} (downloaded as a ZIP with the Markdown)</span>
            </label>
          )}
          <OutputPane
            label="Markdown"
            value={markdown}
            placeholder="The Markdown appears here."
            tall
            describe="the Markdown"
            actions={
              withImages ? (
                <button type="button" class="btn" onClick={() => void downloadBundle()} disabled={zipping} title="Save the Markdown and its images folder as a ZIP">
                  <span aria-hidden="true">⭳</span> {zipping ? 'Zipping…' : 'Download ZIP'}
                </button>
              ) : (
                <DownloadButton value={markdown} filename={outputFileName(file.name, 'md')} mimeType="text/markdown" describe="the Markdown" />
              )
            }
          />
          <PdfCompare file={file} resultLabel="Markdown, rendered">
            <BlocksPreview blocks={withImages ? blocks : blocks.filter((b) => b.type !== 'image')} />
          </PdfCompare>
          {problems.length > 0 && (
            <p class="field__hint" role="status" data-testid="p2m-rich-problems">
              Some extras could not be read, so pictures or emphasis may be missing: {problems.slice(0, 3).join(' | ')}
            </p>
          )}
          <p class="field__hint" data-testid="p2m-stats">
            {plural(stats.pageCount, 'page')} · {plural(markdown.length, 'character')} · about {tokens.toLocaleString('en-US')} tokens (estimate) —{' '}
            <a href="/llm-token-counter/">count tokens per model</a>
            {stats.textlessPages.length > 0 && ` · ${plural(stats.textlessPages.length, 'page')} without text left out`}
          </p>
        </div>
      )}
    </div>
  );
}
