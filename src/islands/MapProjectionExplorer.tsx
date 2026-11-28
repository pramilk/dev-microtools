import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  type MapLayers,
  type ProjectionInfo,
  type RenderedMap,
  DEFAULT_PROJECTION_ID,
  PROJECTIONS,
  PROJECTION_FAMILIES,
  type PanelView,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
  clampView,
  clientToVirtual,
  codeFor,
  d3Snippet,
  fullView,
  panPanel,
  viewBoxOf,
  zoomPanel,
  distortionAt,
  exportProjectionSvg,
  invertPoint,
  landMultiPolygon,
  projectionById,
  renderProjection,
} from '../lib/tools/mapProjections';
import { readGeoInput } from '../lib/tools/geoReaders';
import { GEOJSON_EXAMPLE } from '../lib/tools/geoExamples';
import { readShareStateFromLocation } from '../lib/shareLink';
import { messageFrom } from '../lib/tools/result';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';
import { useTextFileDrop } from './shared/useTextFileDrop';

type Land = ReturnType<typeof landMultiPolygon>;

/** Loaded once, only when this tool is on screen (shared chunk with the GeoJSON Viewer). */
let landPromise: Promise<Land> | null = null;
const loadLand = (): Promise<Land> =>
  (landPromise ??= import('../lib/tools/data/worldLand110m').then((m) => landMultiPolygon(m.WORLD_LAND)));

const DEFAULT_LAYERS: MapLayers = { land: true, graticule: true, tissot: false };
const PNG_SCALE = 2;

interface ShareState {
  projection: string;
  compare: string;
  centre: [number, number];
  layers: MapLayers;
  overlay: string;
}

const isCentre = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90;
const isLayers = (v: unknown): v is MapLayers =>
  typeof v === 'object' && v !== null && ['land', 'graticule', 'tissot'].every((k) => typeof (v as Record<string, unknown>)[k] === 'boolean');

const wrapLon = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180;
const clampLat = (lat: number): number => Math.max(-90, Math.min(90, lat));
const fmt = (n: number, digits = 1): string => (Math.round(n * 10 ** digits) / 10 ** digits).toFixed(digits);

function defaultProjection(): ProjectionInfo {
  const fallback = PROJECTIONS[0];
  const info = projectionById(DEFAULT_PROJECTION_ID) ?? fallback;
  if (!info) throw new Error('No map projections are defined.');
  return info;
}

interface MapPanelProps {
  info: ProjectionInfo;
  map: RenderedMap;
  /** Azimuthal projections are spun in both directions; the others only east–west. */
  onRotate: (dLon: number, dLat: number) => void;
}

/**
 * One rendered projection with zoom buttons, drag-to-rotate (or drag-to-pan once a flat map is
 * zoomed in) and a cursor distortion readout. Zoom is per panel and not shared in the link: two
 * projections have different shapes, so one zoom window would not frame the same place in both.
 */
