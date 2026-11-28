import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  CHOROPLETH_EXAMPLE,
  CLASS_METHODS,
  type ClassMethod,
  PALETTES,
  exportChoroplethSvg,
  formatValue,
  frameLayout,
  guessColumns,
  isClassMethod,
  joinTable,
  legendSvg,
  makeScale,
  paletteById,
  parseTable,
  renderChoropleth,
  sampleColors,
} from '../lib/tools/choropleth';
import type { CountryShape } from '../lib/tools/data/worldCountries110m';
import { PROJECTIONS, PROJECTION_FAMILIES, projectionById } from '../lib/tools/mapProjections';
import { messageFrom } from '../lib/tools/result';
import { readShareStateFromLocation } from '../lib/shareLink';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { FindingList, type FindingItem } from './shared/FindingList';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';
import { useTextFileDrop } from './shared/useTextFileDrop';

/** The country outlines (~45 KB gzipped) load once, only on pages that draw countries. */
let countriesPromise: Promise<readonly CountryShape[]> | null = null;
const loadCountries = (): Promise<readonly CountryShape[]> => (countriesPromise ??= import('../lib/tools/data/worldCountries110m').then((m) => m.WORLD_COUNTRIES));

const METHOD_IDS = Object.keys(CLASS_METHODS) as ClassMethod[];
const CLASS_COUNTS = [3, 4, 5, 6, 7, 8, 9];
const PNG_SCALE = 2;
const MAX_PROBLEMS_SHOWN = 30;
const DEFAULT_TITLE = 'Population, 2023';
const DEFAULT_LEGEND = 'Millions of people';

interface ShareState {
  data: string;
  countryCol: number | null;
  valueCol: number | null;
  projection: string;
  palette: string;
  method: ClassMethod;
  classes: number;
  reverse: boolean;
  hideAntarctica: boolean;
  graticule: boolean;
  title: string;
  legendTitle: string;
}

/** 1 → 1st, 2 → 2nd, 11 → 11th, 23 → 23rd. */
const ordinal = (n: number): string => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
};

const isColumn = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0);

