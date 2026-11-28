import { useEffect, useMemo, useState } from 'preact/hooks';
import type { MultiPolygon } from 'geojson';
import { landOf } from '../lib/tools/antipode';
import type { Eclipse, Grid, LocalEclipse, PathPoint } from '../lib/tools/eclipse';
import type { LocalLunarEclipse, LunarEclipse, PlaceEclipse, PlaceHistory } from '../lib/tools/lunarEclipse';
import {
  DEFAULT_ECLIPSE_PROJECTION,
  ECLIPSE_PROJECTIONS,
  KIND_LABEL,
  MAP_W,
  ZONES,
  drawCentralPath,
  exportEclipseSvg,
  formatSeconds,
  longDate,
  mapPoint,
  mapXY,
  renderBase,
  zonePaths,
} from '../lib/tools/eclipseMap';
import { formatLatLon } from '../lib/tools/geoCoordinates';
import { MAX_ZOOM, MIN_ZOOM, PROJECTION_FAMILIES, PROJECTIONS, type PanelView, clampView, fullView, panPanel, projectionById, viewBoxOf, zoomPanel } from '../lib/tools/mapProjections';
import { guessZone, resolvePlace } from '../lib/tools/places';
import { messageFrom } from '../lib/tools/result';
import { clockTime, formatDuration } from '../lib/tools/sunMap';
import { formatOffset, offsetMinutesAt } from '../lib/tools/timeZone';
import { readShareStateFromLocation } from '../lib/shareLink';
import { MapMoon, MapSun, MoonInShadow, PlaceList, SunDiscs } from './EclipseViews';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { PlaceField } from './shared/PlaceField';
import { ResultRows, type ResultRow } from './shared/ResultRows';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';
import { WHEEL_STEP, ZoomControls, toBox, useDrag, useWheel, viewKeys } from './shared/zoomPan';

/** The astronomy library is the heavy part, so it arrives after the page. */
interface Engine {
  solar: typeof import('../lib/tools/eclipse');
  lunar: typeof import('../lib/tools/lunarEclipse');
}

type EclipseType = 'solar' | 'lunar';

const FIRST_YEAR = 1950;
const LAST_YEAR = 2100;
const MINUTE = 60_000;
const DAY = 86_400_000;
const PAST_SHOWN = 5;
const NEXT_SHOWN = 10;

/** The first is what Load example loads, and must match `example` in solar-eclipse-map.mdx. */
const EXAMPLES: readonly { label: string; type: EclipseType; id: string; place: string }[] = [
  { label: 'April 2024 from Dallas', type: 'solar', id: '2024-04-08', place: '32.78, -96.80' },
  { label: 'August 2027 from Luxor', type: 'solar', id: '2027-08-02', place: '25.69, 32.64' },
  { label: 'August 2026 from Reykjavik', type: 'solar', id: '2026-08-12', place: 'Reykjavik, Iceland' },
  { label: 'August 1999 from London', type: 'solar', id: '1999-08-11', place: 'London, United Kingdom' },
  { label: 'Lunar: March 2025 from New York', type: 'lunar', id: '2025-03-14', place: 'New York, United States' },
];

interface ShareState {
  type: EclipseType;
  id: string;
  place: string;
  projection: string;
}

/** Degrees a globe turns per map unit dragged. */
const TURN_RATE = 0.12;

interface Drawn {
  key: string;
  coverage: Grid;
  path: PathPoint[];
}

