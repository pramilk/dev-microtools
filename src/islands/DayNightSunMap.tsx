import { useEffect, useMemo, useState } from 'preact/hooks';
import { landOf } from '../lib/tools/antipode';
import { compassPoint, formatLatLon } from '../lib/tools/geoCoordinates';
import { PROJECTION_FAMILIES, PROJECTIONS, clientToVirtual } from '../lib/tools/mapProjections';
import { moonAngle, moonAt, moonDay, moonLitPath, phaseName } from '../lib/tools/moon';
import type { MultiPolygon } from 'geojson';
import { guessZone, resolvePlace } from '../lib/tools/places';
import { messageFrom } from '../lib/tools/result';
import { type SunDay, dayBounds, phaseOf, subsolarPoint, sunAngle, sunDay } from '../lib/tools/solar';
import {
  DEFAULT_SUN_PROJECTION,
  MOON_COLORS,
  MOON_RADIUS,
  SUN_COLORS,
  SUN_DISC_RADIUS,
  SUN_GLOW_RADIUS,
  SUN_MAP_WIDTH,
  clockTime,
  dateIn,
  exportSunMapSvg,
  formatDuration,
  nightShades,
  renderSunMapBase,
  sunMapPoint,
  sunMapXY,
  sunRays,
  sunSeries,
  zonedTime,
} from '../lib/tools/sunMap';
import { allTimeZones, browserTimeZone, isValidTimeZone } from '../lib/tools/timeZone';
import { readShareStateFromLocation } from '../lib/shareLink';
import { SunPathCharts } from './SunPathCharts';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { PlaceField } from './shared/PlaceField';
import { ResultRows, type ResultRow } from './shared/ResultRows';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';

const MINUTE = 60_000;
const LIVE_REFRESH_MS = 30_000;
const PLAY_TICK_MS = 100;
const PLAY_STEP_MINUTES = 10;

interface Moment {
  date: string;
  /** Minutes after local midnight. */
  minutes: number;
}

/** The first is what Load example loads, and must match `example` in day-night-map.mdx. */
const EXAMPLES: readonly { label: string; place: string; when: Moment }[] = [
  { label: 'London, longest day', place: 'London, United Kingdom', when: { date: '2026-06-21', minutes: 720 } },
  { label: 'Tromsø, midnight sun', place: 'Tromsø, Norway', when: { date: '2026-06-21', minutes: 0 } },
  { label: 'Longyearbyen, polar night', place: 'Longyearbyen, Norway', when: { date: '2026-12-21', minutes: 720 } },
  { label: 'Quito, equinox at noon', place: 'Quito, Ecuador', when: { date: '2026-03-20', minutes: 735 } },
  { label: 'Sydney, shortest day', place: 'Sydney, Australia', when: { date: '2026-06-21', minutes: 1020 } },
];
const DEFAULT_PLACE = 'London, United Kingdom';

interface ShareState {
  place: string;
  zone: string;
  when: Moment | null;
  projection?: string;
}

const isProjection = (v: unknown): v is string => typeof v === 'string' && PROJECTIONS.some((p) => p.id === v);

const isMoment = (v: unknown): v is Moment =>
  typeof v === 'object' && v !== null && typeof (v as Moment).date === 'string' && Number.isFinite((v as Moment).minutes);

