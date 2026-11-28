import { useEffect, useMemo, useState } from 'preact/hooks';
import { CRS_CATALOG, CRS_GROUPS, findCrs, utmZoneFor } from '../lib/tools/crsCatalog';
import { COORDINATE_EXAMPLES, type CoordinateMode } from '../lib/tools/coordinateExamples';
import { type AxisOrder, formatLatLon, formatLatLonDms } from '../lib/tools/geoCoordinates';
import type { FeatureCollection } from '../lib/tools/geoGeometry';
import { readGeoJson } from '../lib/tools/geoJson';
import { collectionShapes, coordinateDecimals } from '../lib/tools/geoMap';
import type { CrsSpec } from '../lib/tools/reproject';
import { messageFrom } from '../lib/tools/result';
import { readShareStateFromLocation } from '../lib/shareLink';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { FindingList, type FindingItem } from './shared/FindingList';
import { GeoMap } from './shared/GeoMap';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { useTextFileDrop } from './shared/useTextFileDrop';

type ReprojectModule = typeof import('../lib/tools/reproject');

/** proj4 is ~30 KB gzipped; it loads with the module, after the page is interactive. */
let modulePromise: Promise<ReprojectModule> | null = null;
const loadModule = (): Promise<ReprojectModule> => (modulePromise ??= import('../lib/tools/reproject'));

const CUSTOM = 'custom';
const MAX_ROWS_SHOWN = 500;
const MAX_ERRORS_SHOWN = 20;
const DEFAULT_EXAMPLE = COORDINATE_EXAMPLES[0];

const DECIMAL_CHOICES: { value: string; label: string }[] = [
  { value: 'auto', label: 'Auto (7 for degrees, 3 for metres)' },
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => ({ value: String(d), label: String(d) })),
];

interface ShareState {
  from: string;
  to: string;
  customFrom: string;
  customTo: string;
  mode: CoordinateMode;
  order: AxisOrder;
  decimals: number | null;
  input: string;
}

const isMode = (v: unknown): v is CoordinateMode => v === 'lines' || v === 'geojson';
const isOrder = (v: unknown): v is AxisOrder => v === 'latlon' || v === 'lonlat';
const isCrsChoice = (v: unknown): v is string => typeof v === 'string' && (v === CUSTOM || findCrs(v) !== undefined);

/** The CRS <select>, grouped like the catalogue, with a "custom definition" entry at the end. */
function CrsSelect({ value, label, onChange }: { value: string; label: string; onChange: (code: string) => void }) {
  return (
    <select class="select" value={value} aria-label={label} onChange={(event) => onChange((event.target as HTMLSelectElement).value)}>
      {CRS_GROUPS.map((group) => (
        <optgroup key={group} label={group}>
          {CRS_CATALOG.filter((c) => c.group === group).map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} — {c.name}
            </option>
          ))}
        </optgroup>
      ))}
      <optgroup label="Other">
        <option value={CUSTOM}>Custom: paste a PROJ string or WKT…</option>
      </optgroup>
    </select>
  );
}

const axisHint = (spec: CrsSpec | null, order: AxisOrder): string => {
  if (!spec) return '';
  if (spec.kind === 'geographic') return order === 'latlon' ? 'latitude, longitude (decimal or DMS)' : 'longitude, latitude';
  if (spec.kind === 'geocentric') return 'X, Y, Z in metres';
  return `easting, northing in ${spec.unit === 'us-foot' ? 'US survey feet' : spec.unit === 'foot' ? 'feet' : 'metres'}`;
};

