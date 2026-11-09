import { useMemo, useRef, useState, useEffect, useLayoutEffect } from 'preact/hooks';
import { svgIntrinsicSize } from '../../lib/tools/svgSize';
import { CopyButton } from './CopyButton';
import { DownloadButton } from './DownloadButton';
import { ErrorMessage } from './ErrorMessage';
import { downloadUrl } from './downloadUrl';
import { printHtmlAsPdf } from './printHtmlAsPdf';
import { rasterizeSvgToPng, supportsImageClipboard } from './rasterizeSvg';

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;
const ZOOM_STEP = 0.25;
/** Rasterised above the on-screen size so a PNG stays crisp though the source is vector. */
const PNG_EXPORT_SCALE = 2;

const clampZoom = (value: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
const roundZoom = (value: number): number => Math.round(value * 100) / 100;

interface Props {
  /** Rendered SVG markup. Empty string shows the placeholder. */
  svg: string;
  busy?: boolean;
  /** Shown in the viewer when there is no SVG yet. */
  placeholder: string;
  /** Accessible name for the rendered diagram, e.g. "Rendered graph preview". */
  label: string;
  /** Base name for downloads, without extension. */
  filenameStem: string;
  /** Noun used in tooltips and error messages, e.g. "graph" or "diagram". */
  subject?: string;
  /** Raw source offered as a download next to the image exports (e.g. the .dot file). */
  source?: { value: string; filename: string; label: string; describe: string };
}

/**
 * Zoom / pan / fullscreen viewer for an SVG, plus the standard export row (copy SVG, download
 * SVG / PNG / PDF, copy image). Shared by the Graphviz and SQL-to-ER tools; takes only SVG
 * markup, so it knows nothing about how the diagram was produced.
 */
export function DiagramViewer({ svg, busy = false, placeholder, label, filenameStem, subject = 'diagram', source }: Props) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [imageCopy, setImageCopy] = useState<'idle' | 'copied' | 'failed'>('idle');

  const viewerRef = useRef<HTMLDivElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef<{ startX: number; startY: number; startPan: { x: number; y: number } } | null>(null);

  useEffect(() => {
    const handler = () => setIsFullscreen(document.fullscreenElement === viewerRef.current);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    },
    []
  );

  // A new diagram should open at a sensible view, not inherit the previous one's pan offset.
  // A layout effect, not a passive one: it must finish with the commit that first shows the
  // diagram, or a quick zoom click could be overwritten by this reset landing a frame later.
  const hadSvg = useRef(false);
  useLayoutEffect(() => {
    if (!svg) {
      hadSvg.current = false;
      return;
    }
    if (!hadSvg.current) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      hadSvg.current = true;
    }
  }, [svg]);

  const size = useMemo(() => (svg ? svgIntrinsicSize(svg) : null), [svg]);

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };
  const viewAtDefault = zoom === 1 && pan.x === 0 && pan.y === 0;

  const handleWheel = (event: WheelEvent) => {
    if (!svg) return;
    event.preventDefault();
    setZoom((z) => clampZoom(roundZoom(z + (event.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP))));
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (!svg) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startY: event.clientY, startPan: pan };
  };
  const handlePointerMove = (event: PointerEvent) => {
    if (!drag.current) return;
    const { startX, startY, startPan } = drag.current;
    setPan({ x: startPan.x + (event.clientX - startX), y: startPan.y + (event.clientY - startY) });
  };
  const handlePointerUp = () => {
    drag.current = null;
  };

  const fullscreenSupported = typeof document !== 'undefined' && document.fullscreenEnabled;
  const toggleFullscreen = () => {
    if (!viewerRef.current) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void viewerRef.current.requestFullscreen();
  };

  const rasterize = () => {
    const { width, height } = svgIntrinsicSize(svg);
    return rasterizeSvgToPng(svg, width, height, { scale: PNG_EXPORT_SCALE, subject });
  };

  const handleDownloadPng = async () => {
    if (!svg) return;
    setExportError(null);
    try {
      const blob = await rasterize();
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `${filenameStem}.png`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : `Could not export a PNG from this ${subject}.`);
    }
  };

  const handleDownloadPdf = () => {
    if (!svg) return;
    setExportError(null);
    try {
      const { width, height } = svgIntrinsicSize(svg);
      printHtmlAsPdf(`<!doctype html><html><head><meta charset="utf-8"><title>${filenameStem}</title><style>
        @page { size: ${Math.max(1, Math.round(width))}px ${Math.max(1, Math.round(height))}px; margin: 0; }
        html, body { margin: 0; padding: 0; background: #fff; }
        svg { display: block; width: ${width}px; height: ${height}px; }
      </style></head><body>${svg}</body></html>`);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Could not open the print dialog for a PDF export.');
    }
  };

  const handleCopyImage = async () => {
    if (!svg) return;
    setExportError(null);
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    try {
      const blob = await rasterize();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setImageCopy('copied');
    } catch {
      setImageCopy('failed');
    }
    copyTimer.current = setTimeout(() => setImageCopy('idle'), 1600);
  };

  return (
    <div class="field">
      <div class="field__label">
        <span>Preview{busy ? ' — rendering…' : ''}</span>
        <span class="tool-bar__group">
          <button
            type="button"
            class="btn"
            onClick={() => setZoom((z) => clampZoom(roundZoom(z - ZOOM_STEP)))}
            disabled={!svg || zoom <= ZOOM_MIN}
            title="Zoom out"
          >
            <span aria-hidden="true">−</span>
          </button>
          <span class="field__hint tnum" style="min-width:3.5ch;text-align:center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            class="btn"
            onClick={() => setZoom((z) => clampZoom(roundZoom(z + ZOOM_STEP)))}
            disabled={!svg || zoom >= ZOOM_MAX}
            title="Zoom in"
          >
            <span aria-hidden="true">+</span>
          </button>
          <button type="button" class="btn" onClick={resetView} disabled={!svg || viewAtDefault} title="Reset zoom and position">
            Reset
          </button>
          {fullscreenSupported && (
            <button
              type="button"
              class="btn"
              onClick={toggleFullscreen}
              disabled={!svg}
              title={isFullscreen ? 'Exit the fullscreen viewer' : `Open a fullscreen viewer for this ${subject}`}
            >
              {isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            </button>
          )}
        </span>
      </div>

      <div
        ref={viewerRef}
        class={`diagram-viewer${svg ? '' : ' diagram-viewer--empty'}`}
        aria-live="polite"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDblClick={resetView}
      >
        {svg && size ? (
          <div
            class="diagram-viewer__canvas"
            role="img"
            aria-label={label}
            style={`width:${size.width}px;height:${size.height}px;transform: translate(${pan.x}px, ${pan.y}px) scale(${zoom})`}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <p class="field__hint">{busy ? 'Rendering…' : placeholder}</p>
        )}
      </div>
      {svg && <span class="field__hint">Scroll to zoom, drag to pan, double-click to reset.</span>}

      <div class="tool-bar">
        <CopyButton value={svg} label="Copy SVG" describe={`the ${subject}'s SVG markup`} />
        <DownloadButton value={svg} filename={`${filenameStem}.svg`} mimeType="image/svg+xml" label="Download SVG" describe={`the ${subject}`} />
        <button type="button" class="btn" onClick={() => void handleDownloadPng()} disabled={!svg} title="Save as a PNG image">
          <span aria-hidden="true">⭳</span> Download PNG
        </button>
        <button
          type="button"
          class="btn"
          onClick={handleDownloadPdf}
          disabled={!svg}
          title="Opens your browser's print dialog — choose “Save as PDF” as the destination"
        >
          <span aria-hidden="true">⭳</span> Download PDF
        </button>
        {source && (
          <DownloadButton value={source.value} filename={source.filename} mimeType="text/plain" label={source.label} describe={source.describe} />
        )}
        {supportsImageClipboard() && (
          <button
            type="button"
            class={`btn${imageCopy === 'copied' ? ' btn--copied' : ''}`}
            onClick={() => void handleCopyImage()}
            disabled={!svg}
            title={`Copy the rendered ${subject} image to your clipboard`}
          >
            <span aria-hidden="true">{imageCopy === 'copied' ? '✓' : '⧉'}</span>{' '}
            {imageCopy === 'idle' ? 'Copy image' : imageCopy === 'copied' ? 'Copied' : 'Copy failed'}
          </button>
        )}
      </div>
      <ErrorMessage message={exportError} />

      <style>{`
        .diagram-viewer {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          height: 32rem;
          border: 1px solid var(--border);
          border-radius: var(--radius-lg);
          background: var(--paper);
          overflow: hidden;
          cursor: grab;
          touch-action: none;
        }
        .diagram-viewer:active { cursor: grabbing; }
        /* No diagram yet: use the normal surface so the muted hint text keeps its contrast in dark mode. */
        .diagram-viewer--empty { background: var(--surface); cursor: default; }
        .diagram-viewer .field__hint { color: var(--text-muted); padding: var(--space-4); text-align: center; }
        .diagram-viewer:fullscreen { height: 100%; width: 100%; }
        .diagram-viewer__canvas { flex-shrink: 0; transform-origin: center center; }
        .diagram-viewer__canvas svg { display: block; width: 100%; height: 100%; max-width: none !important; }
      `}</style>
    </div>
  );
}
