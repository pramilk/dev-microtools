import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { BBox } from '../../lib/tools/geoGeometry';
import {
  type FeatureShapes,
  type MapView,
  clientToMap,
  exportMapSvg,
  featureMarkup,
  fitView,
  graticulePath,
  landPath,
  panView,
  unitsPerPixel,
  unproject,
  withAspect,
  zoomView,
} from '../../lib/tools/geoMap';
import { messageFrom } from '../../lib/tools/result';
import { ErrorMessage } from './ErrorMessage';
import { downloadUrl } from './downloadUrl';
import { rasterizeSvgToPng } from './rasterizeSvg';

const ZOOM_STEP = 1.5;
const WHEEL_STEP = 1.25;
const DRAG_THRESHOLD_PX = 3;
const DEFAULT_ASPECT = 1.6;
const EXPORT_WIDTH = 1600;
/** Below this view width (degrees) the 1:110m coastline is too coarse to be useful, and misleading. */
const LAND_MIN_VIEW_WIDTH = 1;

/** The world outline is ~55 KB, so it loads only once a map is actually on screen, and only once. */
let landPromise: Promise<string> | null = null;
const loadLand = (): Promise<string> =>
  (landPromise ??= import('../../lib/tools/data/worldLand110m').then((m) => landPath(m.WORLD_LAND)));

interface Props {
  shapes: readonly FeatureShapes[];
  /** Extent of the data — the initial view and what "Fit" returns to. Null shows the world. */
  bbox: BBox | null;
  /** Index of the highlighted feature, or null. */
  selected: number | null;
  onSelect?: (index: number | null) => void;
  /** Called with [lon, lat] when the map is clicked (not dragged), e.g. to add a point there. */
  onPick?: (lonLat: [number, number]) => void;
  /** Footer text shown while the cursor is off the map. */
  hint?: string;
  /**
   * When set, point features can be dragged: called with the feature index and the new
   * [lon, lat] on every move. Dragging anything else still pans.
   */
  onPointDrag?: (index: number, lonLat: [number, number]) => void;
  /** Bumping `seq` zooms the map to `bbox` (e.g. "zoom to this feature"). */
  zoomTo?: { bbox: BBox; seq: number } | null;
  /** Accessible name for the drawing. */
  label: string;
  /** Shown over the map when there are no shapes. */
  placeholder: string;
  filenameStem: string;
}

/**
 * An SVG slippy map without tiles: features drawn over a graticule and a coarse world outline,
 * all generated locally, so no request ever reveals where the user's data is. Pan and zoom
 * only change the viewBox; the (possibly large) feature markup is built once per dataset.
 */
