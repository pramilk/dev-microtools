import { useEffect, useMemo, useState } from 'preact/hooks';
import { landOf, zoomOverlayAt } from '../lib/tools/antipode';
import type { Eclipse, Grid, LocalEclipse, PathPoint } from '../lib/tools/eclipse';
import {
  type Base,
  KIND_LABEL,
  MAP_H,
  MAP_W,
  ZONES,
  drawCentralPath,
  exportEclipseSvg,
  formatSeconds,
  longDate,
  mapXY,
  renderBase,
  zonePaths,
} from '../lib/tools/eclipseMap';
import { formatLatLon } from '../lib/tools/geoCoordinates';
import { MAX_ZOOM, MIN_ZOOM, type PanelView, fullView, panPanel, viewBoxOf, zoomPanel } from '../lib/tools/mapProjections';
import { guessZone, resolvePlace } from '../lib/tools/places';
import { messageFrom } from '../lib/tools/result';
import { clockTime } from '../lib/tools/sunMap';
import { formatOffset, offsetMinutesAt } from '../lib/tools/timeZone';
import { readShareStateFromLocation } from '../lib/shareLink';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { PlaceField } from './shared/PlaceField';
import { ResultRows, type ResultRow } from './shared/ResultRows';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';
import { WHEEL_STEP, ZoomControls, toBox, useDrag, useWheel, viewKeys } from './shared/zoomPan';

/** The astronomy library is the heavy part, so it arrives after the page. */
type Engine = typeof import('../lib/tools/eclipse');

const FIRST_YEAR = 1950;
const LAST_YEAR = 2100;
const MINUTE = 60_000;
const DAY = 86_400_000;

/** The first is what Load example loads, and must match `example` in solar-eclipse-map.mdx. */
const EXAMPLES: readonly { label: string; id: string; place: string }[] = [
  { label: 'April 2024 from Dallas', id: '2024-04-08', place: '32.78, -96.80' },
  { label: 'August 2027 from Luxor', id: '2027-08-02', place: '25.69, 32.64' },
  { label: 'August 2026 from Reykjavik', id: '2026-08-12', place: 'Reykjavik, Iceland' },
  { label: 'August 1999 from London', id: '1999-08-11', place: 'London, United Kingdom' },
];

interface ShareState {
  id: string;
  place: string;
}

interface Drawn {
  eclipse: Eclipse;
  coverage: Grid;
  path: PathPoint[];
}

/** The two discs as they appear from the chosen place, the Sun fixed in the middle. */
function Discs({ x, y, radius, covered }: { x: number; y: number; radius: number; covered: number }) {
  const unit = 34;
  return (
    <svg class="ecl-discs" viewBox="-110 -80 220 160" role="img" aria-label={`The Sun with ${Math.round(covered * 100)}% of its disc covered by the Moon`}>
      <rect x="-110" y="-80" width="220" height="160" class={covered > 0.999 ? 'ecl-sky ecl-sky--dark' : 'ecl-sky'} />
      {covered > 0.999 && <circle r={unit * 1.6} class="ecl-corona" />}
      <circle r={unit} class="ecl-sun" />
      <circle cx={x * unit} cy={-y * unit} r={radius * unit} class="ecl-moon" />
    </svg>
  );
}

