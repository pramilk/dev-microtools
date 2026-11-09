import { useRef, useState } from 'preact/hooks';
import {
  METADATA_FIELDS,
  changedFields,
  countFilled,
  metadataFileName,
  type MetadataInspection,
  type PdfMetadataFields,
} from '../lib/tools/pdfMetadata';
import { validatePdfFile } from '../lib/tools/pdfFile';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { FileDropzone } from './shared/FileDropzone';
import { downloadUrl } from './shared/downloadUrl';
import { formatBytes } from './shared/formatBytes';
import { useWorkerTask } from './shared/useWorkerTask';
import PdfMetadataWorker from '../workers/pdfMetadata.worker?worker';
import type { PdfMetadataWorkerRequest, PdfMetadataWorkerResult } from '../workers/pdfMetadata.worker';

// Deliberately no ShareLinkButton — the input is a binary PDF from the visitor's own disk,
// which can't (and shouldn't) travel in a URL. Same reasoning as the other PDF tools.

interface Saved {
  fileName: string;
  size: number;
  summary: string;
}

export default function PdfMetadata() {
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<MetadataInspection | null>(null);
  const [draft, setDraft] = useState<PdfMetadataFields | null>(null);
  const [removeXmp, setRemoveXmp] = useState(false);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [loadingExample, setLoadingExample] = useState(false);
  const worker = useWorkerTask<PdfMetadataWorkerRequest, PdfMetadataWorkerResult>(() => new PdfMetadataWorker());
  const token = useRef(0);

  const changes = info && draft ? changedFields(info.fields, draft) : {};
  const changeCount = Object.keys(changes).length;

  const inspect = async (target: File): Promise<void> => {
    const mine = (token.current += 1);
    setBusy('reading');
    try {
      const bytes = new Uint8Array(await target.arrayBuffer());
      const response = await worker.run({ kind: 'inspect', bytes }, { transfer: [bytes.buffer] });
      if (mine !== token.current) return;
      if (response.kind !== 'inspect') throw new Error('Unexpected response from the metadata worker.');
      if (!response.ok) {
        setError(response.error);
        setFile(null);
        return;
      }
      setInfo(response.info);
      setDraft(response.info.fields);
    } catch (thrown: unknown) {
      if (mine !== token.current) return;
      setError(`Couldn’t read the PDF${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
      setFile(null);
    } finally {
      if (mine === token.current) setBusy(null);
    }
  };

  const select = (next: File | null) => {
    token.current += 1;
    setInfo(null);
    setDraft(null);
    setSaved(null);
    setError(null);
    setRemoveXmp(false);
    setBusy(null);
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
    void inspect(next);
  };

  const save = async (mode: 'edited' | 'clean') => {
    if (!file || !info) return;
    const mine = (token.current += 1);
    setBusy('saving');
    setError(null);
    setSaved(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const response = await worker.run(
        { kind: 'edit', bytes, edit: { changes: mode === 'clean' ? {} : changes, removeAll: mode === 'clean', removeXmp: mode === 'edited' && removeXmp } },
        { transfer: [bytes.buffer] }
      );
      if (mine !== token.current) return;
      if (response.kind !== 'edit') throw new Error('Unexpected response from the metadata worker.');
      if (!response.ok) {
        setError(response.error);
        return;
      }
      const { output } = response;
      const fileName = metadataFileName(file.name, mode);
      const url = URL.createObjectURL(new Blob([output.bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
      downloadUrl(url, fileName);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSaved({
        fileName,
        size: output.bytes.byteLength,
        summary:
          mode === 'clean'
            ? `Removed ${output.removedEntries} metadata ${output.removedEntries === 1 ? 'entry' : 'entries'}${output.removedXmp ? ' and the XMP packet' : ''}.`
            : `Saved ${Object.keys(changes).length} changed ${Object.keys(changes).length === 1 ? 'field' : 'fields'}${output.removedXmp ? ' and removed the XMP packet' : ''}.`,
      });
    } catch (thrown: unknown) {
      if (mine === token.current) setError(`Couldn’t save the PDF${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
    } finally {
      if (mine === token.current) setBusy(null);
    }
  };

  const loadExample = async () => {
    setLoadingExample(true);
    setError(null);
    try {
      const response = await worker.run({ kind: 'sample' });
      if (response.kind !== 'sample') throw new Error('Unexpected response from the metadata worker.');
      select(new File([response.bytes as Uint8Array<ArrayBuffer>], 'sample-report.pdf', { type: 'application/pdf' }));
    } catch (thrown: unknown) {
      setError(`Couldn’t generate the example PDF${thrown instanceof Error && thrown.message ? `: ${thrown.message}` : '.'}`);
    } finally {
      setLoadingExample(false);
    }
  };

  const setField = (key: keyof PdfMetadataFields, value: string) => {
    setSaved(null);
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  };

  const hasAnything = info !== null && (countFilled(info.fields) > 0 || info.xmp !== null || info.customKeys.length > 0);

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="field__hint">View, edit or strip a PDF’s hidden author, dates and software details — on your device.</span>
        <span class="tool-bar__spacer" />
        <button type="button" class="btn" onClick={() => void loadExample()} disabled={loadingExample || busy !== null} title="Generate a sample PDF with an author, dates and an XMP packet to try the tool with">
          {loadingExample ? 'Generating…' : 'Load example'}
        </button>
        <button type="button" class="btn" onClick={() => select(null)} disabled={!file && !error} title="Remove the PDF and any edits">
          Clear
        </button>
      </div>

      <FileDropzone file={file} onFileSelected={select} chooseLabel="Choose a PDF to inspect" accept="application/pdf,.pdf" />

      <ErrorMessage message={error} />

      {busy === 'reading' && (
        <p class="field__hint" role="status">
          <span class="job__spinner" aria-hidden="true" /> Reading the metadata…
        </p>
      )}

      {file && info && draft && (
        <div class="pmd-form" data-testid="pmd-form">
          <p class="pmd-summary">
            <strong>{info.pageCount}</strong> {info.pageCount === 1 ? 'page' : 'pages'} · {countFilled(info.fields)} of {METADATA_FIELDS.length} standard fields filled
            {info.customKeys.length > 0 && ` · ${info.customKeys.length} custom ${info.customKeys.length === 1 ? 'property' : 'properties'}`}
            {info.xmp !== null && ' · has an XMP packet'}
          </p>
          {!hasAnything && <p class="field__hint">This PDF carries no document metadata — nothing to remove. You can still add fields below.</p>}

          <div class="pmd-grid">
            {METADATA_FIELDS.map((field) => {
              const id = `pmd-${field.key}`;
              return (
                <div class="field" key={field.key}>
                  <div class="field__label">
                    <label for={id}>{field.label}</label>
                  </div>
                  <input
                    id={id}
                    class="input"
                    type={field.kind === 'date' ? 'datetime-local' : 'text'}
                    value={draft[field.key]}
                    spellcheck={false}
                    autocomplete="off"
                    title={field.hint}
                    onInput={(event) => setField(field.key, (event.target as HTMLInputElement).value)}
                  />
                </div>
              );
            })}
          </div>

          {info.customKeys.length > 0 && (
            <p class="field__hint">
              Custom properties (removed by “Remove all metadata”, not editable here): <code>{info.customKeys.join(', ')}</code>
            </p>
          )}

          {info.xmp !== null && (
            <details class="pmd-xmp">
              <summary>XMP packet ({formatBytes(new TextEncoder().encode(info.xmp).length)})</summary>
              <div class="tool-bar">
                <label class="checkbox" title="XMP repeats the title and author in XML and can contradict your edits, so delete it when you change them">
                  <input type="checkbox" checked={removeXmp} onChange={(event) => setRemoveXmp((event.target as HTMLInputElement).checked)} />
                  <span>Also delete the XMP packet when saving edits</span>
                </label>
                <span class="tool-bar__spacer" />
                <CopyButton value={info.xmp} describe="the XMP packet" />
              </div>
              <pre class="output pmd-xmp__code" tabIndex={0}>
                {info.xmp}
              </pre>
            </details>
          )}

          <div class="tool-bar">
            <button type="button" class="btn btn--primary" onClick={() => void save('edited')} disabled={busy !== null || (changeCount === 0 && !removeXmp)} title="Download a copy with your changes applied">
              <span aria-hidden="true">⭳</span> {busy === 'saving' ? 'Saving…' : 'Save edited PDF'}
            </button>
            <button type="button" class="btn" onClick={() => void save('clean')} disabled={busy !== null || !hasAnything} title="Download a copy with the whole Info dictionary and the XMP packet removed">
              Remove all metadata
            </button>
            <span class="field__hint">{changeCount === 0 ? 'No edits yet.' : `${changeCount} ${changeCount === 1 ? 'field' : 'fields'} changed.`}</span>
          </div>

          {saved && (
            <p class="msg msg--success" role="status" data-testid="pmd-saved">
              <span>
                {saved.summary} Downloaded <strong>{saved.fileName}</strong> ({formatBytes(saved.size)}). Your original file is unchanged.
              </span>
            </p>
          )}
        </div>
      )}

      <style>{`
        .pmd-form { margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-3); }
        .pmd-summary { margin: 0; color: var(--text); }
        .pmd-grid { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); }
        .pmd-xmp summary { cursor: pointer; font-weight: 600; margin-bottom: var(--space-2); }
        .pmd-xmp__code { max-height: 16rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
      `}</style>
    </div>
  );
}
