import { useEffect, useRef, useState } from 'preact/hooks';
import {
  renderDot,
  GRAPHVIZ_ENGINES,
  GRAPHVIZ_EXAMPLES,
  GRAPHVIZ_DOCS_URL,
  DEFAULT_ENGINE,
  DEFAULT_EXAMPLE,
  isGraphvizEngine,
  type GraphvizEngine,
} from '../lib/tools/graphviz';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { DiagramViewer } from './shared/DiagramViewer';

const RENDER_DEBOUNCE_MS = 350;

interface ShareState {
  source: string;
  engine: GraphvizEngine;
}

export default function GraphvizRenderer() {
  const [source, setSource] = useState('');
  const [engine, setEngine] = useState<GraphvizEngine>(DEFAULT_ENGINE);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const requestId = useRef(0);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const v = restored.value;
      if (typeof v.source === 'string') setSource(v.source);
      if (isGraphvizEngine(v.engine)) setEngine(v.engine);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(() => {
    if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);

    if (source.trim() === '') {
      requestId.current += 1;
      setSvg('');
      setError(null);
      setBusy(false);
      return;
    }

    setBusy(true);
    debounceTimer.current = setTimeout(() => {
      const id = (requestId.current += 1);
      void renderDot(source, engine).then((result) => {
        if (id !== requestId.current) return;
        setBusy(false);
        if (result.ok) {
          setSvg(result.value);
          setError(null);
        } else {
          setSvg('');
          setError(result.error);
        }
      });
    }, RENDER_DEBOUNCE_MS);

    return () => {
      if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
    };
  }, [source, engine]);

  const loadExample = (id: string) => {
    const example = GRAPHVIZ_EXAMPLES.find((entry) => entry.id === id);
    if (!example) return;
    setSource(example.code);
    setEngine(example.engine);
  };

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Examples and layout">
        <button type="button" class="btn" onClick={() => loadExample(DEFAULT_EXAMPLE.id)} title="Load a starter graph">
          Load example
        </button>
        <label class="checkbox">
          <span class="field__hint">Examples</span>
          <select
            class="select"
            style="width:auto"
            value=""
            aria-label="Choose an example graph"
            title="Load one of the starter graphs"
            onChange={(event) => {
              const select = event.target as HTMLSelectElement;
              loadExample(select.value);
              select.value = '';
            }}
          >
            <option value="" disabled>
              Pick…
            </option>
            {GRAPHVIZ_EXAMPLES.map((example) => (
              <option key={example.id} value={example.id}>
                {example.label}
              </option>
            ))}
          </select>
        </label>
        <label class="checkbox">
          <span class="field__hint">Layout</span>
          <select
            class="select"
            style="width:auto"
            value={engine}
            aria-label="Layout engine"
            title="How Graphviz positions the nodes — dot for hierarchies, neato/fdp for undirected networks"
            onChange={(event) => setEngine((event.target as HTMLSelectElement).value as GraphvizEngine)}
          >
            {GRAPHVIZ_ENGINES.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <a
          class="field__hint"
          style="text-decoration:underline;white-space:nowrap"
          href={GRAPHVIZ_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          title="The official DOT language reference, opens in a new tab"
        >
          DOT reference ↗
        </a>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={() => ({ source, engine })} describe="this graph" />
        <button
          type="button"
          class="btn"
          onClick={() => {
            setSource('');
            setError(null);
          }}
          disabled={source === ''}
          title="Clear the DOT source"
        >
          Clear
        </button>
      </div>

      <div class="panes graphviz-panes">
        <div class="field">
          <label class="field__label" for="graphviz-input">
            <span>Graph source (DOT)</span>
          </label>
          <textarea
            id="graphviz-input"
            class="textarea graphviz-input"
            spellcheck={false}
            autocomplete="off"
            placeholder={'digraph G {\n  A -> B -> C;\n}'}
            value={source}
            aria-invalid={error !== null}
            onInput={(event) => setSource((event.target as HTMLTextAreaElement).value)}
          />
        </div>

        <DiagramViewer
          svg={svg}
          busy={busy}
          label="Rendered graph preview"
          placeholder="Load an example, or write DOT source to see the graph rendered here."
          filenameStem="graph"
          subject="graph"
          source={{ value: source, filename: 'graph.dot', label: 'Download .dot', describe: 'the raw DOT source' }}
        />
      </div>

      <ErrorMessage message={error} />

      <style>{`
        @media (min-width: 62rem) {
          .graphviz-panes { grid-template-columns: 1fr 1.8fr; }
        }
        .graphviz-input { min-height: 32rem; }
      `}</style>
    </div>
  );
}