export default function CoordinateConverter() {
  const [mod, setMod] = useState<ReprojectModule | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exampleId, setExampleId] = useState(DEFAULT_EXAMPLE?.id ?? '');
  const [from, setFrom] = useState(DEFAULT_EXAMPLE?.from ?? 'EPSG:4326');
  const [to, setTo] = useState(DEFAULT_EXAMPLE?.to ?? 'EPSG:3857');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [mode, setMode] = useState<CoordinateMode>(DEFAULT_EXAMPLE?.mode ?? 'lines');
  const [order, setOrder] = useState<AxisOrder>('latlon');
  const [decimals, setDecimals] = useState<number | null>(null);
  const [input, setInput] = useState(DEFAULT_EXAMPLE?.text ?? '');
  const { isDragActive, dropHandlers } = useTextFileDrop(setInput);

  useEffect(() => {
    let live = true;
    loadModule().then(
      (m) => live && setMod(m),
      (error: unknown) => live && setLoadError(`The projection library could not be loaded (${messageFrom(error, 'unknown error')}). Reload the page to try again.`)
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const v = restored.value;
      if (isCrsChoice(v.from)) setFrom(v.from);
      if (isCrsChoice(v.to)) setTo(v.to);
      if (typeof v.customFrom === 'string') setCustomFrom(v.customFrom);
      if (typeof v.customTo === 'string') setCustomTo(v.customTo);
      if (isMode(v.mode)) setMode(v.mode);
      if (isOrder(v.order)) setOrder(v.order);
      if (v.decimals === null || (typeof v.decimals === 'number' && Number.isInteger(v.decimals) && v.decimals >= 0 && v.decimals <= 12)) setDecimals(v.decimals ?? null);
      if (typeof v.input === 'string') setInput(v.input);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const resolve = (choice: string, customText: string) => {
    if (!mod) return null;
    if (choice === CUSTOM) return mod.customSpec(customText);
    const crs = findCrs(choice);
    return crs ? { ok: true as const, value: mod.specOf(crs) } : null;
  };
  const fromSpec = useMemo(() => resolve(from, customFrom), [mod, from, customFrom]);
  const toSpec = useMemo(() => resolve(to, customTo), [mod, to, customTo]);
  const fromOk = fromSpec?.ok ? fromSpec.value : null;
  const toOk = toSpec?.ok ? toSpec.value : null;

  const lines = useMemo(
    () => (mod && fromOk && toOk && mode === 'lines' && input.trim() !== '' ? mod.convertLines(input, fromOk, toOk, { order, decimals }) : null),
    [mod, fromOk, toOk, mode, input, order, decimals]
  );
  const geojson = useMemo(
    () => (mod && fromOk && toOk && mode === 'geojson' && input.trim() !== '' ? mod.convertGeoJson(input, fromOk, toOk, decimals) : null),
    [mod, fromOk, toOk, mode, input, decimals]
  );

  const outputText = lines?.ok ? lines.value.text : geojson?.ok ? geojson.value.text : '';
  const conversionError = lines && !lines.ok ? lines.error : geojson && !geojson.ok ? geojson.error : null;
  const rows = lines?.ok ? lines.value.rows : [];
  const lineErrors = lines?.ok ? lines.value.errors : [];

  // The map always shows WGS 84, whatever the two systems are.
  const mapCollection = useMemo((): FeatureCollection | null => {
    if (lines?.ok) {
      return {
        type: 'FeatureCollection',
        features: lines.value.rows.flatMap((r) => (r.wgs84 ? [{ type: 'Feature' as const, properties: { label: r.label }, geometry: { type: 'Point' as const, coordinates: [r.wgs84.lon, r.wgs84.lat] } }] : [])),
      };
    }
    if (geojson?.ok) {
      const read = readGeoJson(geojson.value.wgs84Text);
      return read.ok ? read.value.collection : null;
    }
    return null;
  }, [lines, geojson]);
  const mapBbox = useMemo(() => {
    let box: [number, number, number, number] | null = null;
    for (const f of mapCollection?.features ?? []) {
      const visit = (p: number[]) => {
        const [x = 0, y = 0] = p;
        box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
      };
      const g = f.geometry;
      if (g?.type === 'Point') visit(g.coordinates);
      else if (g?.type === 'LineString' || g?.type === 'MultiPoint') g.coordinates.forEach(visit);
      else if (g?.type === 'Polygon' || g?.type === 'MultiLineString') g.coordinates.forEach((r) => r.forEach(visit));
      else if (g?.type === 'MultiPolygon') g.coordinates.forEach((p) => p.forEach((r) => r.forEach(visit)));
    }
    return box;
  }, [mapCollection]);
  const shapes = useMemo(() => (mapCollection ? collectionShapes(mapCollection, coordinateDecimals(mapBbox)) : []), [mapCollection, mapBbox]);

  const firstWgs = rows.find((r) => r.wgs84)?.wgs84 ?? null;
  const suggestedUtm = firstWgs && Math.abs(firstWgs.lat) <= 84 ? utmZoneFor(firstWgs.lat, firstWgs.lon) : null;
  const declared = geojson?.ok ? geojson.value.declared : null;
  const declaredCrs = declared ? findCrs(declared) : undefined;

  const loadExample = (id: string = exampleId) => {
    const chosen = COORDINATE_EXAMPLES.find((e) => e.id === id);
    if (!chosen) return;
    setExampleId(id);
    setFrom(chosen.from);
    setTo(chosen.to);
    setMode(chosen.mode);
    setOrder('latlon');
    setDecimals(null);
    setInput(chosen.text);
  };
  const swap = () => {
    setFrom(to);
    setTo(from);
    setCustomFrom(customTo);
    setCustomTo(customFrom);
    // The output becomes the input, so converting twice gets you back where you started.
    if (outputText) setInput(outputText);
  };
  const clear = () => setInput('');

  const findings: FindingItem[] = [
    ...lineErrors.slice(0, MAX_ERRORS_SHOWN).map((e) => ({ id: `e-${e.line}`, severity: 'danger' as const, title: `Line ${e.line} was skipped`, detail: e.message })),
    ...rows
      .filter((r) => r.warning)
      .slice(0, MAX_ERRORS_SHOWN)
      .map((r) => ({ id: `w-${r.line}`, severity: 'warning' as const, title: `Line ${r.line}`, detail: r.warning ?? '' })),
  ];
  const outputExtension = mode === 'geojson' ? 'geojson' : 'txt';

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Examples, input type and sharing">
        <button type="button" class="btn" onClick={() => loadExample()} title={`Load: ${COORDINATE_EXAMPLES.find((e) => e.id === exampleId)?.label ?? 'an example'}`}>
          Load example
        </button>
        <select
          class="select"
          style="width:auto"
          value={exampleId}
          aria-label="Example to load"
          title="Choosing an example loads it, with its two coordinate systems"
          onChange={(event) => loadExample((event.target as HTMLSelectElement).value)}
        >
          {COORDINATE_EXAMPLES.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
        <div class="seg" role="group" aria-label="Input type">
          <button type="button" class="seg__btn" aria-pressed={mode === 'lines'} onClick={() => setMode('lines')} title="One coordinate pair per line, optionally with a Name: in front">
            Coordinate list
          </button>
          <button type="button" class="seg__btn" aria-pressed={mode === 'geojson'} onClick={() => setMode('geojson')} title="Reproject every coordinate of a GeoJSON file">
            GeoJSON
          </button>
        </div>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={(): ShareState => ({ from, to, customFrom, customTo, mode, order, decimals, input })} describe="these coordinates and systems" />
        <button type="button" class="btn" onClick={clear} disabled={input === ''} title="Clear the input">
          Clear
        </button>
      </div>

      <div class="cc-systems">
        <div class="field">
          <span class="field__label">
            <span>From</span>
            {fromOk && <span class="field__hint">{axisHint(fromOk, order)}</span>}
          </span>
          <CrsSelect value={from} label="From coordinate system" onChange={setFrom} />
          {from === CUSTOM && (
            <textarea
              class="textarea textarea--short"
              spellcheck={false}
              aria-label="Source system definition"
              placeholder="+proj=tmerc +lat_0=0 +lon_0=9 +k=0.9996 +x_0=500000 +y_0=0 +datum=WGS84 +units=m — or WKT: PROJCS[…]"
              value={customFrom}
              onInput={(event) => setCustomFrom((event.target as HTMLTextAreaElement).value)}
            />
          )}
          {from === CUSTOM && customFrom.trim() !== '' && <ErrorMessage message={fromSpec && !fromSpec.ok ? fromSpec.error : null} />}
        </div>
        <button type="button" class="btn cc-swap" onClick={swap} title="Swap the two systems, and use the output as the new input">
          <span aria-hidden="true">⇄</span> Swap
        </button>
        <div class="field">
          <span class="field__label">
            <span>To</span>
            {toOk && <span class="field__hint">{axisHint(toOk, order)}</span>}
          </span>
          <CrsSelect value={to} label="To coordinate system" onChange={setTo} />
          {to === CUSTOM && (
            <textarea
              class="textarea textarea--short"
              spellcheck={false}
              aria-label="Target system definition"
              placeholder="+proj=… or WKT"
              value={customTo}
              onInput={(event) => setCustomTo((event.target as HTMLTextAreaElement).value)}
            />
          )}
          {to === CUSTOM && customTo.trim() !== '' && <ErrorMessage message={toSpec && !toSpec.ok ? toSpec.error : null} />}
        </div>
      </div>

      <div class="tool-bar">
        {mode === 'lines' && (fromOk?.kind === 'geographic' || toOk?.kind === 'geographic') && (
          <label class="checkbox">
            <span class="field__hint">Latitude/longitude order</span>
            <select
              class="select"
              style="width:auto"
              value={order}
              aria-label="Latitude and longitude order"
              title="For plain numbers in a geographic system. Google Maps and most people write latitude first; GeoJSON, proj4 and most code put longitude first. Lines with N/S/E/W letters are read either way."
              onChange={(event) => setOrder((event.target as HTMLSelectElement).value as AxisOrder)}
            >
              <option value="latlon">Latitude, longitude</option>
              <option value="lonlat">Longitude, latitude</option>
            </select>
          </label>
        )}
        <label class="checkbox">
          <span class="field__hint">Decimals</span>
          <select
            class="select"
            style="width:auto"
            value={decimals === null ? 'auto' : String(decimals)}
            aria-label="Decimal places"
            title="7 decimals of a degree is about 1 cm; 3 decimals of a metre is 1 mm"
            onChange={(event) => {
              const v = (event.target as HTMLSelectElement).value;
              setDecimals(v === 'auto' ? null : Number(v));
            }}
          >
            {DECIMAL_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {suggestedUtm && to !== suggestedUtm.code && mode === 'lines' && (
          <button type="button" class="btn" onClick={() => setTo(suggestedUtm.code)} title="Convert to the UTM zone the first point falls in">
            Use UTM zone {suggestedUtm.zone}
            {suggestedUtm.south ? 'S' : 'N'} ({suggestedUtm.code})
          </button>
        )}
      </div>

      <ErrorMessage message={loadError} />
      {declaredCrs && declaredCrs.code !== from && (
        <p class="field__hint" role="status">
          This file says its coordinates are in {declaredCrs.code} ({declaredCrs.name}).{' '}
          <button type="button" class="btn" onClick={() => setFrom(declaredCrs.code)}>
            Convert from {declaredCrs.code}
          </button>
        </p>
      )}

      <div class="panes panes--split">
        <div class="field">
          <label class="field__label" for="cc-input">
            <span>{mode === 'geojson' ? 'GeoJSON' : 'Coordinates, one per line'}</span>
            {rows.length > 0 && <span class="field__hint">{rows.length.toLocaleString('en-US')} converted</span>}
          </label>
          <textarea
            id="cc-input"
            class={`textarea cc-input${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder={mode === 'geojson' ? 'Paste or drop a GeoJSON file.' : 'Big Ben: 51.500729, -0.124625\n530000, 180000\n\nOne point per line, with an optional "Name:" in front.'}
            value={input}
            aria-invalid={conversionError !== null || lineErrors.length > 0}
            onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
        </div>
        <div class="field">
          <div class="field__label">
            <span>Result{toOk?.code ? ` in ${toOk.code}` : ''}</span>
            <span class="tool-bar__group">
              <CopyButton value={outputText} describe="the converted coordinates" />
              <DownloadButton value={outputText} filename={`converted.${outputExtension}`} mimeType={mode === 'geojson' ? 'application/geo+json' : 'text/plain'} describe="the converted coordinates" />
            </span>
          </div>
          <pre class="output cc-output" tabIndex={0} aria-label="Converted coordinates" aria-live="polite">
            {!mod && !loadError ? 'Loading the projection library…' : outputText || (input.trim() === '' ? 'The converted coordinates appear here.' : '')}
          </pre>
        </div>
      </div>

      <ErrorMessage message={conversionError} />
      {geojson?.ok && geojson.value.notes.length > 0 && (
        <ul class="cc-notes">
          {geojson.value.notes.map((note) => (
            <li key={note} class="field__hint">
              {note}
            </li>
          ))}
        </ul>
      )}
      {findings.length > 0 && <FindingList items={findings} />}

      <GeoMap
        shapes={shapes}
        bbox={mapBbox}
        selected={null}
        label={mapCollection ? `Map of the ${mapCollection.features.length} converted features` : 'Empty map'}
        placeholder="Converted points are shown here, in WGS 84."
        filenameStem="converted"
      />

      {rows.length > 0 && (
        <section class="cc-section" aria-label="Every point">
          <div class="cc-table-wrap">
            <table class="cc-table">
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col">Name</th>
                  <th scope="col">{toOk?.code ?? 'Result'}</th>
                  <th scope="col">WGS 84 (lat, lon)</th>
                  <th scope="col">Degrees, minutes, seconds</th>
                  <th scope="col" title="Military Grid Reference System, 1 m precision">MGRS</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, MAX_ROWS_SHOWN).map((r) => {
                  const written = r.label ? r.text.slice(r.label.length + 2) : r.text;
                  return (
                    <tr key={r.line}>
                      <td class="tnum">{r.line}</td>
                      <td>{r.label}</td>
                      <td class="tnum">{written}</td>
                      <td class="tnum">{r.wgs84 ? formatLatLon(r.wgs84, 6) : '—'}</td>
                      <td class="tnum">{r.wgs84 ? formatLatLonDms(r.wgs84) : '—'}</td>
                      <td class="tnum">{r.wgs84 && mod ? (mod.mgrsOf(r.wgs84) ?? '—') : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > MAX_ROWS_SHOWN && <p class="field__hint">Showing the first {MAX_ROWS_SHOWN} of {rows.length.toLocaleString('en-US')}; Copy and Download include all of them.</p>}
        </section>
      )}

      <style>{`
        .cc-systems { display: grid; gap: var(--space-3); grid-template-columns: 1fr; align-items: end; }
        @media (min-width: 48rem) { .cc-systems { grid-template-columns: 1fr auto 1fr; } }
        .cc-systems .select { width: 100%; }
        .cc-swap { justify-self: center; }
        .cc-input { min-height: 16rem; }
        .cc-output { min-height: 16rem; max-height: 24rem; overflow: auto; white-space: pre; }
        .cc-notes { margin: 0; padding-left: 1.25rem; display: grid; gap: var(--space-1); }
        .cc-section { display: flex; flex-direction: column; gap: var(--space-2); }
        .cc-table-wrap { overflow: auto; max-height: 24rem; border: 1px solid var(--border); border-radius: var(--radius); }
        .cc-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
        .cc-table th, .cc-table td { padding: 0.4rem 0.65rem; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }
        .cc-table thead th { position: sticky; top: 0; background: var(--surface-2); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: .04em; color: var(--text-muted); }
      `}</style>
    </div>
  );
}
