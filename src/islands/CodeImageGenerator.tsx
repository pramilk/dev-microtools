import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  buildCodeImage,
  svgDataUrl,
  downloadStem,
  CODE_LANGUAGES,
  CODE_LANGUAGE_LABELS,
  CODE_THEMES,
  THEME_IDS,
  CODE_BACKGROUNDS,
  BACKGROUND_IDS,
  DEFAULT_CODE_IMAGE_OPTIONS,
  PADDING_RANGE,
  FONT_SIZE_RANGE,
  type BackgroundId,
  type CodeImageOptions,
  type CodeLanguage,
  type ThemeId,
} from '../lib/tools/codeImage';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { DownloadButton } from './shared/DownloadButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng, supportsImageClipboard } from './shared/rasterizeSvg';
import { useTextFileDrop } from './shared/useTextFileDrop';

/** Same value as the worked example in code-image-generator.mdx, so the page and the button never drift apart. */
const EXAMPLE_CODE = `async function fetchUser(id) {
  const res = await fetch(\`/api/users/\${id}\`);
  if (!res.ok) throw new Error('Request failed');
  return res.json(); // parsed body
}`;

const EXAMPLE_TITLE = 'fetchUser.js';

const PNG_SCALES = [1, 2, 3] as const;
type PngScale = (typeof PNG_SCALES)[number];

interface ShareState {
  code: string;
  options: CodeImageOptions;
  scale: PngScale;
}

const isLanguage = (value: unknown): value is CodeLanguage => CODE_LANGUAGES.includes(value as CodeLanguage);
const isTheme = (value: unknown): value is ThemeId => THEME_IDS.includes(value as ThemeId);
const isBackground = (value: unknown): value is BackgroundId => BACKGROUND_IDS.includes(value as BackgroundId);

