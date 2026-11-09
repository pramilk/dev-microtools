import { useEffect, useRef, useState } from 'preact/hooks';
import {
  formatGraphql,
  minifyGraphql,
  validateGraphql,
  type GraphqlMode,
  type GraphqlValidation,
} from '../lib/tools/graphqlTools';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { OutputPane } from './shared/OutputPane';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { FindingList, type FindingItem } from './shared/FindingList';
import { useTextFileDrop } from './shared/useTextFileDrop';

const MODES: GraphqlMode[] = ['format', 'minify', 'validate'];

const MODE_LABELS: Record<GraphqlMode, string> = {
  format: 'Format',
  minify: 'Minify',
  validate: 'Validate',
};

const MODE_HINTS: Record<GraphqlMode, string> = {
  format: 'Pretty-print a query, mutation, fragment or schema',
  minify: 'Strip whitespace, commas and comments',
  validate: 'Check syntax, and optionally check a query against a schema',
};

/** Same value as the worked example in graphql-tools.mdx, so the page and the button never drift apart. */
const EXAMPLE_INPUT =
  'query GetUser($id: ID!) { user(id: $id) { id name email posts(first: 3) { title publishedAt } } }';

const EXAMPLE_SCHEMA = `type Query {
  user(id: ID!): User
}

type User {
  id: ID!
  name: String!
  email: String
  posts(first: Int): [Post!]!
}

type Post {
  title: String!
  publishedAt: String
}`;

interface ShareState {
  mode: GraphqlMode;
  input: string;
  schema: string;
}

function toFindings(validation: GraphqlValidation): FindingItem[] {
  const kind = validation.kind === 'schema' ? 'Schema' : 'Document';
  const summary: FindingItem = {
    id: 'summary',
    severity: validation.valid ? 'ok' : 'danger',
    title: validation.valid ? `${kind} is valid` : `${kind} is not valid`,
    detail: validation.summary,
  };
  const issues = validation.issues.map<FindingItem>((issue, index) => ({
    id: `issue-${index}`,
    severity: 'danger',
    title: issue.message,
    detail: issue.line === undefined ? 'No position available.' : `Line ${issue.line}, column ${issue.column}`,
  }));
  return [summary, ...issues];
}

export default function GraphqlTool() {
  const [mode, setMode] = useState<GraphqlMode>('format');
  const [input, setInput] = useState('');
  const [schema, setSchema] = useState('');
  const [output, setOutput] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [validation, setValidation] = useState<GraphqlValidation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const { isDragActive, dropHandlers } = useTextFileDrop(setInput);

  useEffect(() => {
    void readShareStateFromLocation<ShareState>().then((restored) => {
      if (!restored?.ok) return;
      setMode(restored.value.mode);
      setInput(restored.value.input);
      setSchema(restored.value.schema);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(() => {
    const id = (requestId.current += 1);

    if (input.trim() === '') {
      setOutput('');
      setNotes([]);
      setValidation(null);
      setError(null);
      return;
    }

    const stillCurrent = () => id === requestId.current;

    if (mode === 'validate') {
      void validateGraphql(input, schema).then((result) => {
        if (!stillCurrent()) return;
        setOutput('');
        if (result.ok) {
          setValidation(result.value);
          setNotes(result.value.notes);
          setError(null);
        } else {
          setValidation(null);
          setNotes([]);
          setError(result.error);
        }
      });
      return;
    }

    const run = mode === 'format' ? formatGraphql : minifyGraphql;
    void run(input).then((result) => {
      if (!stillCurrent()) return;
      setValidation(null);
      if (result.ok) {
        setOutput(result.value.text);
        setNotes(result.value.notes);
        setError(null);
      } else {
        setOutput('');
        setNotes([]);
        setError(result.error);
      }
    });
  }, [input, schema, mode]);

  const loadExample = () => {
    setInput(EXAMPLE_INPUT);
    if (mode === 'validate') setSchema(EXAMPLE_SCHEMA);
  };

  return (
    <div class="tool">
      <div class="tool-bar">
        <div class="seg" role="group" aria-label="Mode">
          {MODES.map((value) => (
            <button
              key={value}
              type="button"
              class="seg__btn"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              title={MODE_HINTS[value]}
            >
              {MODE_LABELS[value]}
            </button>
          ))}
        </div>

        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={() => ({ mode, input, schema })} describe="this GraphQL" />
        <button type="button" class="btn" onClick={loadExample} title="Load a small example">
          Load example
        </button>
        <button
          type="button"
          class="btn"
          onClick={() => {
            setInput('');
            setSchema('');
          }}
          disabled={input === '' && schema === ''}
          title="Clear the input"
        >
          Clear
        </button>
      </div>

      <div class="panes panes--split">
        <div class="field">
          <label class="field__label" for="gql-input">
            <span>GraphQL input</span>
          </label>
          <textarea
            id="gql-input"
            class={`textarea textarea--tall${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder="Paste a query, mutation, fragment or schema, or drop a .graphql file"
            value={input}
            aria-invalid={error !== null}
            onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
        </div>

        {mode === 'validate' ? (
          <div class="field">
            <label class="field__label" for="gql-schema">
              <span>Schema (optional)</span>
            </label>
            <textarea
              id="gql-schema"
              class="textarea textarea--tall"
              spellcheck={false}
              autocomplete="off"
              placeholder="Paste a schema (SDL) to check field and type names in your query"
              value={schema}
              onInput={(event) => setSchema((event.target as HTMLTextAreaElement).value)}
            />
            <p class="field__hint">
              Without a schema only syntax and name rules are checked, not whether fields exist.
            </p>
          </div>
        ) : (
          <OutputPane
            label={mode === 'format' ? 'Formatted GraphQL' : 'Minified GraphQL'}
            value={output}
            placeholder={mode === 'format' ? 'Formatted GraphQL appears here.' : 'Minified GraphQL appears here.'}
            tall
            describe={mode === 'format' ? 'the formatted GraphQL' : 'the minified GraphQL'}
            actions={<DownloadButton value={output} filename="query.graphql" mimeType="text/plain" describe="the GraphQL" />}
          />
        )}
      </div>

      <ErrorMessage message={error} />

      {validation && (
        <div class="result-card" aria-live="polite">
          <FindingList items={toFindings(validation)} />
        </div>
      )}

      {notes.length > 0 && (
        <ul class="field__hint" aria-label="Notes">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
