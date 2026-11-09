import { useEffect, useRef, useState } from 'preact/hooks';
import { decodeAsn1Input, formatBlock, type Asn1Block } from '../lib/tools/asn1Decode';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { useTextFileDrop } from './shared/useTextFileDrop';

/** Same value as the worked example in asn1-decoder.mdx, so the page and the button never drift apart. */
const EXAMPLE_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfVClMwl+Akw58wS5ghiJoGHIg098
gcHiALh/8hdXM5E9DF+lUcpa8jiZFnifOT7YZY3w7O9maTo9Y6CE+B+CnQ==
-----END PUBLIC KEY-----`;

/** Rows drawn per block before "Show all": a large certificate chain can have thousands. */
const INITIAL_ROWS = 400;

interface ShareState {
  input: string;
  showOffsets: boolean;
}

const CERT_DECODER_NAME = 'X.509 Certificate Decoder';

/** Summary lines name the X.509 decoder; turn that name into a real link to it. */
function SummaryLine({ line }: { line: string }) {
  const at = line.indexOf(CERT_DECODER_NAME);
  if (at === -1) return <>{line}</>;
  return (
    <>
      {line.slice(0, at)}
      <a href="/x509-certificate-decoder/">{CERT_DECODER_NAME}</a>
      {line.slice(at + CERT_DECODER_NAME.length)}
    </>
  );
}

export default function Asn1Decoder() {
  const [input, setInput] = useState('');
  const [showOffsets, setShowOffsets] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [blocks, setBlocks] = useState<Asn1Block[]>([]);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const { isDragActive, dropHandlers } = useTextFileDrop(setInput);

  useEffect(() => {
    void readShareStateFromLocation<ShareState>().then((restored) => {
      if (!restored?.ok) return;
      setInput(typeof restored.value.input === 'string' ? restored.value.input : '');
      setShowOffsets(restored.value.showOffsets === true);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(() => {
    const id = (requestId.current += 1);
    setShowAll(false);

    if (input.trim() === '') {
      setBlocks([]);
      setError(null);
      return;
    }

    void decodeAsn1Input(input).then((result) => {
      // Ignore a stale response if the input changed again before this one resolved.
      if (id !== requestId.current) return;
      if (result.ok) {
        setBlocks(result.value);
        setError(null);
      } else {
        setBlocks([]);
        setError(result.error);
      }
    });
  }, [input]);

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Decoder options">
        <label class="checkbox" title="Show each element's byte offset, and its header + content length in bytes">
          <input type="checkbox" checked={showOffsets} onChange={(e) => setShowOffsets((e.target as HTMLInputElement).checked)} />
          Show offsets &amp; lengths
        </label>

        <span class="tool-bar__spacer" />
        {/* Share link is fine here: private keys are refused outright, so the input is public data (keys, certificates). */}
        <ShareLinkButton getState={() => ({ input, showOffsets })} describe="this decode" />
        <button type="button" class="btn" onClick={() => setInput(EXAMPLE_PEM)} title="Load a small example">
          Load example
        </button>
        <button type="button" class="btn" onClick={() => setInput('')} disabled={input === ''} title="Clear the input">
          Clear
        </button>
      </div>

      <div class="field">
        <label class="field__label" for="asn1-input">
          <span>PEM, base64 or hex</span>
        </label>
        <textarea
          id="asn1-input"
          class={`textarea textarea--tall${isDragActive ? ' textarea--drag-active' : ''}`}
          spellcheck={false}
          autocomplete="off"
          placeholder="Paste -----BEGIN …----- text, or the base64 or hex of a DER structure. Never a private key."
          value={input}
          aria-invalid={error !== null}
          onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
          {...dropHandlers}
        />
        <p class="field__hint">Decoded in your browser. Private keys are refused, so a mistaken paste is never processed.</p>
      </div>

      <ErrorMessage message={error} />

      {blocks.map((block, blockIndex) => {
        const rows = showAll ? block.rows : block.rows.slice(0, INITIAL_ROWS);
        const hidden = block.rows.length - rows.length;
        return (
          <section class="result-card" key={blockIndex} aria-label={`${block.label} block ${blockIndex + 1}`}>
            <div class="tool-bar">
              <h3 class="result-card__title">
                {block.label} · {block.byteLength.toLocaleString()} bytes
              </h3>
              <span class="tool-bar__spacer" />
              <CopyButton value={formatBlock(block, showOffsets)} label="Copy tree" describe="the ASN.1 tree" />
            </div>

            {block.summary.length > 0 && (
              <ul class="a1-summary">
                {block.summary.map((line) => (
                  <li key={line}>
                    <SummaryLine line={line} />
                  </li>
                ))}
              </ul>
            )}

            <ol class="a1-tree" aria-label="ASN.1 tree">
              {rows.map((row, index) => (
                <li key={index} class="a1-row" style={`padding-inline-start:${row.depth * 1.25}rem`}>
                  {showOffsets && (
                    <span class="a1-offset">
                      {row.offset} · {row.headerLength}+{row.contentLength}
                    </span>
                  )}
                  <span class="a1-type">{row.type}</span>
                  {row.constructed && <span class="a1-meta"> ({row.childCount} elem)</span>}
                  {row.value && <span class="a1-value"> {row.value}</span>}
                </li>
              ))}
            </ol>

            {hidden > 0 && (
              <button type="button" class="btn" onClick={() => setShowAll(true)}>
                Show all {block.rows.length.toLocaleString()} rows ({hidden.toLocaleString()} more)
              </button>
            )}
            {block.truncated && (
              <p class="field__hint" role="status">
                This structure is too large to show in full, so the tree stops early.
              </p>
            )}
          </section>
        );
      })}

      <style>{`
        .a1-summary { margin: 0; padding-inline-start: 1.1rem; font-size: var(--text-sm); display: flex; flex-direction: column; gap: var(--space-1); overflow-wrap: anywhere; }
        .a1-tree { list-style: none; margin: 0; padding: var(--space-3); background: var(--surface-2); border-radius: var(--radius); font-family: var(--font-mono); font-size: var(--text-sm); overflow-x: auto; }
        .a1-row { white-space: nowrap; line-height: 1.7; }
        .a1-type { font-weight: 600; }
        .a1-meta { color: var(--text-subtle); }
        .a1-value { color: var(--accent); }
        .a1-offset { display: inline-block; min-width: 7.5rem; color: var(--text-subtle); font-variant-numeric: tabular-nums; margin-inline-end: var(--space-3); }
      `}</style>
    </div>
  );
}
