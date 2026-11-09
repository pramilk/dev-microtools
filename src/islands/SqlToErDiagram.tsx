import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  sqlToErDiagram,
  SQL_ER_EXAMPLE,
  COLUMN_DETAILS,
  DEFAULT_OPTIONS,
  isColumnDetail,
  type ColumnDetail,
} from '../lib/tools/sqlToEr';
import { renderMermaidDiagram } from '../lib/tools/mermaid';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { DiagramViewer } from './shared/DiagramViewer';
import { useTextFileDrop } from './shared/useTextFileDrop';

const RENDER_DEBOUNCE_MS = 350;

interface ShareState {
  sql: string;
  columns: ColumnDetail;
}

export default function SqlToErDiagram() {
  const [sql, setSql] = useState('');
  const [columns, setColumns] = useState<ColumnDetail>(DEFAULT_OPTIONS.columns);
  const [svg, setSvg] = useState('');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const requestId = useRef(0);
  const { isDragActive, dropHandlers } = useTextFileDrop(setSql);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const v = restored.value;
      if (typeof v.sql === 'string') setSql(v.sql);
      if (isColumnDetail(v.columns)) setColumns(v.columns);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  // Parsing is cheap and synchronous, so it runs on every keystroke; only the Mermaid layout
  // below is debounced.
  const converted = useMemo(() => (sql.trim() === '' ? null : sqlToErDiagram(sql, { columns })), [sql, columns]);
  const parseError = converted && !converted.ok ? converted.error : null;
  const mermaidSource = converted?.ok ? converted.value.mermaid : '';

  useEffect(() => {
    if (mermaidSource === '') {
      requestId.current += 1;
      setSvg('');
      setRenderError(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    const timer = setTimeout(() => {
      const id = (requestId.current += 1);
      void renderMermaidDiagram(mermaidSource, { theme: 'neutral' }).then((result) => {
        if (id !== requestId.current) return;
        setBusy(false);
        if (result.ok) {
          setSvg(result.value);
          setRenderError(null);
        } else {
          setSvg('');
          setRenderError(result.error);
        }
      });
    }, RENDER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [mermaidSource]);

  const summary = converted?.ok ? converted.value : null;

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Examples and options">
        <button type="button" class="btn" onClick={() => setSql(SQL_ER_EXAMPLE)} title="Load a blog schema with one-to-many and many-to-many tables">
          Load example
        </button>
        <label class="checkbox">
          <span class="field__hint">Columns</span>
          <select
            class="select"
            style="width:auto"
            value={columns}
            aria-label="Columns shown"
            title="How much of each table to draw — all columns, only keys, or just the table names"
            onChange={(event) => setColumns((event.target as HTMLSelectElement).value as ColumnDetail)}
          >
            {COLUMN_DETAILS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={() => ({ sql, columns })} describe="this schema" />
        <button type="button" class="btn" onClick={() => setSql('')} disabled={sql === ''} title="Clear the SQL">
          Clear
        </button>
      </div>

      <div class="panes sqler-panes">
        <div class="field">
          <label class="field__label" for="sql-er-input">
            <span>SQL schema (CREATE TABLE)</span>
            {summary && (
              <span class="field__hint">
                {summary.tableCount} {summary.tableCount === 1 ? 'table' : 'tables'}, {summary.relationshipCount}{' '}
                {summary.relationshipCount === 1 ? 'relationship' : 'relationships'}
              </span>
            )}
          </label>
          <textarea
            id="sql-er-input"
            class={`textarea sqler-input${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder={'CREATE TABLE users (\n  id INT PRIMARY KEY,\n  name TEXT\n);\n\nOr drop a .sql file here.'}
            value={sql}
            aria-invalid={parseError !== null}
            onInput={(event) => setSql((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
          <div class="tool-bar">
            <CopyButton value={mermaidSource} label="Copy Mermaid" describe="the generated Mermaid ER diagram source" />
            <DownloadButton
              value={mermaidSource}
              filename="schema.mmd"
              mimeType="text/plain"
              label="Download .mmd"
              describe="the Mermaid ER diagram source"
            />
          </div>
        </div>

        <DiagramViewer
          svg={svg}
          busy={busy}
          label="Rendered ER diagram preview"
          placeholder="Load the example, or paste CREATE TABLE statements to see the entity-relationship diagram here."
          filenameStem="er-diagram"
          subject="diagram"
        />
      </div>

      <ErrorMessage message={parseError ?? renderError} />
      {summary?.warnings.map((warning) => (
        <p key={warning} class="msg msg--warning">
          {warning}
        </p>
      ))}

      <style>{`
        @media (min-width: 62rem) {
          .sqler-panes { grid-template-columns: 1fr 1.6fr; }
        }
        .sqler-input { min-height: 28rem; }
      `}</style>
    </div>
  );
}