const longDate = (date: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** "05:43 to 21:21", or why there is none. */
const span = (up: number | null, down: number | null, zone: string): string =>
  up === null && down === null ? 'None on this day' : `${clockTime(up, zone)} · ${clockTime(down, zone)}`;

const sunriseText = (day: SunDay, value: number | null, zone: string): string =>
  day.state === 'up-all-day' ? 'The Sun does not set' : day.state === 'down-all-day' ? 'The Sun does not rise' : clockTime(value, zone);

function dayChange(minutes: number, previous: number): string {
  const diff = minutes - previous;
  if (diff === 0) return 'About the same as the day before';
  return `${Math.abs(diff)} min ${diff > 0 ? 'longer' : 'shorter'} than the day before`;
}

/** A glow, rays and a shaded disc, so it reads as the Sun and not as another map dot. */
function SunSymbol({ x, y }: { x: number; y: number }) {
  return (
    <g class="sun-overhead">
      <title>The Sun is directly overhead here</title>
      <defs>
        <radialGradient id="sun-glow">
          <stop offset="0.25" stop-color={SUN_COLORS.disc} stop-opacity="0.75" />
          <stop offset="1" stop-color={SUN_COLORS.disc} stop-opacity="0" />
        </radialGradient>
        <radialGradient id="sun-disc">
          <stop offset="0" stop-color={SUN_COLORS.core} />
          <stop offset="1" stop-color={SUN_COLORS.disc} />
        </radialGradient>
      </defs>
      <circle cx={x} cy={y} r={SUN_GLOW_RADIUS} fill="url(#sun-glow)" />
      <path class="sun-rays" d={sunRays(x, y)} />
      <circle cx={x} cy={y} r={SUN_DISC_RADIUS} fill="url(#sun-disc)" stroke={SUN_COLORS.edge} stroke-width="1.5" />
    </g>
  );
}

export default function DayNightSunMap() {
  const [text, setText] = useState(DEFAULT_PLACE);
  const [zoneChoice, setZoneChoice] = useState('');
  const [when, setWhen] = useState<Moment | null>(null);
  // Null until mounted: the server cannot know the visitor's "now".
  const [clock, setClock] = useState<number | null>(null);
  const [zones, setZones] = useState<string[]>([]);
  const [playing, setPlaying] = useState(false);
  const [exampleIndex, setExampleIndex] = useState(0);
  const [land, setLand] = useState<MultiPolygon | null>(null);
  const [projectionId, setProjectionId] = useState<string>(DEFAULT_SUN_PROJECTION);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    setClock(Date.now());
    setZones(allTimeZones([browserTimeZone(), 'UTC']));
    const timer = setInterval(() => setClock(Date.now()), LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let live = true;
    import('../lib/tools/data/worldCountries110m').then(
      (m) => live && setLand(landOf(m.WORLD_COUNTRIES)),
      (error: unknown) => live && setLoadError(`The world map could not be loaded: ${messageFrom(error, 'unknown error')}`)
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const v = restored.value;
      if (typeof v.place === 'string') setText(v.place);
      if (typeof v.zone === 'string' && (v.zone === '' || isValidTimeZone(v.zone))) setZoneChoice(v.zone);
      if (isMoment(v.when)) setWhen(v.when);
      if (isProjection(v.projection)) setProjectionId(v.projection);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () => setWhen((w) => (w ? { ...w, minutes: (Math.floor(w.minutes / PLAY_STEP_MINUTES) * PLAY_STEP_MINUTES + PLAY_STEP_MINUTES) % 1440 } : w)),
      PLAY_TICK_MS
    );
    return () => clearInterval(timer);
  }, [playing]);

  const resolved = useMemo(() => resolvePlace(text), [text]);
  const place = resolved.ok ? resolved.value : null;
  const placeError = !resolved.ok && text.trim() !== '' ? resolved.error : null;

  const guess = place && !place.zone ? guessZone(place) : null;
  const zone = zoneChoice || place?.zone || guess?.zone || 'UTC';

  const date = when?.date ?? (clock === null ? null : dateIn(clock, zone));
  const bounds = date ? dayBounds(date, zone) : null;
  const instant = when ? (bounds ? Math.min(bounds.end - MINUTE, bounds.start + when.minutes * MINUTE) : null) : clock;
  const dateError = when && !bounds ? 'Enter a real date, for example 2026-06-21.' : null;
  const minutesNow = bounds && instant !== null ? Math.round((instant - bounds.start) / MINUTE) : 0;

  const info = PROJECTIONS.find((p) => p.id === projectionId) ?? PROJECTIONS[0];
  // Only a globe turns to face the place, so only then does the place redraw the land.
  const centreKey = info?.family === 'Azimuthal' && place ? `${place.lat},${place.lon}` : '';
  const base = useMemo(
    () => (land && info ? renderSunMapBase(info, land, place ?? undefined) : null),
    [land, projectionId, centreKey]
  );
  const shades = useMemo(() => (instant === null || !base ? [] : nightShades(instant, base)), [instant, base]);
  const moon = instant === null ? null : moonAt(instant);
  const sun = instant === null ? null : subsolarPoint(instant);

  const dayKey = `${date}|${zone}|${place?.lat}|${place?.lon}`;
  const details = useMemo(() => {
    if (!place || !bounds || !date) return null;
    const previousDate = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const previous = dayBounds(previousDate, zone);
    const year = date.slice(0, 4);
    const series = (day: string, label: string) => {
      const b = dayBounds(day, zone);
      return b ? [{ label, bounds: b, samples: sunSeries(b, place) }] : [];
    };
    return {
      day: sunDay(bounds, place),
      moon: moonDay(bounds, place),
      previous: previous ? sunDay(previous, place) : null,
      chart: { label: longDate(date), bounds, samples: sunSeries(bounds, place) },
      references: [...series(`${year}-06-21`, `21 June ${year}`), ...series(`${year}-12-21`, `21 December ${year}`)],
    };
  }, [dayKey]);

  const angle = place && instant !== null ? sunAngle(instant, place) : null;
  const status =
    place && angle && instant !== null && date
      ? `At ${clockTime(instant, zone)} on ${longDate(date)} in ${place.name}: ${phaseOf(angle.elevation).toLowerCase()}. The Sun is ${Math.abs(angle.elevation).toFixed(1)}° ${angle.elevation >= 0 ? 'above' : 'below'} the horizon, bearing ${Math.round(angle.azimuth) % 360}° (${compassPoint(angle.azimuth)}).`
      : '';

  const rows: ResultRow[] = details
    ? [
        { label: 'Sunrise', value: sunriseText(details.day, details.day.sunrise, zone) },
        { label: 'Sunset', value: sunriseText(details.day, details.day.sunset, zone) },
        {
          label: 'Solar noon',
          value: clockTime(details.day.noon, zone),
          hint: details.day.noonElevation === null ? undefined : `The Sun is at its highest, ${details.day.noonElevation.toFixed(1)}°`,
        },
        {
          label: 'Daylight',
          value: formatDuration(details.day.daylightMinutes),
          hint: details.previous ? dayChange(details.day.daylightMinutes, details.previous.daylightMinutes) : undefined,
        },
        { label: 'Civil dawn · dusk', value: span(details.day.civil.up, details.day.civil.down, zone), hint: 'Sun 6° below the horizon: light enough to be outdoors without lamps' },
        { label: 'Nautical dawn · dusk', value: span(details.day.nautical.up, details.day.nautical.down, zone), hint: '12° below: the sea horizon is still visible' },
        { label: 'Astronomical dawn · dusk', value: span(details.day.astronomical.up, details.day.astronomical.down, zone), hint: '18° below: outside these times the sky is fully dark' },
      ]
    : [];

  const moonRows: ResultRow[] =
    details && moon && place && instant !== null
      ? [
          { label: 'Moon phase', value: phaseName(moon.phaseAngle), hint: `${Math.round(moon.illumination * 100)}% of the face is lit` },
          {
            label: 'Moonrise',
            value: details.moon.state === 'normal' ? (details.moon.rise === null ? 'None on this day' : clockTime(details.moon.rise, zone)) : details.moon.state === 'up-all-day' ? 'The Moon does not set' : 'The Moon does not rise',
          },
          {
            label: 'Moonset',
            value: details.moon.state === 'normal' ? (details.moon.set === null ? 'None on this day' : clockTime(details.moon.set, zone)) : details.moon.state === 'up-all-day' ? 'The Moon does not set' : 'The Moon does not rise',
          },
          {
            label: 'Moon now',
            value: `${Math.abs(moonAngle(instant, place).elevation).toFixed(1)}° ${moonAngle(instant, place).elevation >= 0 ? 'above' : 'below'} the horizon`,
            hint: `Bearing ${Math.round(moonAngle(instant, place).azimuth) % 360}° (${compassPoint(moonAngle(instant, place).azimuth)}) · ${Math.round(moon.distance).toLocaleString('en-US')} km away`,
          },
        ]
      : [];

  const summary =
    place && date && rows.length > 0
      ? [`${place.name}, ${longDate(date)} (${zone})`, ...[...rows, ...moonRows].map((r) => `${r.label}: ${r.value}`)].join('\n')
      : '';

  const fixedAt = (patch: Partial<Moment>) => {
    const current: Moment = when ?? { date: date ?? new Date().toISOString().slice(0, 10), minutes: minutesNow };
    setWhen({ ...current, ...patch });
  };

  const goLive = () => {
    setPlaying(false);
    setWhen(null);
    setClock(Date.now());
  };

  const togglePlay = () => {
    if (!playing && !when) fixedAt({});
    setPlaying(!playing);
  };

  const loadExample = (index: number = exampleIndex) => {
    const chosen = EXAMPLES[index];
    if (!chosen) return;
    setExampleIndex(index);
    setPlaying(false);
    setZoneChoice('');
    setText(chosen.place);
    setWhen(chosen.when);
  };

  const clear = () => {
    goLive();
    setZoneChoice('');
    setText('');
    setProjectionId(DEFAULT_SUN_PROJECTION);
  };

  const changePlace = (value: string) => {
    // A zone chosen for the previous place would silently misreport the new one.
    setZoneChoice('');
    setText(value);
  };

  const pickOnMap = (event: MouseEvent) => {
    if (!base) return;
    const box = { x: 0, y: 0, width: SUN_MAP_WIDTH, height: base.height };
    const xy = clientToVirtual(box, (event.currentTarget as Element).getBoundingClientRect(), event.clientX, event.clientY);
    const point = xy ? sunMapPoint(base, xy[0], xy[1]) : null;
    if (point) changePlace(`${point.lat.toFixed(4)}, ${point.lon.toFixed(4)}`);
  };

  const save = async (kind: 'svg' | 'png') => {
    setExportError(null);
    if (!base || instant === null || !date || !place) return;
    try {
      const caption = `${place.name} · ${longDate(date)}, ${zonedTime(instant, zone)}`;
      const svg = exportSunMapSvg(base, instant, place, caption);
      const blob =
        kind === 'svg'
          ? new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
          : await rasterizeSvgToPng(svg, SUN_MAP_WIDTH, base.height, { scale: 2, subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `day-night-map.${kind}`);
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(messageFrom(error, 'Could not export this map.'));
    }
  };

  const zoneOptions = zones.includes(zone) ? zones : [zone, ...zones];
  const marker = place && base ? sunMapXY(base, place) : null;
  const sunMarker = sun && base ? sunMapXY(base, sun) : null;
  const moonMarker = moon && base ? sunMapXY(base, moon.sublunar) : null;
  const canSave = base !== null && instant !== null && place !== null;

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
        <ShareLinkButton getState={(): ShareState => ({ place: text, zone: zoneChoice, when, projection: projectionId })} describe="this place and time" />
        <button type="button" class="btn" onClick={clear} title="Clear the place and return to the current time">
          Clear
        </button>
      </div>

      <PlaceField id="sun-place" label="Place" value={text} onChange={changePlace} invalid={placeError !== null} />
      <ErrorMessage message={placeError ?? dateError ?? loadError} />

      <div class="sun-controls">
        <label class="field">
          <span class="field__label">Date</span>
          <input
            class="input"
            type="date"
            min="1900-01-01"
            max="2100-12-31"
            value={date ?? ''}
            onChange={(event) => {
              const value = (event.target as HTMLInputElement).value;
              if (value) fixedAt({ date: value });
            }}
          />
        </label>
        <label class="field sun-controls__slider">
          <span class="field__label">
            <span>Time</span>
            <span class="tnum">{instant === null ? '' : zonedTime(instant, zone)}</span>
          </span>
          <input
            type="range"
            min="0"
            max="1439"
            step="1"
            value={minutesNow}
            aria-label="Time of day"
            aria-valuetext={instant === null ? undefined : clockTime(instant, zone)}
            onInput={(event) => {
              setPlaying(false);
              fixedAt({ minutes: Number((event.target as HTMLInputElement).value) });
            }}
          />
        </label>
        <span class="tool-bar__group">
          <button type="button" class="btn" onClick={togglePlay} title="Animate through the 24 hours of this date">
            {playing ? 'Pause' : 'Play'}
          </button>
          <button type="button" class={`btn${when ? '' : ' btn--primary'}`} onClick={goLive} aria-pressed={when === null} title="Follow the current time">
            Now
          </button>
        </span>
        <label class="field">
          <span class="field__label">Time zone</span>
          <select
            class="select"
            value={zone}
            title="The zone the times are shown in"
            onChange={(event) => setZoneChoice((event.target as HTMLSelectElement).value)}
          >
            {zoneOptions.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
      </div>
      {guess && !zoneChoice && (
        <span class="field__hint">
          {guess.basis === 'city'
            ? `Times use ${zone}, the zone of the nearest listed city. Change it if that is wrong.`
            : `No listed city is nearby, so times use ${zone}, matched to the longitude. (In "Etc/GMT" names the sign is reversed.)`}
        </span>
      )}

      <div class="field">
        <div class="field__label">
          <span>Day and night {when ? 'at the chosen time' : 'right now'}</span>
          <span class="tool-bar__group">
            <select
              class="select"
              style="width:auto"
              value={projectionId}
              aria-label="Map projection"
              title="Mercator keeps shapes but stretches the poles. A globe projection turns to face your place."
              onChange={(event) => setProjectionId((event.target as HTMLSelectElement).value)}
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
            <button type="button" class="btn" onClick={() => void save('svg')} disabled={!canSave} title="Download this map as an SVG image">
              <span aria-hidden="true">⭳</span> SVG
            </button>
            <button type="button" class="btn" onClick={() => void save('png')} disabled={!canSave} title="Download this map as a PNG image">
              <span aria-hidden="true">⭳</span> PNG
            </button>
          </span>
        </div>
        <svg
          class="sun-world"
          viewBox={`0 0 ${SUN_MAP_WIDTH} ${base?.height ?? SUN_MAP_WIDTH}`}
          role="img"
          aria-label="World map showing which parts are in daylight and which in night"
          onClick={pickOnMap}
        >
          {base && (
            <>
              <path class="sun-sea" d={base.sphere} />
              <path class="sun-graticule" d={base.graticule} />
              <path class="sun-land" d={base.land} />
              {shades.map((d, i) => (
                <path key={i} class="sun-night" d={d} />
              ))}
              <path class="sun-equator" d={base.equator} />
              {base.equatorLabel && (
                <text class="sun-equator-label" x={base.equatorLabel[0]} y={base.equatorLabel[1] - 5}>
                  Equator
                </text>
              )}
            </>
          )}
          {sunMarker && <SunSymbol x={sunMarker[0]} y={sunMarker[1]} />}
          {moonMarker && moon && (
            <g class="sun-moon">
              <title>
                The Moon is directly overhead here: {phaseName(moon.phaseAngle).toLowerCase()}, {Math.round(moon.illumination * 100)}% lit
              </title>
              <circle cx={moonMarker[0]} cy={moonMarker[1]} r={MOON_RADIUS} fill={MOON_COLORS.dark} stroke={MOON_COLORS.edge} stroke-width="1.2" />
              <path d={moonLitPath(moonMarker[0], moonMarker[1], MOON_RADIUS, moon)} fill={MOON_COLORS.lit} />
            </g>
          )}
          {marker && <circle class="sun-place" cx={marker[0]} cy={marker[1]} r="7" />}
        </svg>
        <span class="field__hint">
          Click the map to choose a place. The Sun and Moon symbols mark where each is directly overhead
          {sun ? ` (${formatLatLon(sun, 1)})` : ''}; the shading deepens through the three twilights into night.
        </span>
      </div>
      <ErrorMessage message={exportError} />

      {status && <p class="sun-status">{status}</p>}
      {rows.length > 0 && (
        <>
          <ResultRows rows={rows} label="Sun times" />
          <ResultRows rows={moonRows} label="Moon" />
          <div>
            <CopyButton value={summary} label="Copy all times" describe="sun times" />
          </div>
        </>
      )}
      {details && angle && instant !== null && (
        <>
          <SunPathCharts day={details.chart} references={details.references} now={{ ms: instant, ...angle }} zone={zone} />
          <details>
            <summary>Hour-by-hour table</summary>
            <div class="sun-table">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Height</th>
                    <th scope="col">Bearing</th>
                    <th scope="col">Sky</th>
                  </tr>
                </thead>
                <tbody>
                  {details.chart.samples
                    .filter((_, i) => i % 6 === 0)
                    .map((s) => (
                      <tr key={s.ms}>
                        <td class="tnum">{clockTime(s.ms, zone)}</td>
                        <td class="tnum">{s.elevation.toFixed(1)}°</td>
                        <td class="tnum">
                          {Math.round(s.azimuth) % 360}° {compassPoint(s.azimuth)}
                        </td>
                        <td>{phaseOf(s.elevation)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}

      <style>{`
        .sun-controls { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: flex-end; }
        .sun-controls > .field { margin: 0; }
        .sun-controls__slider { flex: 1 1 14rem; }
        .sun-controls__slider input { width: 100%; accent-color: var(--accent); }
        /* Square projections (Mercator, the globes) are capped in height and centred. */
        .sun-world { display: block; width: 100%; height: auto; max-height: 40rem; min-height: 14rem; cursor: crosshair; }
        .sun-world path { vector-effect: non-scaling-stroke; }
        /* Day and night are the information here, so the map keeps its own daylight colours in both
           themes: theme surfaces are too dark in dark mode for the night shading to show. */
        .sun-sea { fill: #bfdcf0; }
        :root[data-theme='dark'] .sun-sea { fill: #8fb8d8; }
        @media (prefers-color-scheme: dark) { :root:not([data-theme='light']) .sun-sea { fill: #8fb8d8; } }
        .sun-graticule { fill: none; stroke: #ffffff; stroke-opacity: 0.5; stroke-width: 1px; }
        .sun-land { fill: #a9c795; stroke: #6f8f66; stroke-width: 0.4px; }
        .sun-night { fill: #0b1a33; fill-opacity: 0.24; pointer-events: none; }
        .sun-equator { fill: none; stroke: #c0392b; stroke-width: 1.2px; stroke-dasharray: 8 5; pointer-events: none; }
        .sun-equator-label { fill: #0f151c; stroke: #ffffff; stroke-width: 3px; paint-order: stroke; font-size: 12px; font-family: var(--font-sans); pointer-events: none; }
        .sun-rays { stroke: ${SUN_COLORS.edge}; stroke-width: 2.5px; stroke-linecap: round; }
        .sun-place { fill: var(--danger); stroke: var(--paper); stroke-width: 2px; }
        .sun-status { margin: 0; font-weight: 600; }
        .sun-table { overflow-x: auto; max-height: 20rem; }
        .sun-table table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
        .sun-table th, .sun-table td { padding: var(--space-1) var(--space-2); text-align: left; border-bottom: 1px solid var(--border); }
      `}</style>
    </div>
  );
}
