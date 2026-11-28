import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { COUNTRIES, countryInfo } from '../lib/tools/countryCodes';
import {
  LAYER_COLORS,
  type Placed,
  SIZE_PRESETS,
  compareAreas,
  exportSizeSvg,
  formatArea,
  formatAreaMi,
  formatScale,
  homeOf,
  pointAt,
  renderLayers,
  renderSizeBase,
} from '../lib/tools/countrySize';
import type { CountryShape } from '../lib/tools/data/worldCountries110m';
import { PROJECTIONS, PROJECTION_FAMILIES, clientToVirtual, projectionById } from '../lib/tools/mapProjections';
import { messageFrom } from '../lib/tools/result';
import { readShareStateFromLocation } from '../lib/shareLink';
import { DownloadButton } from './shared/DownloadButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';

/** The country outlines (~45 KB gzipped) load once, only on pages that draw countries. */
let countriesPromise: Promise<readonly CountryShape[]> | null = null;
const loadCountries = (): Promise<readonly CountryShape[]> => (countriesPromise ??= import('../lib/tools/data/worldCountries110m').then((m) => m.WORLD_COUNTRIES));

const MAX_PLACED = LAYER_COLORS.length;
const PNG_SCALE = 2;
/** A press that moves less than this is a click (adds the country), not a drag. */
const CLICK_SLOP_PX = 4;
const DEFAULT_PRESET = SIZE_PRESETS[0];
const SORTED_COUNTRIES = [...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name));

/** Placed countries as stored: a null centre means "at home" until the outlines have loaded. */
interface Item {
  id: string;
  centre: [number, number] | null;
}

interface ShareState {
  projection: string;
  items: Item[];
}

const isItems = (v: unknown): v is Item[] =>
  Array.isArray(v) &&
  v.length <= MAX_PLACED &&
  v.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Item).id === 'string' &&
      countryInfo((item as Item).id) !== undefined &&
      ((item as Item).centre === null ||
        (Array.isArray((item as Item).centre) && ((item as Item).centre ?? []).length === 2 && ((item as Item).centre ?? []).every((n) => typeof n === 'number' && Number.isFinite(n))))
  );

const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat));
const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

