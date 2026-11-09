import { useEffect, useRef, useState } from 'preact/hooks';
import {
  DEFAULT_REDACT_DPI,
  DPI_CHOICES,
  MAX_BOXES,
  SEARCH_KINDS,
  addBoxes,
  boxFromCorners,
  describeBoxCount,
  pagesWithBoxes,
  redactedFileName,
  searchBoxes,
  type RedactDpi,
  type RedactionBox,
  type SearchKind,
} from '../lib/tools/pdfRedact';
import { looksLikePdf, validatePdfFile } from '../lib/tools/pdfFile';
import { explainPdfJsError, textStats, plural, type PageContent } from '../lib/tools/pdfTextExtract';
import { ErrorMessage } from './shared/ErrorMessage';
import { FileDropzone } from './shared/FileDropzone';
import { downloadUrl } from './shared/downloadUrl';
import { formatBytes } from './shared/formatBytes';
import { usePdfThumbnails } from './shared/usePdfThumbnails';

// Deliberately no ShareLinkButton — the input is a binary PDF from the visitor's own disk,
// and the search text is often the very thing being hidden. Neither belongs in a URL.

interface Output {
  url: string;
  fileName: string;
  size: number;
  redactedPages: number[];
  /** True when re-reading the output found no selectable text on any redacted page. */
  verified: boolean | null;
}

interface Draft {
  startX: number;
  startY: number;
  x: number;
  y: number;
}

