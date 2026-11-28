import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  DISTANCE_EXAMPLES,
  DISTANCE_UNITS,
  type DistanceUnit,
  computeRoute,
  featuresBbox,
  formatBearing,
  formatDistance,
  isDistanceUnit,
  routeFeatures,
  routeSummary,
} from '../lib/tools/distanceRoute';
import { type AxisOrder, formatLatLon, formatLatLonDms, parsePointLines } from '../lib/tools/geoCoordinates';
import { vincentyDirect } from '../lib/tools/geodesy';
import { collectionShapes } from '../lib/tools/geoMap';
import { readShareStateFromLocation } from '../lib/shareLink';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { FindingList } from './shared/FindingList';
import { GeoMap } from './shared/GeoMap';
import { ResultRows, type ResultRow } from './shared/ResultRows';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { useTextFileDrop } from './shared/useTextFileDrop';

const UNIT_IDS = Object.keys(DISTANCE_UNITS) as DistanceUnit[];
const DEFAULT_EXAMPLE = DISTANCE_EXAMPLES[0];
const MAP_DECIMALS = 5;
const MAX_ERRORS_SHOWN = 20;

interface ShareState {
  input: string;
  unit: DistanceUnit;
  rhumb: boolean;
  order: AxisOrder;
}

const isOrder = (v: unknown): v is AxisOrder => v === 'latlon' || v === 'lonlat';

/** "×1.031 (3.1% longer)" — how much longer `a` is than `b`. */
const longerBy = (a: number, b: number): string => (b > 0 ? `${(((a - b) / b) * 100).toFixed(2)}%` : '0%');