export default function CountrySizeComparison() {
  const [projectionId, setProjectionId] = useState(DEFAULT_PRESET?.projection ?? 'mercator');
  const [items, setItems] = useState<Item[]>(DEFAULT_PRESET?.items.map((i) => ({ id: i.id, centre: i.centre })) ?? []);
  const [presetId, setPresetId] = useState(DEFAULT_PRESET?.id ?? '');
  const [addId, setAddId] = useState('840');
  const [shapes, setShapes] = useState<readonly CountryShape[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; offset: [number, number]; pointerId: number } | null>(null);
  const press = useRef<{ x: number; y: number; id: string } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<({ layer: number } | { country: string }) & { x: number; y: number } | null>(null);

  useEffect(() => {
    let live = true;
    loadCountries().then(
      (value) => live && setShapes(value),
      (error: unknown) => live && setLoadError(`The country outlines could not be loaded (${messageFrom(error, 'unknown error')}). Reload the page to try again.`)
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
      if (isItems(v.items)) setItems(v.items);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const info = projectionById(projectionId) ?? projectionById('mercator');
  const homes = useMemo(() => new Map((shapes ?? []).map((s) => [s.id, homeOf(s)])), [shapes]);
  const placed: Placed[] = useMemo(
    () => items.flatMap((item) => {
      const centre = item.centre ?? homes.get(item.id);
      return centre ? [{ id: item.id, centre }] : [];
    }),
    [items, homes]
  );
  const base = useMemo(() => (shapes && info ? renderSizeBase(info, shapes) : null), [shapes, info]);
  const layers = useMemo(() => (base && shapes ? renderLayers(base, shapes, placed) : []), [base, shapes, placed]);

  const toVirtual = (event: PointerEvent): [number, number] | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect && base ? clientToVirtual({ x: 0, y: 0, width: base.width, height: base.height }, rect, event.clientX, event.clientY) : null;
  };
  const lonLatOf = (event: PointerEvent): [number, number] | null => {
    const xy = toVirtual(event);
    return xy && base ? pointAt(base.projection, xy[0], xy[1]) : null;
  };

  /** What the pointer is over: a placed country (by index) or any country on the map (by id). */
  const hitOf = (event: Event): { layer: number } | { country: string } | null => {
    const target = event.target instanceof Element ? event.target : null;
    const layer = target?.closest('[data-layer]');
    if (layer) return { layer: Number(layer.getAttribute('data-layer')) };
    const country = target?.closest('[data-country]')?.getAttribute('data-country');
    return country ? { country } : null;
  };

  const updateHover = (event: PointerEvent) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    const hit = hitOf(event);
    if (!rect || !hit) {
      setHover(null);
      return;
    }
    setHover({ ...hit, x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const hit = hitOf(event);
    if (!hit) return;
    if ('country' in hit) {
      // A click (no drag) on any country adds it; remember where it started.
      press.current = { x: event.clientX, y: event.clientY, id: hit.country };
      return;
    }
    const item = placed[hit.layer];
    const at = lonLatOf(event);
    if (!item || !at) return;
    event.preventDefault();
    drag.current = { index: hit.layer, offset: [item.centre[0] - at[0], item.centre[1] - at[1]], pointerId: event.pointerId };
    svgRef.current?.setPointerCapture?.(event.pointerId);
  };
  const handlePointerMove = (event: PointerEvent) => {
    const d = drag.current;
    if (!d) {
      updateHover(event);
      return;
    }
    const at = lonLatOf(event);
    if (!at) return;
    const centre: [number, number] = [wrapLon(at[0] + d.offset[0]), clampLat(at[1] + d.offset[1])];
    setItems((list) => list.map((item, i) => (i === d.index ? { ...item, centre } : item)));
    updateHover(event);
  };
  const handlePointerUp = (event: PointerEvent) => {
    const pressed = press.current;
    press.current = null;
    drag.current = null;
    if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < CLICK_SLOP_PX) addCountry(pressed.id);
  };
  const endDrag = () => {
    drag.current = null;
    press.current = null;
  };

  const setCentre = (index: number, centre: [number, number] | null) => setItems((list) => list.map((item, i) => (i === index ? { ...item, centre } : item)));
  const isPlaced = (id: string) => items.some((item) => item.id === id);
  const addCountry = (id: string) => {
    if (items.length >= MAX_PLACED || isPlaced(id)) return;
    setItems((list) => [...list, { id, centre: null }]);
  };
  const loadPreset = (id: string = presetId) => {
    const preset = SIZE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setPresetId(id);
    setProjectionId(preset.projection);
    setItems(preset.items.map((i) => ({ id: i.id, centre: i.centre })));
  };

  const fullMap = base ? { ...base, layers } : null;
  const svgText = fullMap ? exportSizeSvg(fullMap, `Country size comparison — ${info?.name ?? ''} projection`) : '';
  const downloadPng = async () => {
    if (!fullMap) return;
    setExportError(null);
    try {
      const blob = await rasterizeSvgToPng(svgText, fullMap.width, fullMap.height, { scale: PNG_SCALE, subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, 'country-sizes.png');
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export a PNG of this map.'));
    }
  };

  // Every country as its own path (so it can be hovered and clicked), built once per projection.
  const countryLayer = useMemo(
    () =>
      base ? (
        <g class="size-countries">
          {base.countries.map((c) => (
            <path key={c.id} class="size-country" d={c.d} data-country={c.id} />
          ))}
        </g>
      ) : null,
    [base]
  );
  const hoveredCountry = hover && 'country' in hover && base ? base.countries.find((c) => c.id === hover.country) : undefined;
  const hoveredLayer = hover && 'layer' in hover ? layers[hover.layer] : undefined;
  const tooltip = hover
    ? hoveredLayer
      ? { x: hover.x, y: hover.y, title: hoveredLayer.name, detail: `${formatArea(hoveredLayer.trueArea)} · drawn ${formatScale(hoveredLayer.scaleHere)} here — drag to move` }
      : hoveredCountry
        ? {
            x: hover.x,
            y: hover.y,
            title: hoveredCountry.name,
            detail: isPlaced(hoveredCountry.id) ? 'Already on the map' : items.length >= MAX_PLACED ? `Up to ${MAX_PLACED} countries at once` : 'Click to compare its size',
          }
        : null
    : null;

  const first = layers[0];
  const second = layers[1];

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Examples, projection and sharing">
        <button type="button" class="btn" onClick={() => loadPreset()} title="Load the selected comparison">
          Load example
        </button>
        <select class="select" style="width:auto" value={presetId} aria-label="Example to load" title="Choosing an example loads it" onChange={(e) => loadPreset((e.target as HTMLSelectElement).value)}>
          {SIZE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <label class="checkbox">
          <span class="field__hint">Projection</span>
          <select
            class="select"
            style="width:auto"
            value={projectionId}
            aria-label="Projection"
            title="Mercator shows the distortion most; on an equal-area projection (Equal Earth, Mollweide) a country's drawn size never changes"
            onChange={(e) => setProjectionId((e.target as HTMLSelectElement).value)}
          >
            {PROJECTION_FAMILIES.map((family) => (
              <optgroup key={family} label={family}>
                {PROJECTIONS.filter((p) => p.family === family).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={(): ShareState => ({ projection: projectionId, items })} describe="this comparison" />
        <button type="button" class="btn" onClick={() => setItems([])} disabled={items.length === 0} title="Remove every country from the map">
          Clear
        </button>
      </div>

      <ErrorMessage message={loadError} />
      {base ? (
        <div class="size-wrap" ref={wrapRef}>
          <svg
            ref={svgRef}
            class="size-map"
            viewBox={`0 0 ${base.width} ${base.height}`}
            role="img"
            aria-label={`World map in the ${info?.name ?? ''} projection with ${layers.map((l) => l.name).join(', ') || 'no countries'} placed on it`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={endDrag}
            onPointerLeave={() => setHover(null)}
          >
            <path class="size-sphere" d={base.sphere} />
            <path class="size-graticule" d={base.graticule} />
            {countryLayer}
            {hoveredCountry && <path class="size-hover" d={hoveredCountry.d} />}
            {layers.map((layer, i) => (
              <g key={`${layer.id}-${i}`} style={`--layer:${LAYER_COLORS[i % LAYER_COLORS.length] ?? '#000000'}`}>
                {layer.homeD && <path class="size-home" d={layer.homeD} />}
                <path class="size-layer" d={layer.d} data-layer={i} />
              </g>
            ))}
          </svg>
          {tooltip && (
            <div class="size-tooltip" role="tooltip" style={`left:${tooltip.x}px;top:${tooltip.y}px`}>
              <strong>{tooltip.title}</strong>
              <span>{tooltip.detail}</span>
            </div>
          )}
        </div>
      ) : (
        !loadError && <p class="field__hint size-loading">Loading the country outlines…</p>
      )}
      <p class="field__hint">
        Hover over any country to see its name, and click it to put it on the map. Then drag it: its true size never changes — only the projection stretches it — and the dashed outline shows where it really is.
      </p>

      <div class="tool-bar" role="group" aria-label="Add a country from a list">
        <label class="checkbox">
          <span class="field__hint">Or choose from a list</span>
          <select class="select" style="width:auto" value={addId} aria-label="Country to add" onChange={(e) => setAddId((e.target as HTMLSelectElement).value)}>
            {SORTED_COUNTRIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          class="btn"
          onClick={() => addCountry(addId)}
          disabled={items.length >= MAX_PLACED || isPlaced(addId)}
          title={items.length >= MAX_PLACED ? `Up to ${MAX_PLACED} countries at once` : isPlaced(addId) ? 'Already on the map' : 'Put this country on the map, at home; then drag it'}
        >
          Add to map
        </button>
      </div>

      {first && second && (
        <p class="size-compare" role="status">
          {compareAreas(first, second)}
        </p>
      )}

      <div class="size-cards">
        {layers.map((layer, i) => {
          const centre = placed[i]?.centre ?? [0, 0];
          return (
            <section key={`${layer.id}-${i}`} class="result-card size-card" aria-label={layer.name} style={`--layer:${LAYER_COLORS[i % LAYER_COLORS.length] ?? '#000000'}`}>
              <p class="result-card__title">
                <span class="size-swatch" aria-hidden="true" />
                {layer.name}
              </p>
              <dl class="size-facts">
                <dt>True area</dt>
                <dd>
                  {formatArea(layer.trueArea)} <span class="field__hint">({formatAreaMi(layer.trueArea)})</span>
                </dd>
                <dt>Drawn here</dt>
                <dd title="Drawn area ÷ true area at the map's nominal scale">{formatScale(layer.scaleHere)} its true size</dd>
                <dt>At home</dt>
                <dd>{formatScale(layer.scaleAtHome)} its true size</dd>
              </dl>
              <label class="size-slider">
                <span class="field__label">
                  <span>Latitude</span>
                  <span class="field__hint tnum">{centre[1].toFixed(1)}°</span>
                </span>
                <input type="range" min={-85} max={85} step={0.5} value={centre[1]} aria-label={`${layer.name} latitude`} style="width:100%;accent-color:var(--accent)" onInput={(e) => setCentre(i, [centre[0], Number((e.target as HTMLInputElement).value)])} />
              </label>
              <label class="size-slider">
                <span class="field__label">
                  <span>Longitude</span>
                  <span class="field__hint tnum">{centre[0].toFixed(1)}°</span>
                </span>
                <input type="range" min={-180} max={180} step={0.5} value={centre[0]} aria-label={`${layer.name} longitude`} style="width:100%;accent-color:var(--accent)" onInput={(e) => setCentre(i, [Number((e.target as HTMLInputElement).value), centre[1]])} />
              </label>
              <div class="tool-bar">
                <button type="button" class="btn" onClick={() => setCentre(i, null)} disabled={!layer.moved}>
                  Send home
                </button>
                <button type="button" class="btn" onClick={() => setItems((list) => list.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
            </section>
          );
        })}
      </div>
      {layers.length === 0 && base && <p class="field__hint">Add a country above, or pick an example, to start comparing.</p>}

      <div class="tool-bar">
        <DownloadButton value={svgText} filename="country-sizes.svg" mimeType="image/svg+xml" label="Download SVG" describe="the map" />
        <button type="button" class="btn" onClick={() => void downloadPng()} disabled={!fullMap} title="Save the map as a PNG image">
          <span aria-hidden="true">⭳</span> Download PNG
        </button>
      </div>
      <ErrorMessage message={exportError} />

      <style>{`
        .size-map { display: block; width: 100%; height: auto; max-height: 40rem; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); touch-action: none; }
        .size-loading { min-height: 20rem; display: flex; align-items: center; justify-content: center; border: 1px dashed var(--border); border-radius: var(--radius-lg); }
        .size-sphere { fill: var(--bg); stroke: var(--border-strong); }
        .size-graticule { fill: none; stroke: var(--border); stroke-width: 0.6; }
        .size-wrap { position: relative; }
        .size-country { fill: var(--border); stroke: var(--surface); stroke-width: 0.4; cursor: pointer; }
        .size-hover { fill: var(--accent); fill-opacity: 0.25; stroke: var(--accent); stroke-width: 1; pointer-events: none; }
        .size-tooltip {
          position: absolute; transform: translate(12px, 12px); pointer-events: none; z-index: 1;
          display: flex; flex-direction: column; gap: 0.1rem; max-width: 18rem;
          padding: var(--space-1) var(--space-2); border: 1px solid var(--border); border-radius: var(--radius);
          background: var(--surface); color: var(--text); font-size: var(--text-sm); box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
        }
        .size-tooltip span { color: var(--text-muted); font-size: var(--text-xs); }
        .size-home { fill: none; stroke: var(--layer); stroke-width: 1; stroke-dasharray: 4 3; pointer-events: none; }
        .size-layer { fill: var(--layer); fill-opacity: 0.6; stroke: var(--layer); stroke-width: 1.2; cursor: grab; }
        .size-layer:active { cursor: grabbing; }
        .size-compare { margin: 0; font-weight: 600; }
        .size-cards { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); }
        .size-card { display: flex; flex-direction: column; gap: var(--space-2); border-left: 4px solid var(--layer); }
        .size-swatch { display: inline-block; width: 0.8rem; height: 0.8rem; border-radius: 2px; background: var(--layer); margin-right: var(--space-2); vertical-align: -0.05rem; }
        .size-facts { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-1) var(--space-3); margin: 0; font-size: var(--text-sm); }
        .size-facts dt { color: var(--text-muted); }
        .size-facts dd { margin: 0; }
        .size-slider { display: flex; flex-direction: column; gap: var(--space-1); }
      `}</style>
    </div>
  );
}