function MapPanel({ info, map, onRotate }: MapPanelProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [readout, setReadout] = useState<string | null>(null);
  const [view, setView] = useState<PanelView>(() => fullView(map.width, map.height));

  const box = viewBoxOf(view, map.width, map.height);
  const zoom = clampView(view, map.width, map.height).zoom;
  const azimuthal = info.family === 'Azimuthal';
  const zoomBy = (factor: number) => setView((v) => zoomPanel(v, factor, map.width, map.height));

  const toVirtual = (event: PointerEvent): [number, number] | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect ? clientToVirtual(box, rect, event.clientX, event.clientY) : null;
  };

  /** Virtual map units per screen pixel ("meet" scaling uses one uniform scale). */
  const unitsPerPixel = (): number => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect && rect.width > 0 && rect.height > 0 ? Math.max(box.width / rect.width, box.height / rect.height) : 1;
  };

  const updateReadout = (event: PointerEvent) => {
    const xy = toVirtual(event);
    const point = xy ? invertPoint(map.projection, xy[0], xy[1]) : null;
    if (!point) {
      setReadout(null);
      return;
    }
    const [lon, lat] = point;
    const d = distortionAt(map.projection, lon, lat);
    const where = `${fmt(Math.abs(lat), 2)}°${lat >= 0 ? 'N' : 'S'} ${fmt(Math.abs(lon), 2)}°${lon >= 0 ? 'E' : 'W'}`;
    setReadout(d ? `${where} · area ×${d.areaScale < 10 ? fmt(d.areaScale, 2) : fmt(d.areaScale, 0)} · angles off by up to ${fmt(d.maxAngle)}°` : where);
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY };
    svgRef.current?.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent) => {
    const d = drag.current;
    if (!d) {
      updateReadout(event);
      return;
    }
    const units = unitsPerPixel();
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    drag.current = { x: event.clientX, y: event.clientY };
    move(dx * units, dy * units);
  };

  /**
   * Moves the map by (dx, dy) virtual units, the way a drag of that size would. Sideways always
   * turns the globe, so east–west panning never hits an edge and the middle of the map stays its
   * least distorted part. Up and down spins an azimuthal globe too; on a flat map, where turning
   * north–south would make an oblique projection instead, it scrolls the zoomed-in view.
   */
  const move = (dx: number, dy: number) => {
    const degPerUnit = 180 / (Math.PI * map.projection.scale());
    onRotate(-dx * degPerUnit, azimuthal ? dy * degPerUnit : 0);
    if (!azimuthal && zoom > MIN_ZOOM) setView((v) => panPanel(v, 0, -dy, map.width, map.height));
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const step = box.width / 10;
    if (event.key === 'ArrowLeft') move(step, 0);
    else if (event.key === 'ArrowRight') move(-step, 0);
    else if (event.key === 'ArrowUp') move(0, step);
    else if (event.key === 'ArrowDown') move(0, -step);
    else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
    else if (event.key === '-' || event.key === '_') zoomBy(1 / ZOOM_STEP);
    else if (event.key === '0') setView(fullView(map.width, map.height));
    else return;
    event.preventDefault();
  };

  const hint = azimuthal
    ? 'Drag to spin the globe. Hover to read the distortion at any point.'
    : zoom > MIN_ZOOM
      ? 'Drag to move around the zoomed map. Hover to read the distortion at any point.'
      : 'Drag sideways to change the central meridian. Hover to read the distortion at any point.';

  return (
    <figure class="proj-panel">
      <figcaption class="proj-panel__caption">
        <span class="proj-panel__name">{info.name}</span>
        <span class="proj-badge" title="What this projection keeps true">
          {info.preserves.split(' — ')[0]}
        </span>
        <span class="tool-bar__spacer" />
        <span class="tool-bar__group" role="group" aria-label={`Zoom the ${info.name} map`}>
          <button type="button" class="btn" onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={zoom <= MIN_ZOOM} title="Zoom out (−)">
            <span aria-hidden="true">−</span>
            <span class="sr-only">Zoom out</span>
          </button>
          <span class="field__hint tnum proj-zoom" title="Zoom relative to the whole map" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <button type="button" class="btn" onClick={() => zoomBy(ZOOM_STEP)} disabled={zoom >= MAX_ZOOM} title="Zoom in (+)">
            <span aria-hidden="true">+</span>
            <span class="sr-only">Zoom in</span>
          </button>
          <button type="button" class="btn" onClick={() => setView(fullView(map.width, map.height))} disabled={zoom <= MIN_ZOOM} title="Show the whole map (0)">
            Fit
          </button>
        </span>
      </figcaption>
      <svg
        ref={svgRef}
        class="proj-map"
        viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
        // Lower case on purpose: Preact sets SVG attributes verbatim, and "tabIndex" is ignored there.
        tabindex={0}
        onKeyDown={handleKeyDown}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`World map in the ${info.name} projection. Arrow keys move the map, plus and minus zoom, 0 shows the whole map.`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => setReadout(null)}
      >
        <path class="proj-sphere" d={map.sphere} />
        {map.graticule && <path class="proj-graticule" d={map.graticule} />}
        {map.land && <path class="proj-land" d={map.land} />}
        {map.tissot && <path class="proj-tissot" d={map.tissot} />}
        {map.overlayArea && <path class="proj-overlay-area" d={map.overlayArea} />}
        {map.overlayLine && <path class="proj-overlay-line" d={map.overlayLine} />}
        {map.overlayPoint && <path class="proj-overlay-point" d={map.overlayPoint} />}
        <path class="proj-outline" d={map.sphere} />
      </svg>
      <span class="field__hint tnum proj-readout" aria-live="off">
        {readout ?? hint}
      </span>
    </figure>
  );
}

