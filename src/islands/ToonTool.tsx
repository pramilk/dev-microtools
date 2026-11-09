import { useEffect, useRef, useState } from 'preact/hooks';
import {
  jsonToToon,
  toonToJson,
  DEFAULT_TOON_OPTIONS,
  TOON_DELIMITER_LABELS,
  type ToonConversion,
  type ToonDelimiter,
  type ToonDirection,
  type ToonIndent,
} from '../lib/tools/toon';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { OutputPane } from './shared/OutputPane';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { useTextFileDrop } from './shared/useTextFileDrop';

const DIRECTIONS: ToonDirection[] = ['json-to-toon', 'toon-to-json'];

const DIRECTION_LABELS: Record<ToonDirection, string> = {
  'json-to-toon': 'JSON → TOON',
  'toon-to-json': 'TOON → JSON',
};

const DELIMITERS: ToonDelimiter[] = [',', '\t', '|'];

/** Same values as the worked example in toon-converter.mdx, so the page and the button never drift apart. */
const EXAMPLE_JSON = `{
  "users": [
    { "id": 1, "name": "Alice", "role": "admin" },
    { "id": 2, "name": "Bob", "role": "user" },
    { "id": 3, "name": "Carol", "role": "user" }
  ],
  "tags": ["api", "beta"]
}`;

const EXAMPLE_TOON = `users[3]{id,name,role}:
  1,Alice,admin
  2,Bob,user
  3,Carol,user
tags[2]: api,beta`;

interface ShareState {
  direction: ToonDirection;
  input: string;
  delimiter: ToonDelimiter;
  indent: ToonIndent;
}

function formatPercent(value: number): string {
  return `${value > 0 ? '−' : value < 0 ? '+' : ''}${Math.abs(value)}%`;
}

export default function ToonTool() {
  const [direction, setDirection] = useState<ToonDirection>('json-to-toon');
  const [input, setInput] = useState('');
  const [delimiter, setDelimiter] = useState<ToonDelimiter>(DEFAULT_TOON_OPTIONS.delimiter);
  const [indent, setIndent] = useState<ToonIndent>(DEFAULT_TOON_OPTIONS.indent);
  const [conversion, setConversion] = useState<ToonConversion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const { isDragActive, dropHandlers } = useTextFileDrop(setInput);
  const toJson = direction === 'toon-to-json';

  useEffect(() => {
    void readShareStateFromLocation<ShareState>().then((restored) => {
      if (!restored?.ok) return;
      setDirection(restored.value.direction);
      setInput(restored.value.input);
      setDelimiter(restored.value.delimiter);
      setIndent(restored.value.indent);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(() => {
    const id = (requestId.current += 1);

    if (input.trim() === '') {
      setConversion(null);
      setError(null);
      return;
    }

    const run = toJson ? toonToJson(input, indent) : jsonToToon(input, { delimiter, indent });
    void run.then((result) => {
      // Ignore a stale response if the input or options changed again before this one resolved.
      if (id !== requestId.current) return;
      if (result.ok) {
        setConversion(result.value);
        setError(null);
      } else {
        setConversion(null);
        setError(result.error);
      }
    });
  }, [input, direction, delimiter, indent]);

  const output = conversion?.text ?? '';
  const comparison = conversion?.comparison ?? null;

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Conversion options">
        <div class="seg" role="group" aria-label="Direction">
          {DIRECTIONS.map((value) => (
            <button
              key={value}
              type="button"
              class="seg__btn"
              aria-pressed={direction === value}
              onClick={() => {
                if (value === direction) return;
                // Move the result across as the new input, so flipping direction round-trips the data.
                setInput(output);
                setDirection(value);
              }}
              title={value === 'json-to-toon' ? 'Convert JSON into compact TOON' : 'Convert TOON back into JSON'}
            >
              {DIRECTION_LABELS[value]}
            </button>
          ))}
        </div>

        {!toJson && (
          <label class="checkbox">
            <span class="field__hint">Delimiter</span>
            <select
              class="select"
              style="width:auto"
              value={delimiter}
              aria-label="Array delimiter"
              title="The separator between values in a row. Tab and pipe avoid quoting values that contain commas."
              onChange={(event) => setDelimiter((event.target as HTMLSelectElement).value as ToonDelimiter)}
            >
              {DELIMITERS.map((d) => (
                <option key={d} value={d}>
                  {TOON_DELIMITER_LABELS[d]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label class="checkbox">
          <span class="field__hint">Indent</span>
          <select
            class="select"
            style="width:auto"
            value={String(indent)}
            aria-label="Indent width"
            onChange={(event) => setIndent(Number((event.target as HTMLSelectElement).value) as ToonIndent)}
          >
            <option value="2">2 spaces</option>
            <option value="4">4 spaces</option>
          </select>
        </label>

        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={() => ({ direction, input, delimiter, indent })} describe="this conversion" />
        <button
          type="button"
          class="btn"
          onClick={() => setInput(toJson ? EXAMPLE_TOON : EXAMPLE_JSON)}
          title="Load a small example"
        >
          Load example
        </button>
        <button type="button" class="btn" onClick={() => setInput('')} disabled={input === ''} title="Clear the input">
          Clear
        </button>
      </div>

      <div class="panes panes--split">
        <div class="field">
          <label class="field__label" for="toon-input">
            <span>{toJson ? 'TOON input' : 'JSON input'}</span>
          </label>
          <textarea
            id="toon-input"
            class={`textarea textarea--tall${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder={toJson ? 'Paste TOON here, or drop a .toon file' : 'Paste JSON here, or drop a .json file'}
            value={input}
            aria-invalid={error !== null}
            onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
        </div>

        <OutputPane
          label={toJson ? 'JSON' : 'TOON'}
          value={output}
          placeholder={toJson ? 'JSON appears here.' : 'TOON appears here.'}
          tall
          describe={toJson ? 'the JSON' : 'the TOON'}
          actions={
            <DownloadButton
              value={output}
              filename={toJson ? 'data.json' : 'data.toon'}
              mimeType={toJson ? 'application/json' : 'text/plain'}
              describe={toJson ? 'the JSON' : 'the TOON'}
            />
          }
        />
      </div>

      <ErrorMessage message={error} />

      {comparison && (
        <div class="stats" aria-label="Size comparison" aria-live="polite">
          <span class="stats__item">
            Pretty JSON: <strong>{comparison.prettyJson.tokens.toLocaleString()}</strong> tokens
          </span>
          <span class="stats__item">
            Minified JSON: <strong>{comparison.minifiedJson.tokens.toLocaleString()}</strong> tokens
          </span>
          <span class="stats__item">
            TOON: <strong>{comparison.toon.tokens.toLocaleString()}</strong> tokens
          </span>
          <span class="stats__item" title="Estimated with the GPT-4o/o200k tokenizer heuristic; real counts vary by model.">
            Saving: <strong>{formatPercent(comparison.savedVsMinifiedPercent)}</strong> vs minified,{' '}
            <strong>{formatPercent(comparison.savedVsPrettyPercent)}</strong> vs pretty
          </span>
        </div>
      )}
    </div>
  );
}