export default function ChoroplethMapMaker() {
  const [data, setData] = useState(CHOROPLETH_EXAMPLE);
  const [countryCol, setCountryCol] = useState<number | null>(null);
  const [valueCol, setValueCol] = useState<number | null>(null);
  const [projectionId, setProjectionId] = useState('equal-earth');
  const [paletteId, setPaletteId] = useState('blues');
  const [method, setMethod] = useState<ClassMethod>('quantile');
  const [classes, setClasses] = useState(5);
  const [reverse, setReverse] = useState(false);
  const [hideAntarctica, setHideAntarctica] = useState(true);
  const [graticule, setGraticule] = useState(false);
  const [title, setTitle] = useState(DEFAULT_TITLE);
  const [legendTitle, setLegendTitle] = useState(DEFAULT_LEGEND);
  const [shapes, setShapes] = useState<readonly CountryShape[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [hovered, setHovered] = useState<{ id: string; x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { isDragActive, dropHandlers } = useTextFileDrop(setData);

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
      if (typeof v.data === 'string') setData(v.data);
      if (isColumn(v.countryCol)) setCountryCol(v.countryCol);
      if (isColumn(v.valueCol)) setValueCol(v.valueCol);
      if (typeof v.projection === 'string' && projectionById(v.projection)) setProjectionId(v.projection);
      if (typeof v.palette === 'string' && paletteById(v.palette)) setPaletteId(v.palette);
      if (isClassMethod(v.method)) setMethod(v.method);
      if (typeof v.classes === 'number' && CLASS_COUNTS.includes(v.classes)) setClasses(v.classes);
      if (typeof v.reverse === 'boolean') setReverse(v.reverse);
      if (typeof v.hideAntarctica === 'boolean') setHideAntarctica(v.hideAntarctica);
      if (typeof v.graticule === 'boolean') setGraticule(v.graticule);
      if (typeof v.title === 'string') setTitle(v.title);
      if (typeof v.legendTitle === 'string') setLegendTitle(v.legendTitle);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const table = useMemo(() => (data.trim() === '' ? null : parseTable(data)), [data]);
  const guessed = useMemo(() => (table?.ok ? guessColumns(table.value) : null), [table]);
  const columnCount = table?.ok ? table.value.headers.length : 0;
  const cCol = countryCol !== null && countryCol < columnCount ? countryCol : (guessed?.country ?? 0);
  const vCol = valueCol !== null && valueCol < columnCount ? valueCol : (guessed?.value ?? 1);
  const joined = useMemo(() => (table?.ok ? joinTable(table.value, cCol, vCol) : null), [table, cCol, vCol]);

  const palette = paletteById(paletteId) ?? PALETTES[0];
  const info = projectionById(projectionId) ?? projectionById('equal-earth');
  const scale = useMemo(
    () => (joined && palette ? makeScale([...joined.values.values()], { method, classes, palette, reverse }) : null),
    [joined, palette, method, classes, reverse]
  );
  const map = useMemo(
    () => (shapes && info && scale && joined ? renderChoropleth({ shapes, projection: info, values: joined.values, scale, hideAntarctica, graticule }) : null),
    [shapes, info, scale, joined, hideAntarctica, graticule]
  );
  const missingCount = map ? map.countries.filter((c) => c.value === null).length : 0;
  const frame = map ? frameLayout(map, title) : null;

  // The country layer is the expensive part; build it once per map, not on every hover.
  const countryLayer = useMemo(
    () =>
      map ? (
        <g class="chor-countries">
          {map.countries.map((c) => (
            <path key={c.id} d={c.d} data-id={c.id} class={c.fill ? 'chor-country' : 'chor-country chor-country--missing'} style={c.fill ? `fill:${c.fill}` : undefined} />
          ))}
        </g>
      ) : null,
    [map]
  );
  const legendMarkup = useMemo(
    () => (scale && frame ? legendSvg(scale, legendTitle, frame.legend, missingCount, 'var(--text)', 'var(--text-muted)', 'var(--chor-missing)').join('') : ''),
    [scale, frame?.legend.x, frame?.legend.y, frame?.legend.width, legendTitle, missingCount]
  );

  const hoveredCountry = hovered && map ? map.countries.find((c) => c.id === hovered.id) : undefined;
  const span = scale ? scale.max - scale.min : 0;
  /** 1 = highest value, for the tooltip. */
  const rankOf = useMemo(() => new Map([...(joined?.values.entries() ?? [])].sort((a, b) => b[1] - a[1]).map(([id], i) => [id, i + 1])), [joined]);

  const exportSvg = map && scale ? exportChoroplethSvg(map, scale, title, legendTitle, missingCount) : '';
  const downloadPng = async () => {
    if (!frame || !exportSvg) return;
    setExportError(null);
    try {
      const blob = await rasterizeSvgToPng(exportSvg, frame.viewBox[2], frame.viewBox[3], { scale: PNG_SCALE, subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, 'choropleth-map.png');
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export a PNG of this map.'));
    }
  };

  const loadExample = () => {
    setData(CHOROPLETH_EXAMPLE);
    setCountryCol(null);
    setValueCol(null);
    setTitle(DEFAULT_TITLE);
    setLegendTitle(DEFAULT_LEGEND);
    setMethod('quantile');
    setClasses(5);
  };
  const clear = () => {
    setData('');
    setCountryCol(null);
    setValueCol(null);
    setTitle('');
    setLegendTitle('');
  };

  const problems: FindingItem[] = joined
    ? [
        ...joined.unmatched.map((p) => ({ id: `u-${p.row}`, severity: 'warning' as const, title: `Row ${p.row}: "${p.text}" is not a country on this map`, detail: 'Check the spelling, or use the ISO code (e.g. FRA or FR). Small islands and territories are not in the 1:110m outline.' })),
        ...joined.invalid.map((p) => ({ id: `i-${p.row}`, severity: 'warning' as const, title: `Row ${p.row}: no number`, detail: `${p.text} is not a number, so the country is left blank.` })),
        ...joined.duplicates.map((p) => ({ id: `d-${p.row}`, severity: 'info' as const, title: `Row ${p.row}: ${p.text} appears twice`, detail: 'Only the first value is used.' })),
      ].slice(0, MAX_PROBLEMS_SHOWN)
    : [];
  const problemTotal = joined ? joined.unmatched.length + joined.invalid.length + joined.duplicates.length : 0;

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
      <div class="tool-bar" role="group" aria-label="Example and sharing">
        <button type="button" class="btn" onClick={loadExample} title="Load approximate 2023 population figures for 66 countries">
          Load example
        </button>
        <span class="tool-bar__spacer" />
        <ShareLinkButton
          getState={(): ShareState => ({ data, countryCol, valueCol, projection: projectionId, palette: paletteId, method, classes, reverse, hideAntarctica, graticule, title, legendTitle })}
          describe="this map and its data"
        />
        <button type="button" class="btn" onClick={clear} disabled={data === ''} title="Clear the data and titles">
          Clear
        </button>
      </div>

      <div class="panes chor-panes">
        <div class="field chor-data">
          <label class="field__label" for="choropleth-input">
            <span>Data: a country column and a value column</span>
            {joined && (
              <span class="field__hint">
                {joined.values.size.toLocaleString('en-US')} countries matched
              </span>
            )}
          </label>
          <textarea
            id="choropleth-input"
            class={`textarea chor-input${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder={'country,value\nFrance,67.8\nDEU,84.5\nUS,340\n\nPaste CSV or tab-separated data copied from a spreadsheet, or drop a .csv file. Countries can be names or ISO codes.'}
            value={data}
            aria-invalid={table !== null && !table.ok}
            onInput={(event) => setData((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
          {table?.ok && (
            <div class="chor-columns">
              <label class="field">
                <span class="field__label">Country column</span>
                <select class="select" value={String(cCol)} onChange={(e) => setCountryCol(Number((e.target as HTMLSelectElement).value))}>
                  {table.value.headers.map((h, i) => (
                    <option key={`c${i}`} value={String(i)}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <label class="field">
                <span class="field__label">Value column</span>
                <select class="select" value={String(vCol)} onChange={(e) => setValueCol(Number((e.target as HTMLSelectElement).value))}>
                  {table.value.headers.map((h, i) => (
                    <option key={`v${i}`} value={String(i)}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <ErrorMessage message={table && !table.ok ? table.error : null} />
        </div>

        <div class="chor-map-col">
          <ErrorMessage message={loadError} />
          {map && frame ? (
            <div class="chor-map-wrap" ref={wrapRef}>
            <svg
              class="chor-map"
              viewBox={frame.viewBox.join(' ')}
              role="img"
              aria-label={`Choropleth map${title ? `: ${title}` : ''}, ${joined?.values.size ?? 0} countries with data`}
              onPointerMove={(event) => {
                const target = event.target instanceof Element ? event.target.closest('[data-id]') : null;
                const id = target?.getAttribute('data-id');
                const rect = wrapRef.current?.getBoundingClientRect();
                setHovered(id && rect ? { id, x: event.clientX - rect.left, y: event.clientY - rect.top } : null);
              }}
              onPointerLeave={() => setHovered(null)}
            >
              {title.trim() && (
                <text x={frame.viewBox[0] + 8} y={frame.titleY} class="chor-title">
                  {title.trim()}
                </text>
              )}
              <path class="chor-sphere" d={map.sphere} />
              {map.graticule && <path class="chor-graticule" d={map.graticule} />}
              {countryLayer}
              {hoveredCountry && <path class="chor-hover" d={hoveredCountry.d} />}
              <g class="chor-legend" dangerouslySetInnerHTML={{ __html: legendMarkup }} />
            </svg>
            {hoveredCountry && hovered && (
              <div class="chor-tooltip" role="tooltip" style={`left:${hovered.x}px;top:${hovered.y}px`}>
                <strong>{hoveredCountry.name}</strong>
                <span class="chor-tooltip__value tnum">
                  {hoveredCountry.value === null ? 'No data' : `${formatValue(hoveredCountry.value, span)}${legendTitle.trim() ? ` ${legendTitle.trim()}` : ''}`}
                </span>
                {hoveredCountry.value !== null && rankOf.has(hoveredCountry.id) && (
                  <span class="chor-tooltip__rank">
                    {ordinal(rankOf.get(hoveredCountry.id) ?? 0)} of {rankOf.size.toLocaleString('en-US')}
                  </span>
                )}
              </div>
            )}
            </div>
          ) : (
            !loadError && <p class="field__hint chor-loading">Loading the country outlines…</p>
          )}
          <span class="field__hint">Hover over a country to see its value and rank.</span>
        </div>
      </div>

      <div class="chor-settings">
        <label class="field">
          <span class="field__label">Projection</span>
          <select class="select" value={projectionId} aria-label="Projection" title="Equal-area projections (Equal Earth, Mollweide) are best for choropleths: big countries do not look more important than they are" onChange={(e) => setProjectionId((e.target as HTMLSelectElement).value)}>
            {projectionOptions}
          </select>
        </label>
        <label class="field">
          <span class="field__label">Colours</span>
          <select class="select" value={paletteId} aria-label="Colour scheme" onChange={(e) => setPaletteId((e.target as HTMLSelectElement).value)}>
            <optgroup label="Sequential (low to high)">
              {PALETTES.filter((p) => p.kind === 'sequential').map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Diverging (two extremes)">
              {PALETTES.filter((p) => p.kind === 'diverging').map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          </select>
          {palette && (
            <span class="chor-swatches" aria-hidden="true">
              {sampleColors(palette, method === 'continuous' ? 9 : classes, reverse).map((color) => (
                <span key={color} style={`background:${color}`} />
              ))}
            </span>
          )}
        </label>
        <label class="field">
          <span class="field__label">Classes</span>
          <select class="select" value={String(classes)} aria-label="Number of classes" disabled={method === 'continuous'} onChange={(e) => setClasses(Number((e.target as HTMLSelectElement).value))}>
            {CLASS_COUNTS.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div class="field chor-methods">
          <span class="field__label">Classification</span>
          <div class="seg" role="group" aria-label="Classification">
            {METHOD_IDS.map((id) => (
              <button key={id} type="button" class="seg__btn" aria-pressed={method === id} title={CLASS_METHODS[id].hint} onClick={() => setMethod(id)}>
                {CLASS_METHODS[id].label}
              </button>
            ))}
          </div>
          <span class="field__hint">{CLASS_METHODS[method].hint}</span>
        </div>
        <label class="field">
          <span class="field__label">Title</span>
          <input class="input" value={title} placeholder="No title" onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
        </label>
        <label class="field">
          <span class="field__label">Legend title</span>
          <input class="input" value={legendTitle} placeholder="Value" onInput={(e) => setLegendTitle((e.target as HTMLInputElement).value)} />
        </label>
        <div class="tool-bar chor-toggles">
          <label class="checkbox">
            <input type="checkbox" checked={reverse} onChange={(e) => setReverse((e.target as HTMLInputElement).checked)} />
            Reverse colours
          </label>
          <label class="checkbox" title="Antarctica takes up a lot of space and rarely has data; hiding it also crops the map">
            <input type="checkbox" checked={hideAntarctica} onChange={(e) => setHideAntarctica((e.target as HTMLInputElement).checked)} />
            Hide Antarctica
          </label>
          <label class="checkbox">
            <input type="checkbox" checked={graticule} onChange={(e) => setGraticule((e.target as HTMLInputElement).checked)} />
            Graticule
          </label>
        </div>
      </div>

      <div class="tool-bar">
        <CopyButton value={exportSvg} label="Copy SVG" describe="the map's SVG markup" />
        <DownloadButton value={exportSvg} filename="choropleth-map.svg" mimeType="image/svg+xml" label="Download SVG" describe="the map" />
        <button type="button" class="btn" onClick={() => void downloadPng()} disabled={!exportSvg} title="Save the map as a PNG image at twice the screen size">
          <span aria-hidden="true">⭳</span> Download PNG
        </button>
      </div>
      <ErrorMessage message={exportError} />

      {problems.length > 0 && (
        <section class="chor-section" aria-label="Rows that were not drawn">
          <p class="field__hint">
            {problemTotal.toLocaleString('en-US')} row{problemTotal === 1 ? '' : 's'} could not be placed on the map.
          </p>
          <FindingList items={problems} />
        </section>
      )}

      <style>{`
        @media (min-width: 62rem) { .chor-panes { grid-template-columns: 1fr 2fr; } }
        .chor-data { display: flex; flex-direction: column; gap: var(--space-2); }
        .chor-input { min-height: 22rem; }
        .chor-columns { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2); }
        .chor-map-col { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
        .chor-map {
          --chor-missing: var(--border);
          display: block; width: 100%; height: auto; border: 1px solid var(--border); border-radius: var(--radius-lg);
          background: var(--surface); font-family: var(--font-sans, system-ui, sans-serif);
        }
        .chor-loading { min-height: 20rem; display: flex; align-items: center; justify-content: center; border: 1px dashed var(--border); border-radius: var(--radius-lg); }
        .chor-sphere { fill: var(--bg); stroke: var(--border-strong); stroke-width: 1; }
        .chor-graticule { fill: none; stroke: var(--border); stroke-width: 0.6; }
        .chor-country { stroke: var(--surface); stroke-width: 0.5; }
        .chor-country--missing { fill: var(--chor-missing); }
        .chor-hover { fill: none; stroke: var(--text); stroke-width: 1.5; pointer-events: none; }
        .chor-title { font-size: 20px; font-weight: 600; fill: var(--text); }
        .chor-map-wrap { position: relative; }
        .chor-tooltip {
          position: absolute; transform: translate(12px, 12px); pointer-events: none; z-index: 1;
          display: flex; flex-direction: column; gap: 0.1rem; max-width: 18rem;
          padding: var(--space-1) var(--space-2); border: 1px solid var(--border); border-radius: var(--radius);
          background: var(--surface); color: var(--text); font-size: var(--text-sm); box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
        }
        .chor-tooltip__rank { color: var(--text-muted); font-size: var(--text-xs); }
        .chor-settings { display: grid; gap: var(--space-3); grid-template-columns: 1fr; }
        @media (min-width: 48rem) { .chor-settings { grid-template-columns: repeat(3, 1fr); } .chor-methods, .chor-toggles { grid-column: 1 / -1; } }
        .chor-swatches { display: flex; height: 0.5rem; border-radius: 999px; overflow: hidden; margin-top: var(--space-1); }
        .chor-swatches > span { flex: 1; }
        .chor-section { display: flex; flex-direction: column; gap: var(--space-2); }
      `}</style>
    </div>
  );
}