export default function CodeImageGenerator() {
  const [code, setCode] = useState('');
  const [options, setOptions] = useState<CodeImageOptions>(DEFAULT_CODE_IMAGE_OPTIONS);
  const [scale, setScale] = useState<PngScale>(2);
  const [exportError, setExportError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'png' | 'copy' | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { isDragActive, dropHandlers } = useTextFileDrop(setCode);

  const patch = (change: Partial<CodeImageOptions>) => setOptions((current) => ({ ...current, ...change }));

  useEffect(() => {
    void readShareStateFromLocation<ShareState>().then((restored) => {
      if (!restored?.ok) return;
      const state = restored.value;
      setCode(typeof state.code === 'string' ? state.code : '');
      // Never trust a decoded link blindly: fall back to defaults for any field that is not a known value.
      setOptions({
        ...DEFAULT_CODE_IMAGE_OPTIONS,
        ...state.options,
        language: isLanguage(state.options?.language) ? state.options.language : DEFAULT_CODE_IMAGE_OPTIONS.language,
        theme: isTheme(state.options?.theme) ? state.options.theme : DEFAULT_CODE_IMAGE_OPTIONS.theme,
        background: isBackground(state.options?.background) ? state.options.background : DEFAULT_CODE_IMAGE_OPTIONS.background,
      });
      if (PNG_SCALES.includes(state.scale)) setScale(state.scale);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    },
    []
  );

  const built = useMemo(() => (code.trim() === '' ? null : buildCodeImage(code, options)), [code, options]);
  const image = built?.ok ? built.value : null;
  const buildError = built && !built.ok ? built.error : null;
  const stem = downloadStem(options.title);

  const downloadPng = async () => {
    if (!image) return;
    setExportError(null);
    setBusy('png');
    try {
      const blob = await rasterizeSvgToPng(image.svg, image.width, image.height, { scale, subject: 'code image' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `${stem}.png`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Could not export the PNG.');
    } finally {
      setBusy(null);
    }
  };

  const copyImage = async () => {
    if (!image) return;
    setExportError(null);
    setBusy('copy');
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    try {
      const blob = await rasterizeSvgToPng(image.svg, image.width, image.height, { scale, subject: 'code image' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    } finally {
      setBusy(null);
    }
    copyTimer.current = setTimeout(() => setCopyState('idle'), 1600);
  };

  const loadExample = () => {
    setCode(EXAMPLE_CODE);
    patch({ language: 'javascript', title: EXAMPLE_TITLE });
  };

  return (
    <div class="tool">
      <div class="tool-bar">
        <span class="field__hint">Turn a code snippet into a shareable image</span>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={() => ({ code, options, scale })} describe="this snippet" />
        <button type="button" class="btn" onClick={loadExample} title="Load a small example">
          Load example
        </button>
        <button
          type="button"
          class="btn"
          onClick={() => {
            setCode('');
            setExportError(null);
          }}
          disabled={code === ''}
          title="Clear the code"
        >
          Clear
        </button>
      </div>

      <div class="panes panes--split">
        <div class="field">
          <label class="field__label" for="cig-code">
            <span>Code</span>
          </label>
          <textarea
            id="cig-code"
            class={`textarea textarea--tall${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder="Paste or type code here, or drop a file"
            value={code}
            aria-invalid={buildError !== null}
            onInput={(event) => setCode((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
        </div>

        <div class="field">
          <div class="field__label">
            <span>Preview</span>
            {image && (
              <span class="field__hint tnum">
                {image.width} × {image.height}px
              </span>
            )}
          </div>
          <div class="cig-preview" aria-live="polite">
            {image ? (
              <img src={svgDataUrl(image.svg)} width={image.width} height={image.height} alt="Rendered code snippet" />
            ) : (
              <p class="field__hint">Your image appears here.</p>
            )}
          </div>
        </div>
      </div>

      <ErrorMessage message={buildError} />

      <div class="cig-options" role="group" aria-label="Image options">
        <label class="field">
          <span class="field__label">
            <span>Language</span>
          </span>
          <select
            class="select"
            value={options.language}
            onChange={(event) => patch({ language: (event.target as HTMLSelectElement).value as CodeLanguage })}
          >
            {CODE_LANGUAGES.map((id) => (
              <option key={id} value={id}>
                {CODE_LANGUAGE_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span class="field__label">
            <span>Theme</span>
          </span>
          <select
            class="select"
            value={options.theme}
            onChange={(event) => patch({ theme: (event.target as HTMLSelectElement).value as ThemeId })}
          >
            {THEME_IDS.map((id) => (
              <option key={id} value={id}>
                {CODE_THEMES[id].label}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span class="field__label">
            <span>Background</span>
          </span>
          <select
            class="select"
            value={options.background}
            onChange={(event) => patch({ background: (event.target as HTMLSelectElement).value as BackgroundId })}
          >
            {BACKGROUND_IDS.map((id) => (
              <option key={id} value={id}>
                {CODE_BACKGROUNDS[id].label}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span class="field__label">
            <span>File name (optional)</span>
          </span>
          <input
            type="text"
            class="input"
            value={options.title}
            maxLength={80}
            placeholder="app.js"
            title="Shown in the window bar, and used to name the downloaded file"
            onInput={(event) => patch({ title: (event.target as HTMLInputElement).value })}
          />
        </label>
        <label class="field">
          <span class="field__label">
            <span>Padding</span>
            <span class="field__hint tnum">{options.padding}px</span>
          </span>
          <input
            type="range"
            min={PADDING_RANGE.min}
            max={PADDING_RANGE.max}
            step={8}
            value={options.padding}
            style="width:100%"
            aria-label="Padding"
            onInput={(event) => patch({ padding: Number((event.target as HTMLInputElement).value) })}
          />
        </label>
        <label class="field">
          <span class="field__label">
            <span>Font size</span>
            <span class="field__hint tnum">{options.fontSize}px</span>
          </span>
          <input
            type="range"
            min={FONT_SIZE_RANGE.min}
            max={FONT_SIZE_RANGE.max}
            value={options.fontSize}
            style="width:100%"
            aria-label="Font size"
            onInput={(event) => patch({ fontSize: Number((event.target as HTMLInputElement).value) })}
          />
        </label>
        <label class="checkbox">
          <input
            type="checkbox"
            checked={options.windowChrome}
            onChange={(event) => patch({ windowChrome: (event.target as HTMLInputElement).checked })}
          />
          Window bar
        </label>
        <label class="checkbox">
          <input
            type="checkbox"
            checked={options.lineNumbers}
            onChange={(event) => patch({ lineNumbers: (event.target as HTMLInputElement).checked })}
          />
          Line numbers
        </label>
      </div>

      <div class="tool-bar" role="group" aria-label="Export">
        <label class="checkbox">
          <span class="field__hint">PNG size</span>
          <select
            class="select"
            style="width:auto"
            value={String(scale)}
            aria-label="PNG size"
            title="Pixel density of the PNG. 2× is sharp on high-DPI screens; 1× is the smallest file."
            onChange={(event) => setScale(Number((event.target as HTMLSelectElement).value) as PngScale)}
          >
            {PNG_SCALES.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
        <span class="tool-bar__spacer" />
        <button
          type="button"
          class="btn"
          onClick={() => void downloadPng()}
          disabled={!image || busy !== null}
          title="Download the image as a PNG"
        >
          <span aria-hidden="true">⭳</span> {busy === 'png' ? 'Preparing…' : 'Download PNG'}
        </button>
        <DownloadButton
          value={image?.svg ?? ''}
          filename={`${stem}.svg`}
          mimeType="image/svg+xml"
          label="Download SVG"
          describe="the SVG image"
        />
        {supportsImageClipboard() && (
          <button
            type="button"
            class={`btn${copyState === 'copied' ? ' btn--copied' : ''}`}
            onClick={() => void copyImage()}
            disabled={!image || busy !== null}
            title="Copy the image to your clipboard"
          >
            <span aria-hidden="true">{copyState === 'copied' ? '✓' : '⧉'}</span>{' '}
            {copyState === 'idle' ? 'Copy image' : copyState === 'copied' ? 'Copied' : 'Copy failed'}
          </button>
        )}
      </div>

      <ErrorMessage message={exportError} />

      <style>{`
        .cig-preview {
          /* Reserve the space so the preview appearing never shifts the page (CLS). */
          min-height: 18rem;
          border: 1px solid var(--border);
          border-radius: var(--radius);
          background: var(--surface);
          padding: var(--space-3);
          overflow: auto;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .cig-preview img { max-width: 100%; height: auto; }
        .cig-options {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
          gap: var(--space-3);
          align-items: end;
        }
      `}</style>
    </div>
  );
}