export default function MapProjectionExplorer() {
  const [projectionId, setProjectionId] = useState(DEFAULT_PROJECTION_ID);
  const [compareId, setCompareId] = useState('');
  const [centre, setCentre] = useState<[number, number]>(defaultProjection().defaultCentre);
  const [layers, setLayers] = useState<MapLayers>(DEFAULT_LAYERS);
  const [overlayText, setOverlayText] = useState('');
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [land, setLand] = useState<Land | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [resetCount, setResetCount] = useState(0);
  const { isDragActive, dropHandlers } = useTextFileDrop(setOverlayText);

  const info = projectionById(projectionId) ?? defaultProjection();
  const compareInfo = compareId ? projectionById(compareId) : undefined;

  useEffect(() => {
    let live = true;
    loadLand().then(
      (value) => live && setLand(value),
      (error: unknown) => live && setLoadError(`The world outline could not be loaded (${messageFrom(error, 'unknown error')}). Reload the page to try again.`)
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const v = restored.value;
      if (typeof v.projection === 'string' && projectionById(v.projection)) setProjectionId(v.projection);
      if (typeof v.compare === 'string' && (v.compare === '' || projectionById(v.compare))) setCompareId(v.compare);
      if (isCentre(v.centre)) setCentre(v.centre);
      if (isLayers(v.layers)) setLayers(v.layers);
      if (typeof v.overlay === 'string' && v.overlay !== '') {
        setOverlayText(v.overlay);
        setOverlayOpen(true);
      }
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const overlayRead = useMemo(() => (overlayText.trim() === '' ? null : readGeoInput(overlayText)), [overlayText]);
  const overlay = overlayRead?.ok ? overlayRead.value.collection : null;

  const render = (projection: ProjectionInfo): RenderedMap | null =>
    land || loadError ? renderProjection({ projection, centre, layers, land, overlay }) : null;
  const primary = useMemo(() => render(info), [info, centre, layers, land, overlay, loadError]);
  const secondary = useMemo(() => (compareInfo ? render(compareInfo) : null), [compareInfo, centre, layers, land, overlay, loadError]);

  const chooseProjection = (id: string) => {
    const next = projectionById(id);
    if (!next) return;
    setProjectionId(id);
    setCentre(next.defaultCentre);
  };

  const rotate = (dLon: number, dLat: number) => setCentre(([lon, lat]) => [wrapLon(lon + dLon), clampLat(lat + dLat)]);

  const reset = () => {
    setProjectionId(DEFAULT_PROJECTION_ID);
    setCompareId('');
    setCentre(defaultProjection().defaultCentre);
    setLayers(DEFAULT_LAYERS);
    setOverlayText('');
    setResetCount((n) => n + 1);
  };

  const loadExampleData = () => {
    setOverlayText(GEOJSON_EXAMPLE);
    setOverlayOpen(true);
  };

  const exportSvg = primary ? exportProjectionSvg(primary, `World map — ${info.name} projection`) : '';
  const filenameStem = `world-${info.id}`;
  const downloadPng = async () => {
    if (!primary) return;
    setExportError(null);
    try {
      const blob = await rasterizeSvgToPng(exportSvg, primary.width, primary.height, { scale: PNG_SCALE, subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `${filenameStem}.png`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export a PNG of this map.'));
    }
  };

  const projText = info.proj(centre[0], centre[1]);
  const code = codeFor(info, centre);
  const d3Text = d3Snippet(info, centre);

  const projectionOptions = PROJECTION_FAMILIES.map((family) => (
    <optgroup key={family} label={family}>
      {PROJECTIONS.filter((p) => p.family === family).map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </optgroup>
  ));

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Projection, example and sharing">
        <label class="checkbox">
          <span class="field__hint">Projection</span>
          <select
            class="select"
            style="width:auto"
            value={projectionId}
            aria-label="Projection"
            title="Choose a projection; the list is grouped by family"
            onChange={(event) => chooseProjection((event.target as HTMLSelectElement).value)}
          >
            {projectionOptions}
          </select>
        </label>
        <label class="checkbox">
          <span class="field__hint">Compare with</span>
          <select
            class="select"
            style="width:auto"
            value={compareId}
            aria-label="Compare with"
            title="Show a second projection side by side, with the same centre and layers"
            onChange={(event) => setCompareId((event.target as HTMLSelectElement).value)}
          >
            <option value="">Nothing</option>
            {projectionOptions}
          </select>
        </label>
        <button type="button" class="btn" onClick={loadExampleData} title="Draw sample data — a London–New York great circle and the Bermuda Triangle — on the map">
          Load example
        </button>
        <span class="tool-bar__spacer" />
        <ShareLinkButton
          getState={(): ShareState => ({ projection: projectionId, compare: compareId, centre, layers, overlay: overlayText })}
          describe="this map view"
        />
        <button type="button" class="btn" onClick={reset} title="Back to Equal Earth with the default layers and no data">
          Reset
        </button>
      </div>

      <ErrorMessage message={loadError} />

      <div class={`proj-maps${compareInfo ? ' proj-maps--compare' : ''}`}>
        {/* Keyed so a new projection, or Reset, starts unzoomed. */}
        {primary ? (
          <MapPanel key={`${info.id}:${resetCount}`} info={info} map={primary} onRotate={rotate} />
        ) : (
          <p class="field__hint proj-loading">Loading the world outline…</p>
        )}
        {compareInfo && secondary && <MapPanel key={`${compareInfo.id}:${resetCount}`} info={compareInfo} map={secondary} onRotate={rotate} />}
      </div>

      <div class="proj-controls">
        <label class="proj-slider">
          <span class="field__label">
            <span>Centre longitude</span>
            <span class="field__hint tnum">{fmt(centre[0])}°</span>
          </span>
          <input
            type="range"
            min={-180}
            max={180}
            step={1}
            value={centre[0]}
            style="width:100%;accent-color:var(--accent)"
            aria-label="Centre longitude"
            title="The meridian at the middle of the map"
            onInput={(event) => setCentre(([, lat]) => [Number((event.target as HTMLInputElement).value), lat])}
          />
        </label>
        <label class="proj-slider">
          <span class="field__label">
            <span>Centre latitude</span>
            <span class="field__hint tnum">{fmt(centre[1])}°</span>
          </span>
          <input
            type="range"
            min={-90}
            max={90}
            step={1}
            value={centre[1]}
            style="width:100%;accent-color:var(--accent)"
            aria-label="Centre latitude"
            title="Tilts the projection. For cylindrical projections this makes an oblique version"
            onInput={(event) => setCentre(([lon]) => [lon, Number((event.target as HTMLInputElement).value)])}
          />
        </label>
        <div class="tool-bar" role="group" aria-label="Layers">
          <label class="checkbox">
            <input type="checkbox" checked={layers.land} onChange={(e) => setLayers({ ...layers, land: (e.target as HTMLInputElement).checked })} />
            Land
          </label>
          <label class="checkbox">
            <input type="checkbox" checked={layers.graticule} onChange={(e) => setLayers({ ...layers, graticule: (e.target as HTMLInputElement).checked })} />
            Graticule
          </label>
          <label class="checkbox" title="Equal small circles on the globe: how each one is stretched or enlarged shows the projection's distortion at that place">
            <input type="checkbox" checked={layers.tissot} onChange={(e) => setLayers({ ...layers, tissot: (e.target as HTMLInputElement).checked })} />
            Tissot’s indicatrix
          </label>
          <button type="button" class="btn" onClick={() => setCentre(info.defaultCentre)} title={`Back to ${info.name}'s usual centre`}>
            Recentre
          </button>
        </div>
      </div>

      <div class={`proj-info-grid${compareInfo ? ' proj-info-grid--compare' : ''}`}>
        {[info, ...(compareInfo ? [compareInfo] : [])].map((p) => (
          <section key={p.id} class="result-card" aria-label={`About ${p.name}`}>
            <p class="result-card__title">
              {p.name} · {p.family}
            </p>
            <dl class="proj-facts">
              <dt>Preserves</dt>
              <dd>{p.preserves}</dd>
              <dt>Origin</dt>
              <dd>{p.origin}</dd>
              <dt>Good for</dt>
              <dd>{p.goodFor}</dd>
              <dt>Watch out</dt>
              <dd>{p.watchOut}</dd>
            </dl>
          </section>
        ))}
      </div>

      <section class="geo-section-like" aria-label="Use this projection">
        <div class="field">
          <div class="field__label">
            <span>
              PROJ string {code && <span class="field__hint">· {code}</span>}
            </span>
            <CopyButton value={projText} label="Copy PROJ" describe="the PROJ definition" />
          </div>
          <pre class="output proj-code" tabIndex={0} aria-label="PROJ string">
            {projText}
          </pre>
        </div>
        <div class="field">
          <div class="field__label">
            <span>d3-geo</span>
            <CopyButton value={d3Text} label="Copy d3 code" describe="the d3 projection code" />
          </div>
          <pre class="output proj-code" tabIndex={0} aria-label="d3 code">
            {d3Text}
          </pre>
        </div>
        <div class="tool-bar">
          <CopyButton value={exportSvg} label="Copy SVG" describe="the map's SVG markup" />
          <DownloadButton value={exportSvg} filename={`${filenameStem}.svg`} mimeType="image/svg+xml" label="Download SVG" describe="the map" />
          <button type="button" class="btn" onClick={() => void downloadPng()} disabled={!primary} title="Save the map as a PNG image">
            <span aria-hidden="true">⭳</span> Download PNG
          </button>
        </div>
        <ErrorMessage message={exportError} />
      </section>

      <details class="proj-overlay" open={overlayOpen} onToggle={(e) => setOverlayOpen((e.target as HTMLDetailsElement).open)}>
        <summary>Show your own data on the map (GeoJSON, KML, GPX, WKT, CSV)</summary>
        <div class="field">
          <label class="field__label" for="proj-overlay-input">
            <span>Your data</span>
            {overlayRead?.ok && (
              <span class="field__hint">
                {overlayRead.value.collection.features.length.toLocaleString('en-US')} features drawn
              </span>
            )}
          </label>
          <textarea
            id="proj-overlay-input"
            class={`textarea textarea--short${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder="Paste GeoJSON, KML, GPX, WKT, a CSV with lat/lon columns, or drop a file here."
            value={overlayText}
            aria-invalid={overlayRead !== null && !overlayRead.ok}
            onInput={(e) => setOverlayText((e.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
          <div class="tool-bar">
            <button type="button" class="btn" onClick={() => setOverlayText('')} disabled={overlayText === ''}>
              Clear data
            </button>
            <span class="field__hint">To check or fix the data itself, use the GeoJSON Viewer.</span>
          </div>
          <ErrorMessage message={overlayRead && !overlayRead.ok ? overlayRead.error : null} />
        </div>
      </details>

      <style>{`
        .proj-maps { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
        @media (min-width: 62rem) { .proj-maps--compare { grid-template-columns: 1fr 1fr; } }
        .proj-panel { margin: 0; display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
        .proj-panel__caption { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
        .proj-panel__name { font-weight: 600; }
        .proj-badge {
          font-size: var(--text-xs); padding: 0.1rem 0.5rem; border-radius: 999px;
          background: var(--accent-subtle); color: var(--text); border: 1px solid var(--accent-border);
        }
        .proj-map {
          display: block; width: 100%; height: auto; max-height: 34rem; cursor: grab; touch-action: none;
          border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface);
        }
        .proj-map:active { cursor: grabbing; }
        .proj-map:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
        /* Zooming narrows the viewBox; keep lines the same width on screen at every zoom. */
        .proj-map path { vector-effect: non-scaling-stroke; }
        .proj-zoom { min-width: 5ch; text-align: center; }
        .proj-loading { min-height: 20rem; display: flex; align-items: center; justify-content: center; border: 1px dashed var(--border); border-radius: var(--radius-lg); }
        /* The globe is set off from the frame (--surface) by a slightly different tone (--bg). */
        .proj-sphere { fill: var(--bg); }
        .proj-outline { fill: none; stroke: var(--border-strong); stroke-width: 1; }
        .proj-graticule { fill: none; stroke: var(--border); stroke-width: 0.75; }
        .proj-land { fill: var(--border-strong); fill-opacity: 0.55; }
        .proj-tissot { fill: var(--accent); fill-opacity: 0.3; stroke: var(--accent); stroke-width: 0.75; }
        .proj-overlay-area { fill: var(--text); fill-opacity: 0.15; stroke: var(--text); stroke-width: 1.5; }
        .proj-overlay-line { fill: none; stroke: var(--text); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
        .proj-overlay-point { fill: var(--text); stroke: var(--surface); stroke-width: 1.5; }
        .proj-readout { min-height: 1.4em; }
        .proj-controls { display: grid; gap: var(--space-3); grid-template-columns: 1fr; }
        @media (min-width: 48rem) { .proj-controls { grid-template-columns: 1fr 1fr; } .proj-controls > .tool-bar { grid-column: 1 / -1; } }
        .proj-slider { display: flex; flex-direction: column; gap: var(--space-1); }
        .proj-info-grid { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
        @media (min-width: 62rem) { .proj-info-grid--compare { grid-template-columns: 1fr 1fr; } }
        .proj-facts { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-2) var(--space-4); margin: 0; font-size: var(--text-sm); }
        .proj-facts dt { color: var(--text-muted); font-weight: 600; }
        .proj-facts dd { margin: 0; }
        .geo-section-like { display: flex; flex-direction: column; gap: var(--space-3); }
        .proj-code { white-space: pre-wrap; overflow-wrap: anywhere; min-height: 0; }
        .proj-overlay summary { cursor: pointer; font-weight: 600; padding: var(--space-2) 0; }
        .proj-overlay summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; border-radius: var(--radius-sm); }
      `}</style>
    </div>
  );
}