export default function RedactPdf() {
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(0);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [aspect, setAspect] = useState(0.707);
  const [boxes, setBoxes] = useState<RedactionBox[]>([]);
  const [draft, setDraftState] = useState<Draft | null>(null);
  // Mirrors `draft` synchronously: pointer events can arrive faster than a re-render, and a stale
  // closure would drop the last movement (or the whole box).
  const draftRef = useRef<Draft | null>(null);
  const setDraft = (next: Draft | null) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const [kind, setKind] = useState<SearchKind>('text');
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [searchText, setSearchText] = useState<PageContent[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [dpi, setDpi] = useState<RedactDpi>(DEFAULT_REDACT_DPI);
  const [flattenAll, setFlattenAll] = useState(false);
  const [working, setWorking] = useState<{ done: number; total: number } | null>(null);
  const [output, setOutput] = useState<Output | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingExample, setLoadingExample] = useState(false);

  const thumbs = usePdfThumbnails(file);
  const token = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const outputUrlRef = useRef<string | null>(null);

  const revokeOutput = () => {
    if (outputUrlRef.current) URL.revokeObjectURL(outputUrlRef.current);
    outputUrlRef.current = null;
  };
  useEffect(
    () => () => {
      token.current += 1;
      revokeOutput();
    },
    []
  );

  // Learn how many pages the file has once pdf.js has opened it.
  useEffect(() => {
    if (!file) {
      setPageCount(0);
      return;
    }
    const mine = token.current;
    void thumbs.document().then(
      (doc) => {
        if (mine === token.current) setPageCount(doc.pageCount);
      },
      (thrown: unknown) => {
        if (mine === token.current) {
          setError(explainPdfJsError(thrown));
          setFile(null);
        }
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  // Draw the page being worked on.
  useEffect(() => {
    if (!file || pageCount === 0) {
      setPageUrl(null);
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    const draw = (attempt: number): Promise<void> =>
      thumbs.renderLarge(page).then(
        (blob) => {
          if (cancelled) return;
          url = URL.createObjectURL(blob);
          setPageUrl(url);
        },
        (thrown: unknown) => {
          if (cancelled) return;
          // One quiet retry: the viewer can be mid-reload when a page is first requested.
          if (attempt === 0) return new Promise<void>((resolve) => setTimeout(resolve, 400)).then(() => (cancelled ? undefined : draw(1)));
          const reason = thrown instanceof Error && thrown.message ? ` (${thrown.message})` : '';
          setError(`This page couldn’t be drawn${reason}, so it can’t be redacted by eye. Reload the page and try again, use the search instead, or try a different PDF.`);
        }
      );
    void draw(0);
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, pageCount, page]);

  const dirty = () => {
    revokeOutput();
    setOutput(null);
  };

  const select = (next: File | null) => {
    token.current += 1;
    dirty();
    setBoxes([]);
    setPage(0);
    setPageUrl(null);
    setSearchText(null);
    setSearchNote(null);
    setWorking(null);
    setDraft(null);
    setError(null);
    if (!next) {
      setFile(null);
      return;
    }
    const validation = validatePdfFile(next);
    if (!validation.ok) {
      setFile(null);
      setError(validation.error);
      return;
    }
    setFile(next);
  };

  const readBytes = async (target: File): Promise<Uint8Array> => {
    const bytes = new Uint8Array(await target.arrayBuffer());
    if (!looksLikePdf(bytes)) throw Object.assign(new Error('missing header'), { name: 'InvalidPDFException' });
    return bytes;
  };

  const runSearch = async (target: File | null = file, settings = { kind, query, caseSensitive }) => {
    if (!target) return;
    const mine = token.current;
    setSearching(true);
    setError(null);
    setSearchNote(null);
    try {
      let text = searchText;
      if (!text) {
        const { readPdfText } = await import('./shared/pdfTextContent');
        text = await readPdfText(await readBytes(target), () => undefined, () => mine !== token.current, { displayedSpace: true });
        if (mine !== token.current) return;
        setSearchText(text);
      }
      const found = searchBoxes(text, settings);
      if (!found.ok) {
        setError(found.error);
        return;
      }
      if (found.value.length === 0) {
        setSearchNote(
          textStats(text).characters === 0
            ? 'This PDF has no selectable text, so there is nothing to search — draw boxes over the page by hand instead.'
            : 'No matches found. Check the spelling, or draw boxes by hand.'
        );
        return;
      }
      dirty();
      setBoxes((current) => addBoxes(current, found.value));
      setSearchNote(`Added ${plural(found.value.length, 'box', 'boxes')} on ${plural(pagesWithBoxes(found.value).length, 'page')}. Check each one on the page before you redact.`);
      setPage(found.value[0]?.page ?? 0);
    } catch (thrown: unknown) {
      if (mine === token.current) setError(explainPdfJsError(thrown));
    } finally {
      if (mine === token.current) setSearching(false);
    }
  };

  const loadExample = async () => {
    setLoadingExample(true);
    setError(null);
    try {
      const { buildRedactSamplePdf } = await import('../lib/tools/pdfRedactEngine');
      const bytes = await buildRedactSamplePdf();
      const sample = new File([bytes as Uint8Array<ArrayBuffer>], 'employee-record.pdf', { type: 'application/pdf' });
      select(sample);
      setKind('email');
      void runSearch(sample, { kind: 'email', query: '', caseSensitive: false });
    } catch (thrown: unknown) {
      setError(`Couldn’t generate the example PDF${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
    } finally {
      setLoadingExample(false);
    }
  };

  // ---- drawing boxes by hand

  const pointOf = (event: PointerEvent): { x: number; y: number } | null => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !pageUrl) return;
    const point = pointOf(event);
    if (!point) return;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    setDraft({ startX: point.x, startY: point.y, x: point.x, y: point.y });
  };
  const onPointerMove = (event: PointerEvent) => {
    const current = draftRef.current;
    if (!current) return;
    const point = pointOf(event);
    if (point) setDraft({ ...current, x: point.x, y: point.y });
  };
  const onPointerUp = () => {
    const current = draftRef.current;
    if (!current) return;
    const box = boxFromCorners(page, current.startX, current.startY, current.x, current.y);
    setDraft(null);
    if (box) {
      dirty();
      setBoxes((current) => addBoxes(current, [box]));
    }
  };

  const removeBox = (target: RedactionBox) => {
    dirty();
    setBoxes((current) => current.filter((box) => box !== target));
  };

  // ---- redacting

  const redact = async () => {
    if (!file || boxes.length === 0) return;
    const mine = (token.current += 1);
    dirty();
    setError(null);
    const targets = flattenAll ? Array.from({ length: pageCount }, (_, i) => i) : pagesWithBoxes(boxes);
    setWorking({ done: 0, total: targets.length });
    try {
      const doc = await thumbs.document();
      const replaced = [];
      for (const [position, pageIndex] of targets.entries()) {
        if (mine !== token.current) return;
        const image = await doc.renderRedacted(pageIndex, dpi, boxes.filter((box) => box.page === pageIndex));
        replaced.push({
          pageIndex,
          bytes: new Uint8Array(await image.blob.arrayBuffer()),
          format: image.blob.type === 'image/png' ? ('png' as const) : ('jpeg' as const),
          widthPt: image.widthPt,
          heightPt: image.heightPt,
        });
        setWorking({ done: position + 1, total: targets.length });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const { buildRedactedPdf } = await import('../lib/tools/pdfRedactEngine');
      const built = await buildRedactedPdf(await readBytes(file), replaced);
      if (mine !== token.current) return;
      if (!built.ok) {
        setError(built.error);
        return;
      }

      // Read the result back: a redacted page must have no text layer left to select.
      let verified: boolean | null = null;
      try {
        const { readPdfText } = await import('./shared/pdfTextContent');
        // pdf.js takes ownership of the buffer it is given, so it gets a copy; the original is still needed for the download.
        const reread = await readPdfText(built.value.bytes.slice(), () => undefined, () => mine !== token.current);
        const textless = new Set(textStats(reread).textlessPages);
        verified = built.value.redactedPages.every((number) => textless.has(number));
      } catch {
        verified = null; // The check itself failed; say "couldn't verify" rather than claiming either way.
      }
      if (mine !== token.current) return;

      const url = URL.createObjectURL(new Blob([built.value.bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
      outputUrlRef.current = url;
      setOutput({ url, fileName: redactedFileName(file.name), size: built.value.bytes.byteLength, redactedPages: built.value.redactedPages, verified });
    } catch (thrown: unknown) {
      if (mine === token.current) setError(`Redaction failed${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'} Try a lower resolution or a smaller file.`);
    } finally {
      if (mine === token.current) setWorking(null);
    }
  };

  const pageBoxes = boxes.filter((box) => box.page === page);
  const busy = working !== null || searching;
  const draftBox = draft ? boxFromCorners(page, draft.startX, draft.startY, draft.x, draft.y) : null;

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="field__hint">Permanently cover text and images in a PDF. Redacted pages are rebuilt as pictures — on your device.</span>
        <span class="tool-bar__spacer" />
        <button type="button" class="btn" onClick={() => void loadExample()} disabled={loadingExample || busy} title="Generate a sample record with an email, phone and account number and mark the email addresses">
          {loadingExample ? 'Generating…' : 'Load example'}
        </button>
        <button type="button" class="btn" onClick={() => select(null)} disabled={!file && !error} title="Remove the PDF and every box">
          Clear
        </button>
      </div>

      <FileDropzone file={file} onFileSelected={select} chooseLabel="Choose a PDF to redact" accept="application/pdf,.pdf" />

      <ErrorMessage message={error} />

      {file && pageCount > 0 && (
        <div class="rdt-work" data-testid="rdt-work">
          <fieldset class="rdt-search">
            <legend>Find and cover</legend>
            <div class="rdt-search__row">
              <div class="field">
                <div class="field__label">
                  <label for="rdt-kind">Look for</label>
                </div>
                <select id="rdt-kind" class="input" value={kind} onChange={(event) => setKind((event.target as HTMLSelectElement).value as SearchKind)} title={SEARCH_KINDS.find((entry) => entry.kind === kind)?.hint}>
                  {SEARCH_KINDS.map((entry) => (
                    <option key={entry.kind} value={entry.kind}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </div>
              {kind === 'text' && (
                <div class="field rdt-search__query">
                  <div class="field__label">
                    <label for="rdt-query">Text to find</label>
                  </div>
                  <input
                    id="rdt-query"
                    class="input"
                    type="text"
                    value={query}
                    spellcheck={false}
                    autocomplete="off"
                    onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void runSearch();
                    }}
                  />
                </div>
              )}
              <button type="button" class="btn" onClick={() => void runSearch()} disabled={busy} title="Add a box over every match in the whole document">
                {searching ? 'Searching…' : 'Add boxes for matches'}
              </button>
            </div>
            {kind === 'text' && (
              <label class="checkbox">
                <input type="checkbox" checked={caseSensitive} onChange={(event) => setCaseSensitive((event.target as HTMLInputElement).checked)} />
                <span>Match case</span>
              </label>
            )}
            {searchNote && (
              <p class="field__hint" role="status" data-testid="rdt-note">
                {searchNote}
              </p>
            )}
          </fieldset>

          <div class="tool-bar rdt-pager">
            <button type="button" class="btn" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0} aria-label="Previous page">
              ← Previous
            </button>
            <span class="rdt-pager__label" data-testid="rdt-page">
              Page {page + 1} of {pageCount}
            </span>
            <button type="button" class="btn" onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))} disabled={page >= pageCount - 1} aria-label="Next page">
              Next →
            </button>
            <span class="tool-bar__spacer" />
            <button type="button" class="btn" onClick={() => { dirty(); setBoxes((current) => addBoxes(current, [{ page, x: 0, y: 0, w: 1, h: 1 }])); }} title="Cover this whole page with one black box">
              Cover whole page
            </button>
            <button type="button" class="btn" onClick={() => { dirty(); setBoxes((current) => current.filter((box) => box.page !== page)); }} disabled={pageBoxes.length === 0} title="Remove every box on this page">
              Clear this page
            </button>
          </div>

          <p class="field__hint">Drag on the page to draw a box. Click the ✕ on a box to remove it. Boxes are only applied when you press “Redact and download”.</p>

          <div
            class="rdt-stage"
            ref={stageRef}
            style={{ aspectRatio: String(aspect) }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDraft(null)}
            data-testid="rdt-stage"
          >
            {pageUrl ? (
              <img
                src={pageUrl}
                alt={`Page ${page + 1} of ${file.name}`}
                draggable={false}
                onLoad={(event) => {
                  const image = event.currentTarget as HTMLImageElement;
                  if (image.naturalWidth > 0 && image.naturalHeight > 0) setAspect(image.naturalWidth / image.naturalHeight);
                }}
              />
            ) : (
              <span class="field__hint rdt-stage__loading" role="status">
                Drawing the page…
              </span>
            )}
            {pageBoxes.map((box, index) => (
              <div
                key={`${box.x}-${box.y}-${box.w}-${box.h}-${index}`}
                class="rdt-box"
                data-testid="rdt-box"
                style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
              >
                <button
                  type="button"
                  class="rdt-box__remove"
                  aria-label="Remove this box"
                  title="Remove this box"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => removeBox(box)}
                >
                  ✕
                </button>
              </div>
            ))}
            {draftBox && <div class="rdt-box rdt-box--draft" style={{ left: `${draftBox.x * 100}%`, top: `${draftBox.y * 100}%`, width: `${draftBox.w * 100}%`, height: `${draftBox.h * 100}%` }} />}
          </div>

          <div class="rdt-options">
            <div class="field">
              <div class="field__label">
                <label for="rdt-dpi">Resolution of redacted pages</label>
              </div>
              <select id="rdt-dpi" class="input" value={dpi} onChange={(event) => { dirty(); setDpi(Number((event.target as HTMLSelectElement).value) as RedactDpi); }} title="Higher is sharper but makes a bigger file">
                {DPI_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice} DPI{choice === DEFAULT_REDACT_DPI ? ' (default)' : choice === 300 ? ' (print quality)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <label class="checkbox" title="Turn every page into a picture, not only the pages with boxes. Slower and larger, but nothing selectable is left anywhere.">
              <input type="checkbox" checked={flattenAll} onChange={(event) => { dirty(); setFlattenAll((event.target as HTMLInputElement).checked); }} />
              <span>Turn every page into a picture (nothing selectable left)</span>
            </label>
          </div>

          <div class="tool-bar">
            <button type="button" class="btn btn--primary" onClick={() => void redact()} disabled={busy || boxes.length === 0} title="Burn the boxes into the pages and build the redacted PDF">
              {working ? `Redacting… ${working.done}/${working.total}` : 'Redact and download'}
            </button>
            <span class="field__hint" data-testid="rdt-count">
              {boxes.length === 0 ? 'No boxes yet.' : describeBoxCount(boxes.length, pagesWithBoxes(boxes).length)}
              {boxes.length >= MAX_BOXES ? ' (limit reached)' : ''}
            </span>
          </div>

          {output && (
            <div class="msg msg--success" role="status" data-testid="rdt-result">
              <span>
                Redacted {plural(output.redactedPages.length, 'page')} ({output.redactedPages.join(', ')}). Document properties, bookmarks and form fields were not copied into the new file.{' '}
                {output.verified === true && <strong>Checked: those pages now have no selectable text.</strong>}
                {output.verified === false && <strong>Warning: some redacted pages still contain selectable text — do not share this file.</strong>}
                {output.verified === null && 'The automatic check could not run — open the file and try selecting text on the redacted pages.'}{' '}
                <button type="button" class="btn btn--primary" onClick={() => downloadUrl(output.url, output.fileName)}>
                  <span aria-hidden="true">⭳</span> Download {output.fileName}
                </button>{' '}
                <span class="field__hint">{formatBytes(output.size)} — your original file is unchanged.</span>
              </span>
            </div>
          )}
        </div>
      )}

      <style>{`
        .rdt-work { margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-3); }
        .rdt-search { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-3); margin: 0; display: flex; flex-direction: column; gap: var(--space-2); }
        .rdt-search legend { padding: 0 var(--space-2); font-weight: 600; }
        .rdt-search__row { display: flex; gap: var(--space-3); align-items: flex-end; flex-wrap: wrap; }
        .rdt-search__query { flex: 1 1 14rem; }
        .rdt-pager { align-items: center; }
        .rdt-pager__label { font-family: var(--font-mono); font-size: var(--text-sm); }
        .rdt-stage {
          position: relative; width: min(100%, 44rem); margin-inline: auto; background: var(--surface-2);
          border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; touch-action: none; cursor: crosshair; user-select: none;
        }
        .rdt-stage img { display: block; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
        .rdt-stage__loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
        .rdt-box { position: absolute; background: #000; outline: 2px solid var(--accent); outline-offset: 0; }
        .rdt-box--draft { background: rgb(0 0 0 / 0.55); pointer-events: none; }
        .rdt-box__remove {
          position: absolute; top: -10px; right: -10px; width: 20px; height: 20px; padding: 0; line-height: 1; font-size: 11px;
          border-radius: 50%; border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); cursor: pointer;
        }
        .rdt-box__remove:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .rdt-options { display: flex; gap: var(--space-4); align-items: flex-end; flex-wrap: wrap; }
      `}</style>
    </div>
  );
}
