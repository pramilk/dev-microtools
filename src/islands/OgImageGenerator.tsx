import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  buildOgImage,
  buildMetaTags,
  ogFilenameStem,
  sizeById,
  DEFAULT_OG_OPTIONS,
  OG_EXAMPLE,
  OG_SIZES,
  OG_THEMES,
  OG_FONTS,
  OG_PATTERNS,
  MAX_TITLE_LENGTH,
  MAX_SUBTITLE_LENGTH,
  MAX_SHORT_LENGTH,
  isOgSize,
  isOgTheme,
  isOgFont,
  isOgAlign,
  isOgPattern,
  type OgImageOptions,
  type TextMeasure,
} from '../lib/tools/ogImage';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng, supportsImageClipboard } from './shared/rasterizeSvg';

/** Real browser text metrics when a canvas is available (so wrapping matches what the PNG
 *  will actually draw), otherwise null and the logic layer falls back to its estimate. */
function canvasMeasure(stack: string): TextMeasure | null {
  if (typeof document === 'undefined') return null;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = document.createElement('canvas').getContext('2d');
  } catch {
    return null;
  }
  if (!context) return null;
  const ctx = context;
  return (text, fontSize, bold) => {
    ctx.font = `${bold ? 700 : 400} ${fontSize}px ${stack}`;
    return ctx.measureText(text).width;
  };
}

const restoreOptions = (value: Partial<OgImageOptions>): OgImageOptions => ({
  ...DEFAULT_OG_OPTIONS,
  size: isOgSize(value.size) ? value.size : DEFAULT_OG_OPTIONS.size,
  theme: isOgTheme(value.theme) ? value.theme : DEFAULT_OG_OPTIONS.theme,
  font: isOgFont(value.font) ? value.font : DEFAULT_OG_OPTIONS.font,
  align: isOgAlign(value.align) ? value.align : DEFAULT_OG_OPTIONS.align,
  pattern: isOgPattern(value.pattern) ? value.pattern : DEFAULT_OG_OPTIONS.pattern,
  title: typeof value.title === 'string' ? value.title.slice(0, MAX_TITLE_LENGTH) : '',
  subtitle: typeof value.subtitle === 'string' ? value.subtitle.slice(0, MAX_SUBTITLE_LENGTH) : '',
  badge: typeof value.badge === 'string' ? value.badge.slice(0, MAX_SHORT_LENGTH) : '',
  brand: typeof value.brand === 'string' ? value.brand.slice(0, MAX_SHORT_LENGTH) : '',
  url: typeof value.url === 'string' ? value.url.slice(0, MAX_SHORT_LENGTH) : '',
});