export default function DistanceBearingCalculator() {
  const [input, setInput] = useState(DEFAULT_EXAMPLE?.text ?? '');
  const [exampleId, setExampleId] = useState(DEFAULT_EXAMPLE?.id ?? '');
  const [unit, setUnit] = useState<DistanceUnit>('km');
  const [showRhumb, setShowRhumb] = useState(true);
  const [order, setOrder] = useState<AxisOrder>('latlon');
  const [fromIndex, setFromIndex] = useState(0);
  const [bearingText, setBearingText] = useState('45');
  const [distanceText, setDistanceText] = useState('1000');
  const { isDragActive, dropHandlers } = useTextFileDrop(setInput);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const v = restored.value;
      if (typeof v.input === 'string') setInput(v.input);
      if (isDistanceUnit(v.unit)) setUnit(v.unit);
      if (typeof v.rhumb === 'boolean') setShowRhumb(v.rhumb);
      if (isOrder(v.order)) setOrder(v.order);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const parsed = useMemo(() => parsePointLines(input, order), [input, order]);
  const { points, errors } = parsed;
  const route = useMemo(() => computeRoute(points), [points]);
  const features = useMemo(() => routeFeatures(points, route, showRhumb), [points, route, showRhumb]);
  const shapes = useMemo(
    () => collectionShapes(features, MAP_DECIMALS).map((s) => ({ ...s, secondary: features.features[s.index]?.properties?.['kind'] === 'rhumb' })),
    [features]
  );
  const bbox = useMemo(() => featuresBbox(features), [features]);

  const example = DISTANCE_EXAMPLES.find((e) => e.id === exampleId) ?? DEFAULT_EXAMPLE;
  const loadExample = (id: string = exampleId) => {
    const chosen = DISTANCE_EXAMPLES.find((e) => e.id === id);
    if (!chosen) return;
    setExampleId(id);
    setOrder('latlon');
    setInput(chosen.text);
  };

  const addPoint = ([lon, lat]: [number, number]) => {
    const line = `${lat.toFixed(MAP_DECIMALS)}, ${lon.toFixed(MAP_DECIMALS)}`;
    const point = order === 'latlon' ? line : `${lon.toFixed(MAP_DECIMALS)}, ${lat.toFixed(MAP_DECIMALS)}`;
    setInput((text) => (text.trim() === '' ? point : `${text.replace(/\s+$/, '')}\n${point}`));
  };

  /** Dragging a stop on the map rewrites that stop's line, keeping its name. */
  const movePoint = (featureIndex: number, [lon, lat]: [number, number]) => {
    const stop = features.features[featureIndex]?.properties?.['stop'];
    const point = typeof stop === 'number' ? points[stop - 1] : undefined;
    if (!point) return;
    const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
    const pair = order === 'latlon' ? `${lat.toFixed(MAP_DECIMALS)}, ${wrapped.toFixed(MAP_DECIMALS)}` : `${wrapped.toFixed(MAP_DECIMALS)}, ${lat.toFixed(MAP_DECIMALS)}`;
    setInput((text) => {
      const lines = text.split(/\r?\n/);
      if (point.line - 1 >= lines.length) return text;
      lines[point.line - 1] = point.label ? `${point.label}: ${pair}` : pair;
      return lines.join('\n');
    });
  };

  /** Deletes one input line (a stop), so the legs either side of it join up. */
  const removeLine = (line: number) =>
    setInput((text) =>
      text
        .split(/\r?\n/)
        .filter((_, i) => i !== line - 1)
        .join('\n')
    );

  const name = (i: number): string => {
    const p = points[i];
    return p ? p.label || `Point ${i + 1}` : '';
  };

  const single = route.legs.length === 1 ? route.legs[0] : undefined;
  const otherUnits = (metres: number) =>
    UNIT_IDS.filter((u) => u !== unit && u !== 'm')
      .map((u) => formatDistance(metres, u))
      .join(' · ');

  const singleRows: ResultRow[] = single
    ? [
        {
          label: single.ellipsoidal ? 'Distance (WGS 84 ellipsoid)' : 'Distance (sphere)',
          value: formatDistance(single.distance, unit),
          hint: otherUnits(single.distance),
        },
        { label: 'Initial bearing', value: formatBearing(single.initialBearing), hint: 'The direction to set off in, clockwise from true north' },
        { label: 'Final bearing', value: formatBearing(single.finalBearing), hint: 'The direction you are heading on arrival; it differs because the great circle curves' },
        {
          label: 'Great circle on a sphere',
          value: formatDistance(single.sphericalDistance, unit),
          hint: `Haversine with a mean radius of 6,371 km — ${longerBy(Math.max(single.sphericalDistance, single.distance), Math.min(single.sphericalDistance, single.distance))} ${single.sphericalDistance > single.distance ? 'more' : 'less'} than the ellipsoid`,
        },
        {
          label: 'Rhumb line (constant bearing)',
          value: `${formatDistance(single.rhumb.distance, unit)} on ${formatBearing(single.rhumb.bearing)}`,
          copyValue: formatDistance(single.rhumb.distance, unit),
          hint: `${longerBy(single.rhumb.distance, single.sphericalDistance)} longer than the great circle; a straight line on a Mercator map`,
        },
        { label: 'Midpoint', value: formatLatLon(single.midpoint, 6), hint: formatLatLonDms(single.midpoint) },
      ]
    : [];

  // Destination point from one of the stops.
  const start = points[Math.min(fromIndex, Math.max(0, points.length - 1))];
  const bearing = Number(bearingText);
  const distance = Number(distanceText);
  const destinationError =
    bearingText.trim() === '' || !Number.isFinite(bearing)
      ? 'Enter a bearing in degrees, for example 45.'
      : distanceText.trim() === '' || !Number.isFinite(distance) || distance < 0
        ? 'Enter a distance of zero or more.'
        : distance * DISTANCE_UNITS[unit].metres > 20_003_931
          ? 'That is further than halfway round the Earth; enter a shorter distance.'
          : null;
  const destination = start && !destinationError ? vincentyDirect(start, bearing, distance * DISTANCE_UNITS[unit].metres) : null;

  const summary = routeSummary(route, unit);

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Examples, coordinate order and sharing">
        <button type="button" class="btn" onClick={() => loadExample()} title={example ? `Load: ${example.label}` : 'Load an example'}>
          Load example
        </button>
        <select
          class="select"
          style="width:auto"
          value={exampleId}
          aria-label="Example to load"
          title="Choosing an example loads it"
          onChange={(event) => loadExample((event.target as HTMLSelectElement).value)}
        >
          {DISTANCE_EXAMPLES.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
        <label class="checkbox">
          <span class="field__hint">Bare numbers are</span>
          <select
            class="select"
            style="width:auto"
            value={order}
            aria-label="Coordinate order"
            title="Which number comes first when a line has no N/S/E/W letters. Google Maps copies latitude first; GeoJSON and most code use longitude first."
            onChange={(event) => setOrder((event.target as HTMLSelectElement).value as AxisOrder)}
          >
            <option value="latlon">Latitude, longitude</option>
            <option value="lonlat">Longitude, latitude</option>
          </select>
        </label>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={(): ShareState => ({ input, unit, rhumb: showRhumb, order })} describe="these points" />
        <button type="button" class="btn" onClick={() => setInput('')} disabled={input === ''} title="Remove all points">
          Clear
        </button>
      </div>

      <div class="panes dist-panes">
        <div class="field">
          <label class="field__label" for="distance-input">
            <span>Points, one per line</span>
            <span class="field__hint">
              {points.length.toLocaleString('en-US')} point{points.length === 1 ? '' : 's'}
            </span>
          </label>
          <textarea
            id="distance-input"
            class={`textarea dist-input${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder={'Heathrow: 51.4700, -0.4543\nJFK: 40°38′29″N 73°46′41″W\n\nDecimal degrees or degrees-minutes-seconds, with an optional "Name:" in front. Or click the map to add points.'}
            value={input}
            aria-invalid={errors.length > 0}
            onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
        </div>
        <div class="dist-map-col">
          <GeoMap
            shapes={shapes}
            bbox={bbox}
            selected={null}
            onPick={addPoint}
            onPointDrag={movePoint}
            hint="Click the map to add a point, drag a point to move it. Scroll to zoom, drag the map to pan."
            label={points.length > 0 ? `Map of ${points.length} points and the route between them` : 'Empty map'}
            placeholder="Enter two or more points, or click the map to add them."
            filenameStem="route"
          />
          <div class="tool-bar">
            <label class="checkbox" title="Also draw the rhumb line: the route that keeps one compass bearing, straight on this Mercator map">
              <input type="checkbox" checked={showRhumb} onChange={(event) => setShowRhumb((event.target as HTMLInputElement).checked)} />
              Show rhumb line (dashed)
            </label>
          </div>
        </div>
      </div>

      {errors.length > 0 && (
        <section aria-label="Lines that could not be read">
          <FindingList
            items={errors.slice(0, MAX_ERRORS_SHOWN).map((e) => ({
              id: `line-${e.line}`,
              severity: 'danger' as const,
              title: `Line ${e.line} was skipped`,
              detail: e.message,
            }))}
          />
          {errors.length > MAX_ERRORS_SHOWN && <p class="field__hint">…and {(errors.length - MAX_ERRORS_SHOWN).toLocaleString('en-US')} more.</p>}
        </section>
      )}

      <div class="tool-bar">
        <span class="field__hint">Units</span>
        <div class="seg" role="group" aria-label="Distance units">
          {UNIT_IDS.map((id) => (
            <button key={id} type="button" class="seg__btn" aria-pressed={unit === id} onClick={() => setUnit(id)}>
              {DISTANCE_UNITS[id].label}
            </button>
          ))}
        </div>
      </div>

      {route.legs.length === 0 ? (
        <p class="field__hint dist-empty">Enter at least two points to measure the distance and bearing between them.</p>
      ) : single ? (
        <ResultRows rows={singleRows} label="Distance and bearing" />
      ) : (
        <section class="dist-section" aria-label="Route">
          <div class="field__label">
            <span>
              {route.legs.length} legs · total <strong>{formatDistance(route.total, unit)}</strong>
              <span class="field__hint"> · rhumb lines {formatDistance(route.rhumbTotal, unit)}</span>
            </span>
            <CopyButton value={summary} label="Copy summary" describe="the route summary" />
          </div>
          <div class="dist-table-wrap">
            <table class="dist-table">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">From → to</th>
                  <th scope="col">Distance</th>
                  <th scope="col">Initial bearing</th>
                  <th scope="col">Final bearing</th>
                  <th scope="col">Rhumb line</th>
                  <th scope="col">
                    <span class="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {route.legs.map((leg, i) => (
                  <tr key={`${leg.from.line}-${leg.to.line}`}>
                    <td class="tnum">{i + 1}</td>
                    <td>
                      {name(i)} → {name(i + 1)}
                    </td>
                    <td class="tnum">
                      {formatDistance(leg.distance, unit)}
                      {!leg.ellipsoidal && ' *'}
                    </td>
                    <td class="tnum">{formatBearing(leg.initialBearing)}</td>
                    <td class="tnum">{formatBearing(leg.finalBearing)}</td>
                    <td class="tnum">
                      {formatDistance(leg.rhumb.distance, unit)} on {leg.rhumb.bearing.toFixed(1)}°
                    </td>
                    <td>
                      <button type="button" class="btn dist-remove" onClick={() => removeLine(leg.to.line)} title={`Remove ${name(i + 1)} from the route`} aria-label={`Remove ${name(i + 1)}`}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {route.legs.some((leg) => !leg.ellipsoidal) && (
        <p class="field__hint">
          {single ? '' : '* '}These points are almost exactly opposite each other on the globe, where the ellipsoid formula does not converge, so the
          distance is measured on a sphere (accurate to about 0.5%).
        </p>
      )}

      <section class="result-card dist-section" aria-label="Destination point">
        <p class="result-card__title">Destination point — where a bearing and distance take you</p>
        <div class="dist-direct">
          <label class="field">
            <span class="field__label">From</span>
            <select class="select" value={String(fromIndex)} disabled={points.length === 0} onChange={(e) => setFromIndex(Number((e.target as HTMLSelectElement).value))}>
              {points.length === 0 && <option value="0">Add a point first</option>}
              {points.map((p, i) => (
                <option key={`${p.line}`} value={String(i)}>
                  {p.label || `Point ${i + 1}`} ({formatLatLon(p, 4)})
                </option>
              ))}
            </select>
          </label>
          <label class="field">
            <span class="field__label">Bearing (°)</span>
            <input class="input" inputMode="decimal" value={bearingText} title="Degrees clockwise from true north: 0 north, 90 east, 180 south, 270 west" onInput={(e) => setBearingText((e.target as HTMLInputElement).value)} />
          </label>
          <label class="field">
            <span class="field__label">Distance ({DISTANCE_UNITS[unit].short})</span>
            <input class="input" inputMode="decimal" value={distanceText} onInput={(e) => setDistanceText((e.target as HTMLInputElement).value)} />
          </label>
        </div>
        {start && <ErrorMessage message={destinationError} />}
        {destination && (
          <>
            <ResultRows
              label="Destination"
              rows={[
                { label: 'Arrive at', value: formatLatLon(destination, 6), hint: formatLatLonDms(destination) },
                { label: 'Final bearing', value: formatBearing(destination.finalBearing) },
              ]}
            />
            <div class="tool-bar">
              <button type="button" class="btn" onClick={() => addPoint([destination.lon, destination.lat])} title="Append this point to the list, to see the leg on the map">
                Add to the points
              </button>
            </div>
          </>
        )}
      </section>

      <style>{`
        @media (min-width: 62rem) { .dist-panes { grid-template-columns: 1fr 1.5fr; } }
        .dist-input { min-height: 30rem; }
        .dist-map-col { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
        .dist-section { display: flex; flex-direction: column; gap: var(--space-3); }
        .dist-empty { margin: 0; }
        .dist-table-wrap { overflow: auto; max-height: 24rem; border: 1px solid var(--border); border-radius: var(--radius); }
        .dist-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
        .dist-table th, .dist-table td { padding: 0.4rem 0.65rem; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }
        .dist-table td:nth-child(2) { white-space: normal; }
        .dist-table thead th { position: sticky; top: 0; background: var(--surface-2); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: .04em; color: var(--text-muted); }
        .dist-remove { padding-block: 0.15rem; font-size: var(--text-xs); }
        .dist-direct { display: grid; gap: var(--space-3); grid-template-columns: 1fr; }
        @media (min-width: 48rem) { .dist-direct { grid-template-columns: 2fr 1fr 1fr; } }
      `}</style>
    </div>
  );
}
