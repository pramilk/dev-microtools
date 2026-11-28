import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Country50 } from '../lib/tools/data/countries50m';
import {
  CATEGORIES,
  type Category,
  DATA_SOURCES,
  DISCLAIMER,
  type DisputedArea,
  GROUND,
  MAP_COLORS,
  VIEWPOINTS,
  areaBbox,
  areasCsv,
  assignment,
  colorOf,
  differsFromGround,
  exportDisputedSvg,
  filterAreas,
  indexCountries,
  isViewpoint,
  mergedLayers,
  prepareAreas,
  readingFor,
  ringsPath,
  viewGroups,
} from '../lib/tools/disputedBorders';
import { type MapView, clientToMap, fitView, panView, unitsPerPixel, zoomView } from '../lib/tools/geoMap';
import { messageFrom } from '../lib/tools/result';
import { readShareStateFromLocation } from '../lib/shareLink';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';

const ASPECT = 2;
const ZOOM_STEP = 1.6;
const WHEEL_STEP = 1.25;
const CLICK_SLOP_PX = 4;
const MIN_WIDTH = 0.2;
const EXPORT_WIDTH = 1600;
const WORLD: MapView = fitView([-170, -56, 180, 74], ASPECT, 0);

/** The first is what Load example loads, and must match `example` in disputed-borders-map.mdx. */
const EXAMPLES: readonly { label: string; area: string; view: string }[] = [
  { label: 'Crimea, as Russia shows it', area: 'crimea', view: 'RU' },
  { label: 'Aksai Chin, as India shows it', area: 'aksai-chin', view: 'IN' },
  { label: 'Western Sahara, on the ground', area: 'w-sahara', view: '' },
  { label: 'Taiwan, as China shows it', area: 'taiwan', view: 'CN' },
  { label: 'Kuril Islands, as Japan shows them', area: 'kuril-is', view: 'JP' },
];

interface ShareState {
  area: string;
  view: string;
  merged?: boolean;
}

interface Loaded {
  countries: readonly Country50[];
  areas: DisputedArea[];
  countryPaths: { code: string; d: string; color: number }[];
  areaPaths: Map<string, string>;
}

interface Hover {
  x: number;
  y: number;
  area?: string;
  country?: string;
}

// A one-sided map with no dispute markings is not something to hand out as a file.
const ONE_MAP_NO_DOWNLOAD = 'Image downloads are off for this map style; switch to Highlight disputed areas to save one.';