export default function SolarEclipseMap() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [eclipses, setEclipses] = useState<Eclipse[]>([]);
  const [base, setBase] = useState<Base | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [text, setText] = useState('');
  const [offset, setOffset] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<PanelView>(() => fullView(MAP_W, MAP_H));
  const [exampleIndex, setExampleIndex] = useState(0);
  const [search, setSearch] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    Promise.all([import('../lib/tools/eclipse'), import('../lib/tools/data/worldCountries110m')]).then(
      ([module, countries]) => {
        if (!live) return;
        const list = module.listEclipses(FIRST_YEAR, LAST_YEAR);
        setEngine(() => module);
        setEclipses(list);
        setBase(renderBase(landOf(countries.WORLD_COUNTRIES)));
        setSelected((current) => current || (list.find((e) => e.peak > Date.now() - DAY) ?? list[list.length - 1])?.id || '');
      },
      (error: unknown) => live && setLoadError(`The eclipse calculator could not be loaded: ${messageFrom(error, 'unknown error')}`)
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const { id, place } = restored.value;
      if (typeof id === 'string' && id) setSelected(id);
      if (typeof place === 'string') setText(place);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const eclipse = eclipses.find((e) => e.id === selected) ?? null;

  // Drawn after a frame, so the page shows the new choice before the calculation runs.
  useEffect(() => {
    setOffset(null);
    setPlaying(false);
    setSearch(null);
    if (!engine || !eclipse) return;
    const timer = setTimeout(() => setDrawn({ eclipse, coverage: engine.coverageGrid(eclipse), path: engine.centralPath(eclipse) }), 0);
    return () => clearTimeout(timer);
  }, [engine, eclipse?.id]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setOffset((o) => ((o ?? -180) >= 180 ? -180 : (o ?? -180) + 5)), 120);
    return () => clearInterval(timer);
  }, [playing]);

  const current = drawn && drawn.eclipse.id === selected ? drawn : null;
  const resolved = useMemo(() => resolvePlace(text), [text]);
  const place = text.trim() !== '' && resolved.ok ? resolved.value : null;
  const placeError = text.trim() !== '' && !resolved.ok ? resolved.error : null;
  const zone = place ? (place.zone ?? guessZone(place).zone) : 'UTC';
  const time = (ms: number) => clockTime(ms, zone);

  const zones = useMemo(() => (current ? zonePaths(current.coverage) : []), [current]);
  const path = useMemo(() => drawCentralPath(current?.path ?? []), [current]);
  const shadow = useMemo(
    () => (engine && eclipse && offset !== null ? zonePaths(engine.instantGrid(eclipse.peak + offset * MINUTE), [0.001, 0.5, 0.9]) : []),
    [engine, eclipse?.id, offset]
  );
  const shadowCentre = useMemo(() => (engine && eclipse && offset !== null ? engine.axisPoint(engine.skyAt(eclipse.peak + offset * MINUTE)) : null), [engine, eclipse?.id, offset]);

  const local: LocalEclipse | null = useMemo(
    () => (engine && eclipse && place ? engine.localEclipse(eclipse, place) : null),
    [engine, eclipse?.id, place?.lat, place?.lon]
  );

  // The picture follows the time slider, or the moment of maximum.
  const discTime = eclipse && local ? (offset !== null ? eclipse.peak + offset * MINUTE : local.max.ms) : null;
  const disc = useMemo(() => (engine && place && discTime !== null ? engine.discView(discTime, place) : null), [engine, place?.lat, place?.lon, discTime]);
  const covered = useMemo(
    () => (engine && place && discTime !== null ? engine.obscuration(engine.sighting(engine.skyAt(discTime), engine.groundAt(place))) : 0),
    [engine, place?.lat, place?.lon, discTime]
  );

  const peakPoint = current ? current.path.reduce<PathPoint | null>((best, p) => (!best || Math.abs(p.ms - current.eclipse.peak) < Math.abs(best.ms - current.eclipse.peak) ? p : best), null) : null;

  const facts: ResultRow[] = eclipse
    ? [
        { label: 'Eclipse', value: `${KIND_LABEL[eclipse.kind]} solar eclipse, ${longDate(eclipse.peak)}` },
        { label: 'Greatest eclipse', value: `${clockTime(eclipse.peak, 'UTC')} UTC`, hint: eclipse.greatest ? `At ${formatLatLon(eclipse.greatest, 2)}` : 'The Moon’s central shadow misses the Earth' },
        ...(peakPoint && eclipse.kind !== 'partial'
          ? [{ label: `Width of the ${eclipse.kind === 'total' ? 'path of totality' : 'ring path'}`, value: `${Math.round(peakPoint.width)} km`, hint: 'Near greatest eclipse' }]
          : []),
      ]
    : [];

  const seen = (c: { ms: number; altitude: number }) => `${time(c.ms)}${c.altitude <= 0 ? ' (below the horizon)' : ''}`;
  const localRows: ResultRow[] =
    local && place
      ? [
          { label: 'From here', value: local.kind === 'partial' ? 'Partial eclipse' : `${KIND_LABEL[local.kind]} eclipse`, hint: `${Math.round(local.obscuration * 1000) / 10}% of the Sun’s disc covered at most` },
          { label: 'Starts', value: seen(local.start) },
          ...(local.centralStart && local.centralEnd
            ? [
                {
                  label: local.kind === 'total' ? 'Totality' : 'Ring',
                  value: `${time(local.centralStart.ms)} to ${time(local.centralEnd.ms)}`,
                  hint: `Lasts ${formatSeconds(local.centralEnd.ms - local.centralStart.ms)}`,
                },
              ]
            : []),
          { label: 'Maximum', value: seen(local.max), hint: `Sun ${local.max.altitude.toFixed(0)}° above the horizon` },
          { label: 'Ends', value: seen(local.end) },
        ]
      : [];

  const summary = [...facts, ...localRows].map((r) => `${r.label}: ${r.value}`).join('\n') + (place ? `\nPlace: ${place.name}, times in ${zone}` : '');

  const position = eclipses.findIndex((e) => e.id === selected);
  const step = (by: number) => {
    const next = eclipses[position + by];
    if (next) setSelected(next.id);
  };

  const loadExample = (i: number = exampleIndex) => {
    const chosen = EXAMPLES[i];
    if (!chosen) return;
    setExampleIndex(i);
    setSelected(chosen.id);
    setText(chosen.place);
  };

  const reset = () => {
    setText('');
    setOffset(null);
    setPlaying(false);
    setSearch(null);
    setView(fullView(MAP_W, MAP_H));
    setSelected((eclipses.find((e) => e.peak > now - DAY) ?? eclipses[eclipses.length - 1])?.id ?? '');
  };

  const findTotality = () => {
    if (!engine || !place) return;
    setSearch('Searching…');
    setTimeout(() => {
      const next = engine.nextCentral(place, Date.now());
      const match = next ? eclipses.find((e) => Math.abs(e.peak - next.max.ms) < DAY) : undefined;
      if (match) setSelected(match.id);
      // Set after the selection effect has cleared the message.
      setTimeout(
        () =>
          setSearch(
            next
              ? `The next total eclipse at ${place.name} is on ${longDate(next.max.ms)}.${match ? '' : ` That is beyond ${LAST_YEAR}, the end of the list.`}`
              : `No total eclipse was found for ${place.name} in the search range.`
          ),
        50
      );
    }, 0);
  };

  const box = viewBoxOf(view, MAP_W, MAP_H);
  const { zoom } = view;
  const zoomBy = (factor: number) => setView((v) => zoomPanel(v, factor, MAP_W, MAP_H));
  const move = (dx: number, dy: number) => setView((v) => panPanel(v, -dx, -dy, MAP_W, MAP_H));
  const fit = () => setView(fullView(MAP_W, MAP_H));
  const drag = useDrag(box.width, move);
  const mapRef = useWheel((event) => {
    if (event.deltaY > 0 && zoom <= MIN_ZOOM) return;
    event.preventDefault();
    const xy = mapRef.current ? toBox(mapRef.current, box, event.clientX, event.clientY) : null;
    if (xy) setView((v) => zoomOverlayAt(v, event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP, xy[0], xy[1]));
  });

  const pick = (event: MouseEvent) => {
    if (drag.wasDrag()) return;
    const xy = toBox(event.currentTarget as Element, box, event.clientX, event.clientY);
    if (!xy || xy[0] < 0 || xy[1] < 0 || xy[0] > MAP_W || xy[1] > MAP_H) return;
    setText(`${(90 - (xy[1] / MAP_H) * 180).toFixed(2)}, ${((xy[0] / MAP_W) * 360 - 180).toFixed(2)}`);
  };

  const save = async (kind: 'svg' | 'png') => {
    setExportError(null);
    if (!base || !current) return;
    try {
      const svg = exportEclipseSvg({
        base,
        zones,
        path,
        greatest: current.eclipse.greatest,
        place,
        caption: `${KIND_LABEL[current.eclipse.kind]} solar eclipse of ${longDate(current.eclipse.peak)}`,
      });
      const blob =
        kind === 'svg' ? new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }) : await rasterizeSvgToPng(svg, MAP_W, MAP_H, { scale: 2, subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `solar-eclipse-${current.eclipse.id}.${kind}`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export this map.'));
    }
  };

  const marker = (p: { lat: number; lon: number }, cls: string, r: number) => {
    const [x, y] = mapXY(p);
    return <circle class={cls} cx={x} cy={y} r={r / zoom} />;
  };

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
        <ShareLinkButton getState={(): ShareState => ({ id: selected, place: text })} describe="this eclipse and place" />
        <button type="button" class="btn" onClick={reset} title="Back to the next eclipse, with no place">
          Clear
        </button>
      </div>

      <div class="ecl-controls">
        <label class="field ecl-controls__pick">
          <span class="field__label">Eclipse</span>
          <select class="select" value={selected} aria-label="Eclipse" disabled={eclipses.length === 0} onChange={(event) => setSelected((event.target as HTMLSelectElement).value)}>
            {eclipses.map((e) => (
              <option key={e.id} value={e.id}>
                {longDate(e.peak)} · {KIND_LABEL[e.kind]}
                {e.peak < now ? '' : ' (to come)'}
              </option>
            ))}
          </select>
        </label>
        <span class="tool-bar__group">
          <button type="button" class="btn" onClick={() => step(-1)} disabled={position <= 0}>
            ‹ Previous
          </button>
          <button type="button" class="btn" onClick={() => step(1)} disabled={position < 0 || position >= eclipses.length - 1}>
            Next ›
          </button>
        </span>
      </div>

      <PlaceField id="eclipse-place" label="Your place (optional)" value={text} onChange={setText} invalid={placeError !== null} />
      <ErrorMessage message={placeError ?? loadError} />

      <p class="msg msg--warning ecl-safety">
        <span class="msg__icon" aria-hidden="true">
          !
        </span>
        <span>
          Never look at the Sun without certified eclipse glasses (ISO 12312-2). Sunglasses do not protect you. The only safe moment for bare eyes is during
          totality itself, inside the path of a total eclipse.
        </span>
      </p>

      <div class="field">
        <div class="field__label">
          <span>Where the shadow falls</span>
          <span class="tool-bar__group">
            <ZoomControls name="the eclipse map" zoom={zoom} max={MAX_ZOOM} onZoom={zoomBy} onReset={fit} canReset={zoom > MIN_ZOOM} />
            <button type="button" class="btn" onClick={() => void save('svg')} disabled={!current} title="Download the whole map as an SVG image">
              <span aria-hidden="true">⭳</span> SVG
            </button>
            <button type="button" class="btn" onClick={() => void save('png')} disabled={!current} title="Download the whole map as a PNG image">
              <span aria-hidden="true">⭳</span> PNG
            </button>
          </span>
        </div>
        <svg
          ref={mapRef}
          class="ecl-map"
          viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
          role="img"
          aria-label="World map of the eclipse. Arrow keys pan, plus and minus zoom, 0 resets; click to choose a place."
          // Lower case on purpose: Preact sets SVG attributes verbatim, and "tabIndex" is ignored there.
          tabindex={0}
          style={{ touchAction: zoom > MIN_ZOOM ? 'none' : 'pan-y' }}
          onKeyDown={viewKeys((x, y) => move((x * box.width) / 10, (y * box.width) / 10), zoomBy, fit)}
          onClick={pick}
          {...drag.handlers}
        >
          <rect class="ecl-sea" width={MAP_W} height={MAP_H} />
          {base && (
            <>
              <path class="ecl-graticule" d={base.graticule} />
              <path class="ecl-land" d={base.land} />
            </>
          )}
          {offset === null && zones.map((d, i) => <path key={ZONES[i]} class="ecl-zone" d={d} />)}
          {shadow.map((d, i) => (
            <path key={i} class="ecl-zone ecl-zone--now" d={d} />
          ))}
          <path class="ecl-band" d={path.band} />
          <path class="ecl-line" d={path.line} />
          {current?.eclipse.greatest && marker(current.eclipse.greatest, 'ecl-greatest', 5)}
          {shadowCentre && marker(shadowCentre, 'ecl-umbra', 6)}
          {place && marker(place, 'ecl-place', 6)}
        </svg>
        {!current && !loadError && <span class="field__hint">Working out the shadow…</span>}
        <span class="ecl-legend field__hint">
          {eclipse?.kind !== 'partial' && (
            <span>
              <i class="ecl-key ecl-key--band" aria-hidden="true" /> Path of {eclipse?.kind === 'annular' ? 'the ring (annularity)' : 'totality'}
            </span>
          )}
          <span>
            <i class="ecl-key ecl-key--zone" aria-hidden="true" /> Partial eclipse: each darker step is 20% more of the Sun covered
          </span>
          <span>Click the map to see what that place sees. Scroll to zoom, drag to pan.</span>
        </span>
      </div>

      <div class="ecl-controls">
        <label class="field ecl-controls__pick">
          <span class="field__label">
            <span>Watch the shadow move</span>
            <span class="tnum">{offset !== null && eclipse ? `${clockTime(eclipse.peak + offset * MINUTE, 'UTC')} UTC` : 'whole eclipse shown'}</span>
          </span>
          <input
            type="range"
            min="-180"
            max="180"
            step="1"
            value={offset ?? 0}
            aria-label="Time relative to greatest eclipse, minutes"
            onInput={(event) => {
              setPlaying(false);
              setOffset(Number((event.target as HTMLInputElement).value));
            }}
          />
        </label>
        <span class="tool-bar__group">
          <button type="button" class="btn" onClick={() => setPlaying(!playing)} disabled={!current}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => {
              setPlaying(false);
              setOffset(null);
            }}
            disabled={offset === null}
          >
            Show whole path
          </button>
        </span>
      </div>
      <ErrorMessage message={exportError} />

      {facts.length > 0 && <ResultRows rows={facts} label="Eclipse facts" />}

      {place && eclipse && (
        <section aria-label="What you see">
          <h3 class="ecl-heading">
            What you see from {place.name}
            <span class="field__hint">
              {' '}
              times in {zone} ({formatOffset(offsetMinutesAt(eclipse.peak, zone))})
            </span>
          </h3>
          {local && disc ? (
            <div class="ecl-local">
              <figure>
                <Discs x={disc.x} y={disc.y} radius={disc.radius} covered={covered} />
                <figcaption class="field__hint">
                  {discTime !== null && time(discTime)} · {Math.round(covered * 100)}% covered. Up is towards the point overhead.
                </figcaption>
              </figure>
              <ResultRows rows={localRows} label="Local circumstances" />
            </div>
          ) : (
            <p class="field__hint">{engine ? 'This eclipse cannot be seen from here.' : 'Working it out…'}</p>
          )}
          <div class="tool-bar__group">
            <button type="button" class="btn" onClick={findTotality} disabled={!engine || search === 'Searching…'} title="Search forward from today">
              Find the next total eclipse here
            </button>
          </div>
          {search && (
            <p role="status" class="field__hint">
              {search}
            </p>
          )}
        </section>
      )}

      {facts.length > 0 && (
        <div>
          <CopyButton value={summary} label="Copy details" describe="eclipse details" />
        </div>
      )}

      <style>{`
        .ecl-controls { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; }
        .ecl-controls > .field { margin: 0; }
        .ecl-controls__pick { flex: 1 1 16rem; }
        .ecl-controls__pick input[type='range'] { width: 100%; accent-color: var(--accent); }
        .ecl-safety { margin: 0; }
        /* The map keeps its own colours in both themes: the shading is the information. */
        .ecl-map { display: block; width: 100%; height: auto; aspect-ratio: 2; border: 1px solid var(--border); border-radius: var(--radius-lg); cursor: crosshair; }
        .ecl-map path, .ecl-map circle { vector-effect: non-scaling-stroke; }
        .ecl-sea { fill: #cfe3f3; }
        .ecl-graticule { fill: none; stroke: #ffffff; stroke-opacity: 0.7; stroke-width: 1px; }
        .ecl-land { fill: #c3d3b8; stroke: #6f8f66; stroke-width: 0.4px; }
        .ecl-zone { fill: #1b2a52; fill-opacity: 0.14; fill-rule: evenodd; stroke: #1b2a52; stroke-opacity: 0.45; stroke-width: 0.6px; pointer-events: none; }
        .ecl-zone--now { fill-opacity: 0.25; }
        .ecl-band { fill: #b3261e; fill-opacity: 0.75; pointer-events: none; }
        .ecl-line { fill: none; stroke: #ffffff; stroke-width: 1px; pointer-events: none; }
        .ecl-greatest { fill: #ffc21a; stroke: #ffffff; stroke-width: 1.5px; }
        .ecl-umbra { fill: #0f151c; stroke: #ffffff; stroke-width: 1.5px; }
        .ecl-place { fill: #0b6e80; stroke: #ffffff; stroke-width: 2px; }
        .ecl-legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); }
        .ecl-key { display: inline-block; width: 1.1rem; height: 0.7rem; vertical-align: -1px; border-radius: 2px; }
        .ecl-key--band { background: #b3261e; }
        .ecl-key--zone { background: #8d97ae; }
        .ecl-heading { margin: 0 0 var(--space-3); font-size: var(--text-lg); }
        .ecl-local { display: grid; grid-template-columns: minmax(0, 18rem) minmax(0, 1fr); gap: var(--space-4); align-items: start; margin-bottom: var(--space-3); }
        .ecl-local figure { margin: 0; }
        @media (max-width: 40rem) { .ecl-local { grid-template-columns: minmax(0, 1fr); } }
        .ecl-discs { display: block; width: 100%; height: auto; border-radius: var(--radius-lg); }
        .ecl-sky { fill: #5b93c9; }
        .ecl-sky--dark { fill: #0b1026; }
        .ecl-corona { fill: #e8ecff; opacity: 0.25; }
        .ecl-sun { fill: #ffc21a; }
        .ecl-moon { fill: #141821; }
      `}</style>
    </div>
  );
}