export function GeoMap({ shapes, bbox, selected, onSelect, onPick, hint, onPointDrag, zoomTo, label, placeholder, filenameStem }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<MapView>(() => fitView(bbox, DEFAULT_ASPECT));
  const [fitted, setFitted] = useState<MapView>(view);
  const [land, setLand] = useState<string | null>(null);
  const [showLand, setShowLand] = useState(true);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const pointDrag = useRef<{ index: number; pointerId: number } | null>(null);
  const drag = useRef<{ x: number; y: number; view: MapView; scale: number; moved: boolean; pointerId: number } | null>(null);

  const aspect = (): number => {
    const rect = wrapRef.current?.getBoundingClientRect();
    return rect && rect.width > 0 && rect.height > 0 ? rect.width / rect.height : DEFAULT_ASPECT;
  };

  const fitTo = (box: BBox | null) => {
    const next = fitView(box, aspect());
    setView(next);
    return next;
  };

  // Refit whenever the data's extent changes — a new file should open framed, not wherever the
  // last one was panned to. Keyed on the numbers, so an identical extent keeps the view.
  const bboxKey = bbox ? bbox.join(',') : '';
  useLayoutEffect(() => {
    setFitted(fitTo(bbox));
  }, [bboxKey]); // the bbox's value, not its identity

  // Only a new request (a new seq) should move the map, not a re-render with the same one.
  useLayoutEffect(() => {
    if (zoomTo) fitTo(zoomTo.bbox);
  }, [zoomTo?.seq]);

  useEffect(() => {
    let live = true;
    loadLand().then(
      (d) => live && setLand(d),
      (error: unknown) => live && setExportError(`The world outline could not be loaded (${messageFrom(error, 'unknown error')}); the map still works without it.`)
    );
    return () => {
      live = false;
    };
  }, []);

  // Checked after mount, not during render: the server has no `document`, and a button that only
  // the client renders would not match the server HTML at hydration.
  const [fullscreenSupported, setFullscreenSupported] = useState(false);
  useEffect(() => setFullscreenSupported(document.fullscreenEnabled), []);

  useEffect(() => {
    const handler = () => {
      setIsFullscreen(document.fullscreenElement === wrapRef.current);
      setView((v) => withAspect(v, aspect()));
    };
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const hasShapes = shapes.length > 0;
  const markup = useMemo(() => featureMarkup(shapes), [shapes]);
  const selectedMarkup = useMemo(() => (selected === null ? '' : featureMarkup(shapes.filter((s) => s.index === selected))), [shapes, selected]);
  // Memoised as one vnode so a pan (a viewBox change) never re-diffs thousands of paths.
  const featureLayer = useMemo(() => <g class="geo-features" dangerouslySetInnerHTML={{ __html: markup }} />, [markup]);
  const graticule = useMemo(() => graticulePath(view), [view]);
  const landVisible = showLand && land !== null && view.width >= LAND_MIN_VIEW_WIDTH;

  const rect = () => svgRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 };

  const zoomBy = (factor: number, anchor?: [number, number]) => setView((v) => zoomView(v, factor, anchor));

  const handleWheel = (event: WheelEvent) => {
    event.preventDefault();
    const anchor = clientToMap(rect(), view, event.clientX, event.clientY);
    zoomBy(event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP, anchor);
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const point = onPointDrag && event.target instanceof Element ? event.target.closest('.geo-point, .geo-point-halo') : null;
    const pointIndex = point ? Number(point.getAttribute('data-feature')) : NaN;
    if (onPointDrag && Number.isInteger(pointIndex)) {
      event.preventDefault();
      pointDrag.current = { index: pointIndex, pointerId: event.pointerId };
      svgRef.current?.setPointerCapture?.(event.pointerId);
      return;
    }
    drag.current = { x: event.clientX, y: event.clientY, view, scale: unitsPerPixel(rect(), view), moved: false, pointerId: event.pointerId };
  };

  const handlePointerMove = (event: PointerEvent) => {
    const r = rect();
    const [x, y] = clientToMap(r, view, event.clientX, event.clientY);
    setCursor(unproject(x, y));
    const moving = pointDrag.current;
    if (moving && onPointDrag) {
      onPointDrag(moving.index, unproject(x, y));
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    if (!d.moved) {
      d.moved = true;
      // Capture only once it is a drag, so a plain click still targets the feature under it.
      svgRef.current?.setPointerCapture?.(d.pointerId);
    }
    setView(panView(d.view, -dx * d.scale, -dy * d.scale));
  };

  const handlePointerUp = (event: PointerEvent) => {
    if (pointDrag.current) {
      pointDrag.current = null;
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    if (onPick) onPick(unproject(...clientToMap(rect(), view, event.clientX, event.clientY)));
    if (!onSelect) return;
    const target = event.target instanceof Element ? event.target.closest('[data-feature]') : null;
    const index = target ? Number(target.getAttribute('data-feature')) : NaN;
    onSelect(Number.isInteger(index) ? index : null);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const step = 0.15;
    const pans: Record<string, [number, number]> = {
      ArrowLeft: [-view.width * step, 0],
      ArrowRight: [view.width * step, 0],
      ArrowUp: [0, -view.height * step],
      ArrowDown: [0, view.height * step],
    };
    const pan = pans[event.key];
    if (pan) setView((v) => panView(v, pan[0], pan[1]));
    else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
    else if (event.key === '-' || event.key === '_') zoomBy(1 / ZOOM_STEP);
    else if (event.key === '0') fitTo(bbox);
    else if (event.key === 'Escape' && selected !== null) onSelect?.(null);
    else return;
    event.preventDefault();
  };

  const toggleFullscreen = () => {
    if (!wrapRef.current) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrapRef.current.requestFullscreen();
  };

  const buildExport = () => {
    const height = Math.round(EXPORT_WIDTH / aspect());
    return { svg: exportMapSvg({ view, shapes, width: EXPORT_WIDTH, height, land: landVisible && land ? land : undefined }), height };
  };

  const downloadSvg = () => {
    setExportError(null);
    const { svg } = buildExport();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    downloadUrl(url, `${filenameStem}.svg`);
    URL.revokeObjectURL(url);
  };

  const downloadPng = async () => {
    setExportError(null);
    try {
      const { svg, height } = buildExport();
      const blob = await rasterizeSvgToPng(svg, EXPORT_WIDTH, height, { subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `${filenameStem}.png`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export a PNG of this map.'));
    }
  };

  const zoomPercent = Math.round((fitted.width / view.width) * 100);

  return (
    <div class="field">
      <div class="field__label">
        <span>Map</span>
        <span class="tool-bar__group">
          <button type="button" class="btn" onClick={() => zoomBy(1 / ZOOM_STEP)} title="Zoom out (−)">
            <span aria-hidden="true">−</span>
            <span class="sr-only">Zoom out</span>
          </button>
          <span class="field__hint tnum" style="min-width:4.5ch;text-align:center" title="Zoom relative to the fitted view">
            {zoomPercent}%
          </span>
          <button type="button" class="btn" onClick={() => zoomBy(ZOOM_STEP)} title="Zoom in (+)">
            <span aria-hidden="true">+</span>
            <span class="sr-only">Zoom in</span>
          </button>
          <button type="button" class="btn" onClick={() => fitTo(bbox)} title="Frame all the data (0)">
            Fit
          </button>
          {fullscreenSupported && (
            <button type="button" class="btn" onClick={toggleFullscreen} title={isFullscreen ? 'Exit the fullscreen map' : 'Show the map fullscreen'}>
              {isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            </button>
          )}
        </span>
      </div>

      <div
        ref={wrapRef}
        class={`geo-map${selected !== null ? ' geo-map--selection' : ''}${onPointDrag ? ' geo-map--draggable-points' : ''}`}
        role="group"
        aria-label="Map. Arrow keys pan, plus and minus zoom, 0 fits the data, Escape clears the selection."
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        <svg
          ref={svgRef}
          class="geo-map__svg"
          viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={label}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            drag.current = null;
            pointDrag.current = null;
          }}
          onPointerLeave={() => setCursor(null)}
          onDblClick={(event) => zoomBy(ZOOM_STEP * ZOOM_STEP, clientToMap(rect(), view, event.clientX, event.clientY))}
        >
          {landVisible && <path class="geo-land" d={land ?? ''} />}
          <path class="geo-graticule" d={graticule} />
          {featureLayer}
          {selectedMarkup && <g class="geo-selected" dangerouslySetInnerHTML={{ __html: selectedMarkup }} />}
        </svg>
        {!hasShapes && <p class="geo-map__placeholder field__hint">{placeholder}</p>}
      </div>

      <div class="geo-map__footer">
        <span class="field__hint tnum" aria-live="off">
          {cursor ? `lon ${cursor[0].toFixed(5)}, lat ${cursor[1].toFixed(5)}` : (hint ?? 'Scroll or double-click to zoom, drag to pan, click a feature to inspect it.')}
        </span>
        <span class="tool-bar__group">
          <label class="checkbox" title="Draw a coarse (1:110m) world coastline for orientation. Hidden when zoomed in closer than about 1°, where it would be misleading.">
            <input type="checkbox" checked={showLand} onChange={(event) => setShowLand((event.target as HTMLInputElement).checked)} />
            World outline
          </label>
          <button type="button" class="btn" onClick={downloadSvg} disabled={!hasShapes} title="Download the current view as an SVG image">
            <span aria-hidden="true">⭳</span> SVG
          </button>
          <button type="button" class="btn" onClick={() => void downloadPng()} disabled={!hasShapes} title="Download the current view as a PNG image">
            <span aria-hidden="true">⭳</span> PNG
          </button>
        </span>
      </div>
      {showLand && land !== null && !landVisible && hasShapes && (
        <span class="field__hint">World outline hidden at this zoom — at 1:110m it is too coarse to be accurate.</span>
      )}
      <ErrorMessage message={exportError} />

      <style>{`
        .geo-map {
          position: relative;
          height: 30rem;
          border: 1px solid var(--border);
          border-radius: var(--radius-lg);
          background: var(--surface);
          overflow: hidden;
          cursor: grab;
          touch-action: none;
        }
        .geo-map:active { cursor: grabbing; }
        .geo-map:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
        .geo-map:fullscreen { height: 100%; width: 100%; border-radius: 0; }
        .geo-map__svg { display: block; width: 100%; height: 100%; }
        .geo-map__svg path { vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
        .geo-map__placeholder {
          position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
          margin: 0; padding: var(--space-4); text-align: center; color: var(--text-muted); pointer-events: none;
        }
        .geo-map__footer { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; justify-content: space-between; }
        /* Fill only: rings cut at the antimeridian have straight edges along ±180° that a stroke would draw. */
        .geo-land { fill: var(--border); stroke: none; }
        .geo-graticule { fill: none; stroke: var(--border); stroke-width: 1px; opacity: 0.8; }
        .geo-features path, .geo-selected path { cursor: pointer; }
        .geo-area { fill: var(--accent); fill-opacity: 0.18; fill-rule: evenodd; stroke: var(--accent); stroke-width: 2px; }
        .geo-line { fill: none; stroke: var(--accent); stroke-width: 2.5px; }
        .geo-map--draggable-points .geo-point, .geo-map--draggable-points .geo-point-halo { cursor: move; }
        .geo-line--secondary { stroke: var(--text-muted); stroke-width: 2px; stroke-dasharray: 6 5; }
        .geo-point-halo { fill: none; stroke: var(--paper); stroke-width: 12px; }
        .geo-point { fill: none; stroke: var(--accent); stroke-width: 8px; }
        .geo-map--selection .geo-features { opacity: 0.4; }
        .geo-selected .geo-area { fill-opacity: 0.32; stroke-width: 3.5px; }
        .geo-selected .geo-line { stroke-width: 4.5px; }
        .geo-selected .geo-point-halo { stroke-width: 16px; }
        .geo-selected .geo-point { stroke-width: 11px; }
      `}</style>
    </div>
  );
}