export default function DisputedBordersMap() {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewpoint, setViewpoint] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [onlyDiffering, setOnlyDiffering] = useState(false);
  const [merged, setMerged] = useState(false);
  const [map, setMap] = useState<MapView>(WORLD);
  const [hover, setHover] = useState<Hover | null>(null);
  const [exampleIndex, setExampleIndex] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; view: MapView; moved: boolean } | null>(null);
  const dragged = useRef(false);
  /** An area asked for (example or shared link) before the data arrived. */
  const pending = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([import('../lib/tools/data/countries50m'), import('../lib/tools/data/disputedAreas')]).then(
      ([countries, disputed]) => {
        if (!live) return;
        const areas = prepareAreas(disputed.DISPUTED_AREAS);
        setData({
          countries: countries.COUNTRIES_50M,
          areas,
          countryPaths: countries.COUNTRIES_50M.map((c) => ({ code: c.code, d: ringsPath(c.rings), color: c.color })),
          areaPaths: new Map(areas.map((a) => [a.id, ringsPath(a.rings)])),
        });
      },
      (error: unknown) => live && setLoadError(`The map data could not be loaded: ${messageFrom(error, 'unknown error')}`)
    );
    return () => {
      live = false;
    };
  }, []);

  const index = useMemo(() => indexCountries(data?.countries ?? []), [data]);

  const focus = (id: string, areas: DisputedArea[] | undefined = data?.areas) => {
    setSelected(id);
    const area = areas?.find((a) => a.id === id);
    if (area) setMap(fitView(areaBbox(area), ASPECT, 0.4));
    else pending.current = id;
  };

  useEffect(() => {
    if (data && pending.current) {
      focus(pending.current, data.areas);
      pending.current = null;
    }
  }, [data]);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const { area, view, merged: oneMap } = restored.value;
      if (typeof oneMap === 'boolean') setMerged(oneMap);
      if (isViewpoint(view)) setViewpoint(view);
      if (typeof area === 'string' && area) {
        setSelected(area);
        pending.current = area;
      }
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const shown = useMemo(
    () => (data ? filterAreas(data.areas, { query, category, view: viewpoint, onlyDiffering }, index) : []),
    [data, query, category, viewpoint, onlyDiffering, index]
  );
  const area = data?.areas.find((a) => a.id === selected) ?? null;
  const viewName = VIEWPOINTS.find((v) => v.code === viewpoint)?.name ?? GROUND.name;

  // Memoised as vnodes so panning (a viewBox change) never re-diffs the paths.
  const countryLayer = useMemo(
    () => (
      <g class="db-countries">
        {data?.countryPaths.map((c) => (
          <path key={c.code} class={`db-country db-c${c.color}`} d={c.d} data-country={c.code} />
        ))}
      </g>
    ),
    [data]
  );
  const areaLayer = useMemo(
    () => (
      <g class="db-areas">
        {shown.map((a) => (
          <path
            key={a.id}
            class={`db-area db-c${colorOf(assignment(a, viewpoint, index).country, index)}${differsFromGround(a, viewpoint, index) ? ' db-area--differs' : ''}`}
            d={data?.areaPaths.get(a.id) ?? ''}
            data-area={a.id}
          />
        ))}
      </g>
    ),
    [shown, viewpoint, index, data]
  );

  // The whole map as the viewpoint draws it: every area, whatever the list is filtered to.
  const mergedLayer = useMemo(() => {
    if (!data || !merged) return null;
    const { fills, owners } = mergedLayers(data.areas, viewpoint, index);
    return (
      <g class="db-merged">
        {fills.map((f) => (
          <path key={`edge-${f.id}`} class="db-edge" d={data.areaPaths.get(f.id) ?? ''} />
        ))}
        {data.countryPaths
          .filter((c) => owners.includes(c.code))
          .map((c) => (
            <path key={c.code} class={`db-c${c.color}`} d={c.d} data-country={c.code} />
          ))}
        {fills.map((f) => (
          <path key={f.id} class={`db-fill db-c${colorOf(f.country, index)}`} d={data.areaPaths.get(f.id) ?? ''} data-area={f.id} />
        ))}
      </g>
    );
  }, [data, merged, viewpoint, index]);

  const rect = () => svgRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 };

  const zoomBy = (factor: number, anchor?: [number, number]) =>
    setMap((v) => {
      const width = Math.max(MIN_WIDTH, Math.min(WORLD.width, v.width / factor));
      return zoomView(v, v.width / width, anchor);
    });

  const wheel = useRef<(event: WheelEvent) => void>(() => {});
  wheel.current = (event) => {
    // Zoomed all the way out, let a further scroll down move the page.
    if (event.deltaY > 0 && map.width >= WORLD.width) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP, clientToMap(rect(), map, event.clientX, event.clientY));
  };
  useEffect(() => {
    const element = svgRef.current;
    const listen = (event: WheelEvent) => wheel.current(event);
    element?.addEventListener('wheel', listen, { passive: false });
    return () => element?.removeEventListener('wheel', listen);
  }, []);

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    dragged.current = false;
    drag.current = { x: event.clientX, y: event.clientY, view: map, moved: false };
  };

  const handlePointerMove = (event: PointerEvent) => {
    const d = drag.current;
    if (d) {
      const dx = event.clientX - d.x;
      const dy = event.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < CLICK_SLOP_PX) return;
      if (!d.moved) {
        d.moved = dragged.current = true;
        svgRef.current?.setPointerCapture?.(event.pointerId);
        setHover(null);
      }
      const scale = unitsPerPixel(rect(), d.view);
      setMap(panView(d.view, -dx * scale, -dy * scale));
      return;
    }
    const target = event.target instanceof Element ? event.target.closest('[data-area], [data-country]') : null;
    const box = wrapRef.current?.getBoundingClientRect();
    if (!target || !box) {
      setHover(null);
      return;
    }
    setHover({
      x: event.clientX - box.left,
      y: event.clientY - box.top,
      area: target.getAttribute('data-area') ?? undefined,
      country: target.getAttribute('data-country') ?? undefined,
    });
  };

  const handleClick = (event: MouseEvent) => {
    if (dragged.current) return;
    const target = event.target instanceof Element ? event.target.closest('[data-area]') : null;
    setSelected(target?.getAttribute('data-area') ?? null);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const step = map.width * 0.12;
    const pans: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const pan = pans[event.key];
    if (pan) setMap((v) => panView(v, pan[0], pan[1]));
    else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
    else if (event.key === '-' || event.key === '_') zoomBy(1 / ZOOM_STEP);
    else if (event.key === '0') setMap(WORLD);
    else if (event.key === 'Escape') setSelected(null);
    else return;
    event.preventDefault();
  };

  const loadExample = (i: number = exampleIndex) => {
    const chosen = EXAMPLES[i];
    if (!chosen) return;
    setExampleIndex(i);
    setViewpoint(chosen.view);
    setQuery('');
    setCategory('');
    setOnlyDiffering(false);
    setMerged(false);
    focus(chosen.area);
  };

  const reset = () => {
    setViewpoint('');
    setSelected(null);
    setQuery('');
    setCategory('');
    setOnlyDiffering(false);
    setMerged(false);
    setMap(WORLD);
    pending.current = null;
  };

  const download = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    downloadUrl(url, filename);
    URL.revokeObjectURL(url);
  };

  const buildSvg = () => ({
    height: EXPORT_WIDTH / ASPECT,
    svg: exportDisputedSvg({
      view: map,
      width: EXPORT_WIDTH,
      height: EXPORT_WIDTH / ASPECT,
      countries: data?.countryPaths ?? [],
      areas: shown.map((a) => ({ d: data?.areaPaths.get(a.id) ?? '', color: colorOf(assignment(a, viewpoint, index).country, index), selected: a.id === selected })),
      caption: `${viewpoint ? `As shown by ${viewName}` : viewName} · Natural Earth data · dashed outlines are disputed areas`,
    }),
  });

  const saveImage = async (kind: 'svg' | 'png') => {
    setExportError(null);
    try {
      const { svg, height } = buildSvg();
      const blob =
        kind === 'svg'
          ? new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
          : await rasterizeSvgToPng(svg, EXPORT_WIDTH, height, { subject: 'map' });
      download(blob, `disputed-borders.${kind}`);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export this map.'));
    }
  };

  const assigned = area ? assignment(area, viewpoint, index) : null;
  const ground = area ? assignment(area, '', index) : null;
  const groups = area ? viewGroups(area, index) : [];
  const details = area
    ? [
        area.name,
        area.description,
        `On the ground: ${ground?.label}`,
        ...(viewpoint ? [`Shown by ${viewName} as: ${assigned?.label}`] : []),
        ...groups.map((g) => `${g.label}: ${g.views.join(', ')}`),
        ...readingFor(area.id).map((s) => `${s.title}: ${s.url}`),
        `Disclaimer: ${DISCLAIMER.short}`,
      ].join('\n')
    : '';

  const hoveredArea = hover?.area ? data?.areas.find((a) => a.id === hover.area) : undefined;
  const hoveredCountry = hover?.country ? index.get(hover.country) : undefined;
  const tooltip =
    hover && hoveredArea
      ? merged
        ? // Drawn as one map, an area reads as part of its country, as it would on that map.
          { title: assignment(hoveredArea, viewpoint, index).label, detail: '' }
        : { title: hoveredArea.name, detail: `${viewpoint ? `${viewName} view` : 'On the ground'}: ${assignment(hoveredArea, viewpoint, index).label}` }
      : hover && hoveredCountry
        ? { title: hoveredCountry.name, detail: '' }
        : null;

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Examples and sharing">
        <button type="button" class="btn" onClick={() => loadExample()} title="Load the selected example">
          Load example
        </button>
        <select
          class="select"
          style="width:auto"
          value={String(exampleIndex)}
          aria-label="Example to load"
          title="Choosing an example loads it"
          onChange={(event) => loadExample(Number((event.target as HTMLSelectElement).value))}
        >
          {EXAMPLES.map((e, i) => (
            <option key={e.label} value={String(i)}>
              {e.label}
            </option>
          ))}
        </select>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={(): ShareState => ({ area: selected ?? '', view: viewpoint, merged })} describe="this view" />
        <button type="button" class="btn" onClick={reset} title="Show the whole world with no filters">
          Reset
        </button>
      </div>

      <div class="db-controls">
        <label class="field">
          <span class="field__label">View the world as shown by</span>
          <select
            class="select"
            value={viewpoint}
            aria-label="Viewpoint"
            title="Natural Earth's record of which country each national viewpoint assigns a disputed area to"
            onChange={(event) => setViewpoint((event.target as HTMLSelectElement).value)}
          >
            {VIEWPOINTS.map((v) => (
              <option key={v.code} value={v.code}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span class="field__label">Map style</span>
          <select
            class="select"
            value={merged ? 'one' : 'disputes'}
            aria-label="Map style"
            title="Draw as one map redraws the whole world the way the chosen viewpoint shows it, with no dispute markings"
            onChange={(event) => setMerged((event.target as HTMLSelectElement).value === 'one')}
          >
            <option value="disputes">Highlight disputed areas</option>
            <option value="one">Draw as one map</option>
          </select>
        </label>
        <label class="field">
          <span class="field__label">Kind of dispute</span>
          <select class="select" value={category} onChange={(event) => setCategory((event.target as HTMLSelectElement).value as Category | '')}>
            <option value="">All kinds</option>
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label class="field db-controls__search">
          <span class="field__label">Find an area or country</span>
          <input class="input" type="search" value={query} placeholder="Kashmir, Spain, Asia…" onInput={(event) => setQuery((event.target as HTMLInputElement).value)} />
        </label>
        <label class="checkbox" title="Show only the areas this viewpoint assigns differently from who holds them">
          <input type="checkbox" checked={onlyDiffering} disabled={viewpoint === ''} onChange={(event) => setOnlyDiffering((event.target as HTMLInputElement).checked)} />
          Only where this view differs
        </label>
      </div>

      <ErrorMessage message={loadError} />

      <div class="msg msg--warning db-disclaimer" role="note" aria-label="Disclaimer">
        <span class="msg__icon" aria-hidden="true">
          !
        </span>
        <div>
          <strong>{DISCLAIMER.title}</strong>
          <ul>
            {DISCLAIMER.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      </div>

      <div class="field">
        <div class="field__label">
          <span>{viewpoint ? `The world as shown by ${viewName}` : 'Disputed areas and who holds them'}</span>
          <span class="tool-bar__group">
            <button type="button" class="btn" onClick={() => zoomBy(1 / ZOOM_STEP)} title="Zoom out (−)">
              <span aria-hidden="true">−</span>
              <span class="sr-only">Zoom out</span>
            </button>
            <button type="button" class="btn" onClick={() => zoomBy(ZOOM_STEP)} title="Zoom in (+)">
              <span aria-hidden="true">+</span>
              <span class="sr-only">Zoom in</span>
            </button>
            <button type="button" class="btn" onClick={() => setMap(WORLD)} title="Show the whole world (0)">
              World
            </button>
            <button type="button" class="btn" onClick={() => void saveImage('svg')} disabled={!data || merged} title={merged ? ONE_MAP_NO_DOWNLOAD : 'Download the current view as an SVG image'}>
              <span aria-hidden="true">⭳</span> SVG
            </button>
            <button type="button" class="btn" onClick={() => void saveImage('png')} disabled={!data || merged} title={merged ? ONE_MAP_NO_DOWNLOAD : 'Download the current view as a PNG image'}>
              <span aria-hidden="true">⭳</span> PNG
            </button>
          </span>
        </div>
        <div class="db-wrap" ref={wrapRef}>
          <svg
            ref={svgRef}
            class="db-map"
            viewBox={`${map.x} ${map.y} ${map.width} ${map.height}`}
            role="img"
            aria-label={`Map of ${shown.length} disputed areas. Arrow keys pan, plus and minus zoom, 0 shows the world, Escape clears the selection.`}
            // Lower case on purpose: Preact sets SVG attributes verbatim, and "tabIndex" is ignored there.
            tabindex={0}
            onKeyDown={handleKeyDown}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onPointerLeave={() => setHover(null)}
            onClick={handleClick}
          >
            {countryLayer}
            {merged ? mergedLayer : areaLayer}
            {area && <path class="db-selected" d={data?.areaPaths.get(area.id) ?? ''} />}
          </svg>
          {!data && !loadError && <p class="db-loading field__hint">Loading the map…</p>}
          {tooltip && hover && (
            <div class="db-tooltip" role="tooltip" style={{ left: `${hover.x + 12}px`, top: `${hover.y + 12}px` }}>
              <strong>{tooltip.title}</strong>
              {tooltip.detail && <span>{tooltip.detail}</span>}
            </div>
          )}
        </div>
        {merged && (
          <span class="field__hint">
            Drawn as {viewpoint ? `${viewName}'s viewpoint` : 'control on the ground'} shows it: no dispute markings. Grey areas are shown with no single country. {ONE_MAP_NO_DOWNLOAD}
          </span>
        )}
        <span class="db-legend field__hint" hidden={merged}>
          <span>
            <i class="db-key" aria-hidden="true" /> Disputed area, coloured as the country it is shown with
          </span>
          <span>
            <i class="db-key db-key--none" aria-hidden="true" /> Grey: shown with no single country
          </span>
          {viewpoint && (
            <span>
              <i class="db-key db-key--differs" aria-hidden="true" /> Solid outline: differs from control on the ground
            </span>
          )}
        </span>
        <span class="field__hint">
          {DISCLAIMER.short}
        </span>
        <span class="field__hint">
          Source:{' '}
          {DATA_SOURCES.map((s, i) => (
            <span key={s.url}>
              {i > 0 && ' · '}
              <a href={s.url} target="_blank" rel="noopener noreferrer">
                {s.title}
              </a>
            </span>
          ))}
          . Select an area for its further reading.
        </span>
      </div>
      <ErrorMessage message={exportError} />

      {area && assigned && ground && (
        <section class="db-card" aria-label="Selected area">
          <div class="field__label">
            <h3>{area.name}</h3>
            <span class="tool-bar__group">
              <button type="button" class="btn" onClick={() => focus(area.id)}>
                Zoom to it
              </button>
              <CopyButton value={details} label="Copy details" describe="details" />
            </span>
          </div>
          <p>{area.description}</p>
          <dl>
            <dt>On the ground</dt>
            <dd>{ground.label}</dd>
            {viewpoint && (
              <>
                <dt>Shown by {viewName} as</dt>
                <dd>{assigned.label}</dd>
              </>
            )}
          </dl>
          <h4>How each viewpoint shows it</h4>
          <ul>
            {groups.map((g) => (
              <li key={g.label}>
                <strong>{g.label}</strong>: {g.views.join(', ')}
              </li>
            ))}
          </ul>
          <h4>Sources and further reading</h4>
          <ul>
            {readingFor(area.id).map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>{' '}
                <span class="field__hint">Wikipedia</span>
              </li>
            ))}
            {DATA_SOURCES.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && (
        <div class="field">
          <div class="field__label">
            <span aria-live="polite">
              {shown.length} of {data.areas.length} areas
            </span>
            <span class="tool-bar__group">
              <CopyButton value={shown.length ? areasCsv(shown, viewpoint, index) : ''} label="Copy CSV" describe="list" />
              <button
                type="button"
                class="btn"
                disabled={shown.length === 0}
                onClick={() => download(new Blob([areasCsv(shown, viewpoint, index)], { type: 'text/csv;charset=utf-8' }), 'disputed-areas.csv')}
              >
                Download CSV
              </button>
            </span>
          </div>
          {shown.length === 0 ? (
            <p class="field__hint">No area matches. Clear the search or choose "All kinds".</p>
          ) : (
            <div class="db-table" role="region" aria-label="Disputed areas">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Area</th>
                    <th scope="col">Situation</th>
                    <th scope="col">{viewpoint ? `Shown by ${viewName} as` : 'On the ground'}</th>
                    <th scope="col">Read more</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((a) => (
                    <tr key={a.id} class={a.id === selected ? 'db-row--selected' : ''}>
                      <td>
                        <button type="button" class="db-link" aria-pressed={a.id === selected} onClick={() => focus(a.id)}>
                          {a.name}
                        </button>
                      </td>
                      <td>{a.description}</td>
                      <td>{assignment(a, viewpoint, index).label}</td>
                      <td>
                        {readingFor(a.id)
                          .slice(0, 1)
                          .map((s) => (
                            <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" aria-label={`Wikipedia article about ${a.name}`}>
                              Wikipedia
                            </a>
                          ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <style>{`
        .db-disclaimer { margin: 0; align-items: flex-start; }
        .db-disclaimer ul { margin: var(--space-1) 0 0; padding-left: var(--space-5); }
        .db-controls { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; }
        .db-controls > .field { margin: 0; }
        .db-controls__search { flex: 1 1 14rem; }
        .db-wrap { position: relative; }
        .db-map { display: block; width: 100%; height: auto; aspect-ratio: 2; background: #eaf2f8; border: 1px solid var(--border); border-radius: var(--radius-lg); cursor: grab; touch-action: none; }
        .db-map:active { cursor: grabbing; }
        .db-map path { vector-effect: non-scaling-stroke; stroke-linejoin: round; }
        :root[data-theme='dark'] .db-map { background: #c3d6e6; }
        @media (prefers-color-scheme: dark) { :root:not([data-theme='light']) .db-map { background: #c3d6e6; } }
        /* The map keeps its own light colours in both themes, like a printed map. */
        .db-c0 { fill: #b5bcc6; }
        ${MAP_COLORS.map((c, i) => `.db-c${i + 1} { fill: ${c}; }`).join('\n        ')}
        .db-country { stroke: #6b7480; stroke-width: 0.6px; }
        .db-legend[hidden] { display: none; }
        .db-edge { fill: none; stroke: #6b7480; stroke-width: 1.8px; }
        /* A hairline in its own colour hides slivers where the two data resolutions disagree. */
        .db-fill { stroke-width: 0.6px; cursor: pointer; }
        .db-fill.db-c0 { stroke: #b5bcc6; }
        ${MAP_COLORS.map((c, i) => `.db-fill.db-c${i + 1} { stroke: ${c}; }`).join('\n        ')}
        .db-area { stroke: #a3211a; stroke-width: 1.4px; stroke-dasharray: 5 3; cursor: pointer; }
        .db-area:hover { filter: brightness(0.92); }
        .db-area--differs { stroke-dasharray: none; stroke-width: 2.2px; }
        .db-selected { fill: none; stroke: #0f151c; stroke-width: 3px; pointer-events: none; }
        .db-loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; margin: 0; }
        .db-tooltip { position: absolute; z-index: 1; pointer-events: none; display: flex; flex-direction: column; max-width: 18rem; padding: var(--space-2) var(--space-3); background: var(--surface); color: var(--text); border: 1px solid var(--border-strong); border-radius: var(--radius); box-shadow: var(--shadow); font-size: var(--text-sm); }
        .db-legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); }
        .db-key { display: inline-block; width: 1.1rem; height: 0.7rem; vertical-align: -1px; background: #f2d5a8; border: 1.5px dashed #a3211a; }
        .db-key--none { background: #b5bcc6; }
        .db-key--differs { border-style: solid; border-width: 2px; }
        .db-card { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); padding: var(--space-4); }
        .db-card h3, .db-card h4 { margin: 0; }
        .db-card h4 { margin-top: var(--space-3); font-size: var(--text-sm); }
        .db-card dl { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-1) var(--space-4); margin: 0; }
        .db-card dt { color: var(--text-muted); }
        .db-card dd { margin: 0; font-weight: 600; }
        .db-card ul { margin: var(--space-1) 0 0; padding-left: var(--space-5); }
        .db-table { overflow: auto; max-height: 26rem; }
        .db-table table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
        .db-table th, .db-table td { padding: var(--space-2); text-align: left; vertical-align: top; border-bottom: 1px solid var(--border); }
        .db-row--selected { background: var(--accent-subtle); }
        .db-link { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-weight: 600; text-align: left; cursor: pointer; text-decoration: underline; }
      `}</style>
    </div>
  );
}