export default function OgImageGenerator() {
  const [options, setOptions] = useState<OgImageOptions>(DEFAULT_OG_OPTIONS);
  const [exportError, setExportError] = useState<string | null>(null);
  const [imageCopy, setImageCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const patch = (change: Partial<OgImageOptions>) => setOptions((current) => ({ ...current, ...change }));

  useEffect(() => {
    void readShareStateFromLocation<Partial<OgImageOptions>>().then((restored) => {
      if (!restored?.ok) return;
      setOptions(restoreOptions(restored.value));
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    },
    []
  );

  const stack = (OG_FONTS.find((font) => font.id === options.font) ?? OG_FONTS[0]!).stack;
  const built = useMemo(
    () => (options.title.trim() === '' ? null : buildOgImage(options, canvasMeasure(stack) ?? undefined)),
    [options, stack]
  );
  const image = built?.ok ? built.value : null;
  const buildError = built && !built.ok ? built.error : null;
  const size = sizeById(options.size) ?? OG_SIZES[0]!;
  const metaTags = options.title.trim() === '' ? '' : buildMetaTags(options);
  const stem = ogFilenameStem(options.title);

  const handleDownloadPng = async () => {
    if (!image) return;
    setExportError(null);
    setBusy(true);
    try {
      const blob = await rasterizeSvgToPng(image.svg, image.width, image.height, { subject: 'card' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `${stem}.png`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Could not export a PNG from this card.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyImage = async () => {
    if (!image) return;
    setExportError(null);
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    try {
      const blob = await rasterizeSvgToPng(image.svg, image.width, image.height, { subject: 'card' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setImageCopy('copied');
    } catch {
      setImageCopy('failed');
    }
    copyTimer.current = setTimeout(() => setImageCopy('idle'), 1600);
  };

  const text = (key: 'title' | 'subtitle' | 'badge' | 'brand' | 'url', max: number) => ({
    value: options[key],
    maxLength: max,
    onInput: (event: Event) => patch({ [key]: (event.target as HTMLInputElement | HTMLTextAreaElement).value }),
  });

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Example and sharing">
        <button type="button" class="btn" onClick={() => setOptions(OG_EXAMPLE)} title="Fill the card with a sample blog-post title">
          Load example
        </button>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={() => options} describe="this card" />
        <button
          type="button"
          class="btn"
          onClick={() => setOptions(DEFAULT_OG_OPTIONS)}
          disabled={JSON.stringify(options) === JSON.stringify(DEFAULT_OG_OPTIONS)}
          title="Reset every field and setting"
        >
          Clear
        </button>
      </div>

      <div class="panes og-panes">
        <div class="og-form">
          <div class="field">
            <label class="field__label" for="og-title">
              <span>Title</span>
              <span class="field__hint tnum">
                {options.title.length}/{MAX_TITLE_LENGTH}
              </span>
            </label>
            <textarea
              id="og-title"
              class="textarea textarea--short"
              rows={2}
              placeholder="The headline people see in the link preview"
              aria-invalid={buildError !== null}
              {...text('title', MAX_TITLE_LENGTH)}
            />
          </div>

          <div class="field">
            <label class="field__label" for="og-subtitle">
              <span>Subtitle (optional)</span>
            </label>
            <textarea
              id="og-subtitle"
              class="textarea textarea--short"
              rows={2}
              placeholder="One line of supporting detail"
              {...text('subtitle', MAX_SUBTITLE_LENGTH)}
            />
          </div>

          <div class="og-grid">
            <div class="field">
              <label class="field__label" for="og-badge">
                <span>Badge</span>
              </label>
              <input id="og-badge" class="input" type="text" placeholder="Blog" {...text('badge', MAX_SHORT_LENGTH)} />
            </div>
            <div class="field">
              <label class="field__label" for="og-brand">
                <span>Brand / site name</span>
              </label>
              <input id="og-brand" class="input" type="text" placeholder="Acme Blog" {...text('brand', MAX_SHORT_LENGTH)} />
            </div>
            <div class="field">
              <label class="field__label" for="og-url">
                <span>URL or handle</span>
              </label>
              <input id="og-url" class="input" type="text" placeholder="acme.dev" {...text('url', MAX_SHORT_LENGTH)} />
            </div>
          </div>

          <div class="og-grid">
            <div class="field">
              <label class="field__label" for="og-size">
                <span>Size</span>
              </label>
              <select
                id="og-size"
                class="select"
                value={options.size}
                title={size.note}
                onChange={(event) => patch({ size: (event.target as HTMLSelectElement).value })}
              >
                {OG_SIZES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div class="field">
              <label class="field__label" for="og-theme">
                <span>Colours</span>
              </label>
              <select
                id="og-theme"
                class="select"
                value={options.theme}
                title="Background gradient and text colours — every theme meets WCAG AA contrast"
                onChange={(event) => patch({ theme: (event.target as HTMLSelectElement).value })}
              >
                {OG_THEMES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div class="field">
              <label class="field__label" for="og-font">
                <span>Font</span>
              </label>
              <select
                id="og-font"
                class="select"
                value={options.font}
                title="System font stacks only, so the PNG matches the preview exactly"
                onChange={(event) => patch({ font: (event.target as HTMLSelectElement).value as OgImageOptions['font'] })}
              >
                {OG_FONTS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div class="field">
              <label class="field__label" for="og-align">
                <span>Alignment</span>
              </label>
              <select
                id="og-align"
                class="select"
                value={options.align}
                onChange={(event) => patch({ align: (event.target as HTMLSelectElement).value as OgImageOptions['align'] })}
              >
                <option value="left">Left</option>
                <option value="center">Centred</option>
              </select>
            </div>
            <div class="field">
              <label class="field__label" for="og-pattern">
                <span>Pattern</span>
              </label>
              <select
                id="og-pattern"
                class="select"
                value={options.pattern}
                onChange={(event) => patch({ pattern: (event.target as HTMLSelectElement).value as OgImageOptions['pattern'] })}
              >
                {OG_PATTERNS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div class="field">
          <div class="field__label">
            <span>Preview</span>
            <span class="field__hint tnum">
              {size.width}×{size.height}
            </span>
          </div>
          <div class="og-preview" style={`aspect-ratio:${size.width} / ${size.height}`} aria-live="polite">
            {image ? (
              <div class="og-preview__image" role="img" aria-label="Rendered social card preview" dangerouslySetInnerHTML={{ __html: image.svg }} />
            ) : (
              <p class="field__hint">Enter a title to see your card.</p>
            )}
          </div>
          {image?.truncated && (
            <p class="msg msg--warning">The text is too long to fit and was shortened with “…”. Shorten the title or subtitle for a cleaner card.</p>
          )}

          <div class="tool-bar">
            <button
              type="button"
              class="btn btn--primary"
              onClick={() => void handleDownloadPng()}
              disabled={!image || busy}
              title={`Save a ${size.width}×${size.height} PNG`}
            >
              <span aria-hidden="true">⭳</span> {busy ? 'Exporting…' : 'Download PNG'}
            </button>
            <DownloadButton
              value={image?.svg ?? ''}
              filename={`${stem}.svg`}
              mimeType="image/svg+xml"
              label="Download SVG"
              describe="the card as SVG"
            />
            {supportsImageClipboard() && (
              <button
                type="button"
                class={`btn${imageCopy === 'copied' ? ' btn--copied' : ''}`}
                onClick={() => void handleCopyImage()}
                disabled={!image}
                title="Copy the card image to your clipboard"
              >
                <span aria-hidden="true">{imageCopy === 'copied' ? '✓' : '⧉'}</span>{' '}
                {imageCopy === 'idle' ? 'Copy image' : imageCopy === 'copied' ? 'Copied' : 'Copy failed'}
              </button>
            )}
            <CopyButton value={metaTags} label="Copy meta tags" describe="the og:image meta tags" />
          </div>
          <span class="field__hint">
            The meta tags use a placeholder image URL — upload the PNG to your site, then replace it with the real address.
          </span>
        </div>
      </div>

      <ErrorMessage message={buildError ?? exportError} />

      <style>{`
        @media (min-width: 62rem) {
          .og-panes { grid-template-columns: 1fr 1.2fr; }
        }
        .og-form { display: flex; flex-direction: column; gap: var(--space-4); }
        .og-grid { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); }
        .og-preview {
          width: 100%;
          border: 1px solid var(--border);
          border-radius: var(--radius-lg);
          background: var(--surface-2);
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .og-preview__image { width: 100%; height: 100%; }
        .og-preview__image svg { display: block; width: 100%; height: 100%; }
      `}</style>
    </div>
  );
}