export default function SolarEclipseMap() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [type, setType] = useState<EclipseType>('solar');
  const [solarList, setSolarList] = useState<Eclipse[]>([]);
  const [lunarList, setLunarList] = useState<LunarEclipse[]>([]);
  const [placeHistory, setPlaceHistory] = useState<{ key: string; value: PlaceHistory } | null>(null);
  const [land, setLand] = useState<MultiPolygon | null>(null);
  const [projectionId, setProjectionId] = useState(DEFAULT_ECLIPSE_PROJECTION);
  // Where a globe has been turned to by hand; null keeps it facing the eclipse.
  const [turn, setTurn] = useState<{ lat: number; lon: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [text, setText] = useState('');
  const [offset, setOffset] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<PanelView>(() => fullView(MAP_W, MAP_W / 2));
  const [exampleIndex, setExampleIndex] = useState(0);
  const [search, setSearch] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    Promise.all([import('../lib/tools/eclipse'), import('../lib/tools/lunarEclipse'), import('../lib/tools/data/worldCountries110m')]).then(
      ([solar, lunar, countries]) => {
        if (!live) return;
        setEngine({ solar, lunar });
        setSolarList(solar.listEclipses(FIRST_YEAR, LAST_YEAR));
        setLunarList(lunar.listLunarEclipses(FIRST_YEAR, LAST_YEAR));
        setLand(() => landOf(countries.WORLD_COUNTRIES));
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
      const { type: kind, id, place, projection } = restored.value;
      if (ECLIPSE_PROJECTIONS.some((p) => p.id === projection) && typeof projection === 'string') setProjectionId(projection);
      if (kind === 'lunar' || kind === 'solar') setType(kind);
      if (typeof id === 'string' && id) setSelected(id);
      if (typeof place === 'string') setText(place);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const list: readonly (Eclipse | LunarEclipse)[] = type === 'solar' ? solarList : lunarList;
  // With nothing chosen (or an unknown date in a link), the next one to come.
  const eclipse = list.find((e) => e.id === selected) ?? list.find((e) => e.peak > now - DAY) ?? list[list.length - 1] ?? null;
  const solar = type === 'solar' ? (solarList.find((e) => e.id === eclipse?.id) ?? null) : null;
  const lunar = type === 'lunar' ? (lunarList.find((e) => e.id === eclipse?.id) ?? null) : null;
  const key = eclipse ? `${type} ${eclipse.id}` : '';
  const range = lunar ? Math.ceil((lunar.penumbral.end - lunar.peak) / MINUTE) : 180;

  // Drawn after a frame, so the page shows the new choice before the calculation runs.
  useEffect(() => {
    setOffset(null);
    setPlaying(false);
    setSearch(null);
    if (!engine || !eclipse) return;
    const timer = setTimeout(() => {
      if (solar) setDrawn({ key, coverage: engine.solar.coverageGrid(solar), path: engine.solar.centralPath(solar) });
      else if (lunar) setDrawn({ key, coverage: engine.lunar.visibilityGrid(lunar), path: [] });
    }, 0);
    return () => clearTimeout(timer);
  }, [engine, key]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setOffset((o) => ((o ?? -range) >= range ? -range : Math.min(range, (o ?? -range) + 5))), 120);
    return () => clearInterval(timer);
  }, [playing, range]);

  const current = drawn && drawn.key === key ? drawn : null;
  const resolved = useMemo(() => resolvePlace(text), [text]);
  const place = text.trim() !== '' && resolved.ok ? resolved.value : null;
  const placeError = text.trim() !== '' && !resolved.ok ? resolved.error : null;
  const zone = place ? (place.zone ?? guessZone(place).zone) : 'UTC';
  const time = (ms: number) => clockTime(ms, zone);
  const placeKey = place ? `${place.lat} ${place.lon}` : '';

  // The list for the place takes a moment, so it waits for typing to pause.
  useEffect(() => {
    if (!engine || !place) return;
    const timer = setTimeout(
      () => setPlaceHistory({ key: placeKey, value: engine.lunar.eclipsesAt(place, now, { past: PAST_SHOWN, next: NEXT_SHOWN, fromYear: FIRST_YEAR, untilYear: LAST_YEAR }) }),
      250
    );
    return () => clearTimeout(timer);
  }, [engine, placeKey]);
  const atPlace = placeHistory && placeHistory.key === placeKey ? placeHistory.value : null;

  const info = projectionById(projectionId) ?? PROJECTIONS[0];
  const globe = info?.family === 'Azimuthal';
  // A globe faces the eclipse: greatest eclipse, the Moon's overhead point, or the most covered spot.
  const facing = useMemo(() => {
    if (solar?.greatest) return solar.greatest;
    if (engine && lunar) return engine.lunar.sublunarPoint(lunar.peak);
    if (!current) return { lat: 0, lon: 0 };
    const { values, columns, step } = current.coverage;
    const best = values.reduce((top, v, i) => (v > (values[top] ?? 0) ? i : top), 0);
    return { lat: 90 - Math.floor(best / columns) * step, lon: (best % columns) * step - 180 };
  }, [engine, key, current]);
  const centre = turn ?? facing;
  const centreKey = globe ? `${centre.lat} ${centre.lon}` : '';
  const base = useMemo(() => (land && info ? renderBase(info, land, centre) : null), [land, projectionId, centreKey]);
  const height = base?.height ?? MAP_W / 2;

  useEffect(() => {
    setTurn(null);
    setView(fullView(MAP_W, height));
  }, [key, projectionId, height]);

  const zones = useMemo(() => (current && base ? zonePaths(current.coverage, base, type === 'solar' ? ZONES : [0.001, 0.999]) : []), [current, base]);
  const path = useMemo(() => (base ? drawCentralPath(base, current?.path ?? []) : { band: '', line: '' }), [current, base]);
  const instant = eclipse && offset !== null ? eclipse.peak + offset * MINUTE : null;
  const shadow = useMemo(() => {
    if (!engine || !base || instant === null) return [];
    return type === 'solar' ? zonePaths(engine.solar.instantGrid(instant), base, [0.001, 0.5, 0.9]) : zonePaths(engine.lunar.moonUpGrid(instant), base, [0.5]);
  }, [engine, type, instant, base]);
  const shadowCentre = useMemo(() => (engine && solar && instant !== null ? engine.solar.axisPoint(engine.solar.skyAt(instant)) : null), [engine, key, instant]);
  // Where the Sun and Moon are overhead, at the slider's time or at greatest eclipse.
  const shownAt = instant ?? eclipse?.peak ?? null;
  const overhead = useMemo(
    () => (engine && shownAt !== null ? { sun: engine.lunar.subsolarPoint(shownAt), moon: engine.lunar.sublunarPoint(shownAt) } : null),
    [engine, shownAt]
  );
  const inShadow = useMemo(() => (engine && lunar ? engine.lunar.shadowView(instant ?? lunar.peak) : null), [engine, key, instant]);

  const local: LocalEclipse | null = useMemo(() => (engine && solar && place ? engine.solar.localEclipse(solar, place) : null), [engine, key, placeKey]);
  const localMoon: LocalLunarEclipse | null = useMemo(() => (engine && lunar && place ? engine.lunar.localLunarEclipse(lunar, place) : null), [engine, key, placeKey]);

  // The picture follows the time slider, or the moment of maximum.
  const discTime = local ? (instant ?? local.max.ms) : null;
  const disc = useMemo(() => (engine && place && discTime !== null ? engine.solar.discView(discTime, place) : null), [engine, placeKey, discTime]);
  const covered = useMemo(
    () => (engine && place && discTime !== null ? engine.solar.obscuration(engine.solar.sighting(engine.solar.skyAt(discTime), engine.solar.groundAt(place))) : 0),
    [engine, placeKey, discTime]
  );

  const peakPoint =
    current && solar ? current.path.reduce<PathPoint | null>((best, p) => (!best || Math.abs(p.ms - solar.peak) < Math.abs(best.ms - solar.peak) ? p : best), null) : null;

  const lasting = (span: { start: number; end: number }) => formatSeconds(span.end - span.start);
  const solarFacts: ResultRow[] = solar
    ? [
        { label: 'Eclipse', value: `${KIND_LABEL[solar.kind]} solar eclipse, ${longDate(solar.peak)}` },
        { label: 'Greatest eclipse', value: `${clockTime(solar.peak, 'UTC')} UTC`, hint: solar.greatest ? `At ${formatLatLon(solar.greatest, 2)}` : 'The Moon’s central shadow misses the Earth' },
        ...(peakPoint && solar.kind !== 'partial'
          ? [{ label: `Width of the ${solar.kind === 'total' ? 'path of totality' : 'ring path'}`, value: `${Math.round(peakPoint.width)} km`, hint: 'Near greatest eclipse' }]
          : []),
      ]
    : [];
  const lunarFacts: ResultRow[] = lunar
    ? [
        { label: 'Eclipse', value: `${KIND_LABEL[lunar.kind]} lunar eclipse, ${longDate(lunar.peak)}` },
        {
          label: 'Greatest eclipse',
          value: `${clockTime(lunar.peak, 'UTC')} UTC`,
          hint: lunar.kind === 'penumbral' ? 'The Moon only passes through the faint outer shadow' : `${Math.round(lunar.coverage * 100)}% of the Moon in the dark shadow`,
        },
        ...(lunar.total ? [{ label: 'Totality lasts', value: lasting(lunar.total) }] : []),
        { label: 'Whole eclipse lasts', value: formatDuration(Math.round((lunar.penumbral.end - lunar.penumbral.start) / MINUTE)), hint: 'From first to last contact with the faint shadow' },
      ]
    : [];
  const facts = [...solarFacts, ...lunarFacts];

  const seen = (c: { ms: number; altitude: number }) => `${time(c.ms)}${c.altitude <= 0 ? ' (below the horizon)' : ''}`;
  const solarRows: ResultRow[] =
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
  const lunarRows: ResultRow[] =
    localMoon && place
      ? [
          { label: 'From here', value: localMoon.seen === 'whole' ? 'Whole eclipse visible' : 'Part of the eclipse visible', hint: `Deepest stage with the Moon up: ${localMoon.deepest}` },
          ...localMoon.contacts.map((c) => ({ label: c.label, value: seen(c), hint: `Moon ${c.altitude.toFixed(0)}° above the horizon` })),
        ]
      : [];
  const localRows = [...solarRows, ...lunarRows];

  const summary = [...facts, ...localRows].map((r) => `${r.label}: ${r.value}`).join('\n') + (place ? `\nPlace: ${place.name}, times in ${zone}` : '');

  const position = list.findIndex((e) => e.id === eclipse?.id);
  const step = (by: number) => {
    const next = list[position + by];
    if (next) setSelected(next.id);
  };

  const chooseType = (next: EclipseType) => {
    setType(next);
    setSelected('');
  };

  const loadExample = (i: number = exampleIndex) => {
    const chosen = EXAMPLES[i];
    if (!chosen) return;
    setExampleIndex(i);
    setType(chosen.type);
    setSelected(chosen.id);
    setText(chosen.place);
  };

  const reset = () => {
    setText('');
    setOffset(null);
    setPlaying(false);
    setSearch(null);
    setView(fullView(MAP_W, height));
    setTurn(null);
    setProjectionId(DEFAULT_ECLIPSE_PROJECTION);
    chooseType('solar');
  };

  const open = (item: PlaceEclipse) => {
    const match = (item.type === 'solar' ? solarList : lunarList).find((e) => Math.abs(e.peak - item.ms) < DAY);
    if (!match) return;
    setType(item.type);
    setSelected(match.id);
  };

  const findTotality = () => {
    if (!engine || !place) return;
    setSearch('Searching…');
    setTimeout(() => {
      const nextMs =
        type === 'solar' ? (engine.solar.nextCentral(place, Date.now())?.max.ms ?? null) : (engine.lunar.nextTotalLunar(place, Date.now(), LAST_YEAR)?.peak ?? null);
      const match = nextMs === null ? undefined : list.find((e) => Math.abs(e.peak - nextMs) < DAY);
      if (match) setSelected(match.id);
      // Set after the selection effect has cleared the message.
      setTimeout(
        () =>
          setSearch(
            nextMs === null
              ? `No total eclipse was found for ${place.name} in the search range.`
              : `The next total eclipse at ${place.name} is on ${longDate(nextMs)}.${match ? '' : ` That is beyond ${LAST_YEAR}, the end of the list.`}`
          ),
        50
      );
    }, 0);
  };

  const box = viewBoxOf(view, MAP_W, height);
  const { zoom } = view;
  const zoomBy = (factor: number) => setView((v) => zoomPanel(v, factor, MAP_W, height));
  // At full size a globe turns; zoomed in, or on a flat map, the window moves.
  const move = (dx: number, dy: number) => {
    if (globe && zoom <= MIN_ZOOM) {
      setTurn((t) => {
        const from = t ?? facing;
        return { lat: Math.max(-89, Math.min(89, from.lat + dy * TURN_RATE)), lon: ((from.lon - dx * TURN_RATE + 540) % 360) - 180 };
      });
    } else setView((v) => panPanel(v, -dx, -dy, MAP_W, height));
  };
  const fit = () => {
    setView(fullView(MAP_W, height));
    setTurn(null);
  };
  const drag = useDrag(box.width, move);
  const mapRef = useWheel((event) => {
    if (event.deltaY > 0 && zoom <= MIN_ZOOM) return;
    event.preventDefault();
    const xy = mapRef.current ? toBox(mapRef.current, box, event.clientX, event.clientY) : null;
    if (!xy) return;
    const factor = event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP;
    // Zoom about the pointer: the place under it stays where it is.
    setView((v) => {
      const next = zoomPanel(v, factor, MAP_W, height);
      const ratio = v.zoom / next.zoom;
      return clampView({ zoom: next.zoom, cx: xy[0] + (v.cx - xy[0]) * ratio, cy: xy[1] + (v.cy - xy[1]) * ratio }, MAP_W, height);
    });
  });

  const pick = (event: MouseEvent) => {
    if (drag.wasDrag() || !base) return;
    const xy = toBox(event.currentTarget as Element, box, event.clientX, event.clientY);
    const point = xy ? mapPoint(base, xy[0], xy[1]) : null;
    if (point) setText(`${point.lat.toFixed(2)}, ${point.lon.toFixed(2)}`);
  };

  const save = async (kind: 'svg' | 'png') => {
    setExportError(null);
    if (!base || !current || !eclipse) return;
    try {
      const svg = exportEclipseSvg({
        base,
        zones,
        path,
        greatest: solar?.greatest ?? null,
        place,
        sun: overhead?.sun ?? null,
        moon: overhead?.moon ?? null,
        moonLit: type === 'lunar',
        caption: `${KIND_LABEL[eclipse.kind]} ${type} eclipse of ${longDate(eclipse.peak)}`,
      });
      const blob =
        kind === 'svg' ? new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }) : await rasterizeSvgToPng(svg, MAP_W, base.height, { scale: 2, subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `${type}-eclipse-${eclipse.id}.${kind}`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export this map.'));
    }
  };

  const xyOf = (p: { lat: number; lon: number }) => (base ? mapXY(base, p) : null);
  const marker = (p: { lat: number; lon: number }, cls: string, r: number) => {
    const xy = xyOf(p);
    return xy ? <circle class={cls} cx={xy[0]} cy={xy[1]} r={r / zoom} /> : null;
  };
  const sunXY = overhead ? xyOf(overhead.sun) : null;
  const moonXY = overhead ? xyOf(overhead.moon) : null;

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
        <ShareLinkButton getState={(): ShareState => ({ type, id: eclipse?.id ?? '', place: text, projection: projectionId })} describe="this eclipse and place" />
        <button type="button" class="btn" onClick={reset} title="Back to the next solar eclipse, with no place">
          Clear
        </button>
      </div>

      <div class="ecl-controls">
        <label class="field">
          <span class="field__label">Type</span>
          <select class="select" value={type} aria-label="Eclipse type" onChange={(event) => chooseType((event.target as HTMLSelectElement).value === 'lunar' ? 'lunar' : 'solar')}>
            <option value="solar">Solar (Sun)</option>
            <option value="lunar">Lunar (Moon)</option>
          </select>
        </label>
        <label class="field ecl-controls__pick">
          <span class="field__label">Eclipse</span>
          <select class="select" value={eclipse?.id ?? ''} aria-label="Eclipse" disabled={list.length === 0} onChange={(event) => setSelected((event.target as HTMLSelectElement).value)}>
            {list.map((e) => (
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
          <button type="button" class="btn" onClick={() => step(1)} disabled={position < 0 || position >= list.length - 1}>
            Next ›
          </button>
        </span>
      </div>

      <PlaceField id="eclipse-place" label="Your place (optional)" value={text} onChange={setText} invalid={placeError !== null} />
      <ErrorMessage message={placeError ?? loadError} />

      <div class="field">
        <div class="field__label">
          <span>{type === 'solar' ? 'Where the shadow falls' : 'Where the Moon can be seen'}</span>
          <span class="tool-bar__group">
            <select
              class="select"
              style="width:auto"
              value={projectionId}
              aria-label="Map projection"
              title="Natural Earth shows the whole world; a globe turns to face the eclipse"
              onChange={(event) => setProjectionId((event.target as HTMLSelectElement).value)}
            >
              {PROJECTION_FAMILIES.map((family) => (
                <optgroup key={family} label={family}>
                  {ECLIPSE_PROJECTIONS.filter((p) => p.family === family).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <ZoomControls name="the eclipse map" zoom={zoom} max={MAX_ZOOM} onZoom={zoomBy} onReset={fit} canReset={zoom > MIN_ZOOM || turn !== null} />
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
          style={{ touchAction: zoom > MIN_ZOOM ? 'none' : 'pan-y', aspectRatio: `${MAP_W} / ${height}` }}
          onKeyDown={viewKeys((x, y) => move((x * box.width) / 10, (y * box.width) / 10), zoomBy, fit)}
          onClick={pick}
          {...drag.handlers}
        >
          {base && (
            <>
              <clipPath id="ecl-globe">
                <path d={base.sphere} />
              </clipPath>
              <path class="ecl-sea" d={base.sphere} />
              <path class="ecl-graticule" d={base.graticule} />
              <path class="ecl-land" d={base.land} />
              <path class="ecl-equator" d={base.equator} />
              {base.equatorLabel && (
                <text class="ecl-equator-label" x={base.equatorLabel[0]} y={base.equatorLabel[1] - 5 / zoom} font-size={12 / zoom}>
                  Equator
                </text>
              )}
              <g clip-path="url(#ecl-globe)">
                {offset === null && zones.map((d, i) => <path key={ZONES[i]} class="ecl-zone" d={d} />)}
                {shadow.map((d, i) => (
                  <path key={i} class="ecl-zone ecl-zone--now" d={d} />
                ))}
              </g>
            </>
          )}
          <path class="ecl-band" d={path.band} />
          <path class="ecl-line" d={path.line} />
          {solar?.greatest && current && marker(solar.greatest, 'ecl-greatest', 5)}
          {sunXY && <MapSun x={sunXY[0]} y={sunXY[1]} zoom={zoom} />}
          {moonXY && <MapMoon x={moonXY[0]} y={moonXY[1]} zoom={zoom} lit={type === 'lunar'} />}
          {shadowCentre && marker(shadowCentre, 'ecl-umbra', 6)}
          {place && marker(place, 'ecl-place', 6)}
        </svg>
        {!current && !loadError && <span class="field__hint">Working out the eclipse…</span>}
        <span class="ecl-legend field__hint">
          {solar && solar.kind !== 'partial' && (
            <span>
              <i class="ecl-key ecl-key--band" aria-hidden="true" /> Path of {solar.kind === 'annular' ? 'the ring (annularity)' : 'totality'}
            </span>
          )}
          {type === 'solar' ? (
            <span>
              <i class="ecl-key ecl-key--zone" aria-hidden="true" /> Partial eclipse: each darker step is 20% more of the Sun covered
            </span>
          ) : (
            <span>
              <i class="ecl-key ecl-key--zone" aria-hidden="true" />{' '}
              {offset === null ? 'Darker: the Moon is up for the whole eclipse. Lighter: for part of it.' : 'Shaded: the Moon is up at this time.'}
            </span>
          )}
          {overhead && shownAt !== null && (
            <span>
              Overhead at {clockTime(shownAt, 'UTC')} UTC: Sun at {formatLatLon(overhead.sun, 1)}, Moon at {formatLatLon(overhead.moon, 1)}.
              {type === 'solar' ? ' The Moon sits over the Sun because it is passing in front of it.' : ''}
            </span>
          )}
          {solar?.greatest && (
            <span>
              <i class="ecl-key ecl-key--greatest" aria-hidden="true" /> Greatest eclipse
            </span>
          )}
          <span>Dashed red line: the equator.</span>
          <span>Click the map to see what that place sees. Scroll to zoom, {globe ? 'drag to turn the globe.' : 'drag to pan.'}</span>
        </span>
      </div>

      <div class="ecl-controls">
        <label class="field ecl-controls__pick">
          <span class="field__label">
            <span>{type === 'solar' ? 'Watch the shadow move' : 'Watch the eclipse progress'}</span>
            <span class="tnum">{offset !== null && eclipse ? `${clockTime(eclipse.peak + offset * MINUTE, 'UTC')} UTC` : 'whole eclipse shown'}</span>
          </span>
          <input
            type="range"
            min={-range}
            max={range}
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
            {type === 'solar' ? 'Show whole path' : 'Show whole eclipse'}
          </button>
        </span>
      </div>
      <ErrorMessage message={exportError} />

      {facts.length > 0 && <ResultRows rows={facts} label="Eclipse facts" />}

      {inShadow && (
        <figure class="ecl-figure">
          <MoonInShadow {...inShadow} />
          <figcaption class="field__hint">
            The Moon and the Earth’s shadow at {instant === null ? 'maximum' : `${clockTime(instant, 'UTC')} UTC`}, north up. It looks the same wherever the Moon is up.
          </figcaption>
        </figure>
      )}

      {!place && <p class="field__hint">Add your place to see your own times, and the past and coming eclipses there.</p>}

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
                <SunDiscs x={disc.x} y={disc.y} radius={disc.radius} covered={covered} />
                <figcaption class="field__hint">
                  {discTime !== null && time(discTime)} · {Math.round(covered * 100)}% covered. Up is towards the point overhead.
                </figcaption>
              </figure>
              <ResultRows rows={localRows} label="Local circumstances" />
            </div>
          ) : localMoon ? (
            <ResultRows rows={localRows} label="Local circumstances" />
          ) : (
            <p class="field__hint">{engine ? 'This eclipse cannot be seen from here.' : 'Working it out…'}</p>
          )}
          <div class="tool-bar__group">
            <button type="button" class="btn" onClick={findTotality} disabled={!engine || search === 'Searching…'} title="Search forward from today, for the type chosen above">
              Find the next total eclipse here
            </button>
          </div>
          {search && (
            <p role="status" class="field__hint">
              {search}
            </p>
          )}

          <h3 class="ecl-heading ecl-heading--list">Solar and lunar eclipses at {place.name}</h3>
          {atPlace ? (
            <>
              <PlaceList title="Coming up" items={atPlace.next} zone={zone} onOpen={open} />
              <PlaceList title="Recent past" items={atPlace.past} zone={zone} onOpen={open} />
            </>
          ) : (
            <p class="field__hint">Working out the list…</p>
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
        /* The map keeps its own colours in both themes: the shading is the information. */
        /* Square projections (Mercator, the globes) are capped in height and centred. */
        .ecl-map { display: block; width: 100%; height: auto; max-height: 40rem; min-height: 14rem; cursor: crosshair; }
        .ecl-map > path, .ecl-map > circle, .ecl-map > g > path, .ecl-map g > .ecl-zone { vector-effect: non-scaling-stroke; }
        .ecl-map-sun path, .ecl-map-sun circle, .ecl-map-moon circle { vector-effect: none; }
        .ecl-sea { fill: #cfe3f3; stroke: #6f8f66; stroke-width: 0.8px; }
        .ecl-graticule { fill: none; stroke: #ffffff; stroke-opacity: 0.7; stroke-width: 1px; }
        .ecl-land { fill: #c3d3b8; stroke: #6f8f66; stroke-width: 0.4px; }
        .ecl-zone { fill: #1b2a52; fill-opacity: 0.14; fill-rule: evenodd; stroke: #1b2a52; stroke-opacity: 0.45; stroke-width: 0.6px; pointer-events: none; }
        .ecl-zone--now { fill-opacity: 0.25; }
        .ecl-band { fill: #b3261e; fill-opacity: 0.75; pointer-events: none; }
        .ecl-line { fill: none; stroke: #ffffff; stroke-width: 1px; pointer-events: none; }
        .ecl-greatest { fill: #7a1fa2; stroke: #ffffff; stroke-width: 1.5px; }
        .ecl-equator { fill: none; stroke: #c0392b; stroke-width: 1.2px; stroke-dasharray: 8 5; pointer-events: none; }
        .ecl-equator-label { fill: #0f151c; stroke: #ffffff; stroke-width: 3px; paint-order: stroke; pointer-events: none; }
        .ecl-map-sun, .ecl-map-moon { pointer-events: none; }
        .ecl-key--greatest { background: #7a1fa2; width: 0.7rem; border-radius: 50%; }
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
        .ecl-moon { fill: #141821; }
        .ecl-figure { margin: 0; max-width: 18rem; }
        .ecl-penumbra { fill: #2a2f45; }
        .ecl-umbra-disc { fill: #4a1712; }
        .ecl-lunar { fill: #e4e2da; }
        .ecl-lunar--red { fill: #c2603f; }
        .ecl-bite { fill: #6b2418; fill-opacity: 0.8; }
        .ecl-heading--list { margin-top: var(--space-4); }
        .ecl-upcoming { overflow-x: auto; margin-bottom: var(--space-3); }
        .ecl-upcoming table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
        .ecl-upcoming caption { text-align: left; font-weight: 600; padding-bottom: var(--space-1); }
        .ecl-upcoming th, .ecl-upcoming td { text-align: left; padding: var(--space-1) var(--space-2); border-bottom: 1px solid var(--border); }
        .ecl-link { background: none; border: 0; padding: 0; font: inherit; color: var(--accent); cursor: pointer; text-decoration: underline; white-space: nowrap; }
      `}</style>
    </div>
  );
}
