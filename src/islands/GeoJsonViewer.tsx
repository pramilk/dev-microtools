import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  type BBox,
  type Feature,
  DEFAULT_TRANSFORM,
  countPositions,
  formatArea,
  formatLength,
  geometryArea,
  geometryBbox,
  geometryLength,
  summarizeCollection,
  transformCollection,
} from '../lib/tools/geoGeometry';
import { type GeoOutputFormat, GEO_OUTPUT_FORMATS, GEO_OUTPUT_FORMAT_IDS, isGeoOutputFormat, writeGeoOutput } from '../lib/tools/geoWriters';
import { GEO_EXAMPLES } from '../lib/tools/geoExamples';
import { type GeoFormat, GEO_FORMATS, GEO_FORMAT_LABELS, isGeoFormat, readGeoInput } from '../lib/tools/geoReaders';
import { type GeoIssue, REPAIRABLE_CODES, countBySeverity, validateCollection } from '../lib/tools/geoValidate';
import { collectionShapes, coordinateDecimals } from '../lib/tools/geoMap';
import { readShareStateFromLocation } from '../lib/shareLink';
import { ErrorMessage } from './shared/ErrorMessage';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { FindingList, type FindingItem } from './shared/FindingList';
import { GeoMap } from './shared/GeoMap';
import { useTextFileDrop } from './shared/useTextFileDrop';

/** Re-reading a multi-megabyte file on every keystroke would make typing lag. */
const LARGE_INPUT = 200_000;
const LARGE_INPUT_DEBOUNCE_MS = 300;
const MAX_FINDINGS_SHOWN = 100;
const MAX_ROWS_SHOWN = 500;
/** Above this the output pane shows a preview; Copy and Download still use the full text. */
const OUTPUT_PREVIEW_CHARS = 200_000;

const DECIMAL_OPTIONS: { value: string; label: string }[] = [
  { value: 'keep', label: 'Keep all' },
  { value: '7', label: '7 (~1 cm)' },
  { value: '6', label: '6 (~10 cm)' },
  { value: '5', label: '5 (~1 m)' },
  { value: '4', label: '4 (~10 m)' },
  { value: '3', label: '3 (~100 m)' },
];

type FormatChoice = GeoFormat | 'auto';

interface ShareState {
  input: string;
  format: FormatChoice;
  swap: boolean;
  repair: boolean;
  decimals: number | null;
  outputFormat: GeoOutputFormat;
}

const isDecimals = (value: unknown): value is number | null => value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10);

/** A short human label for a feature: its name-like property, else its id. */
function featureName(feature: Feature): string {
  const props = feature.properties ?? {};
  for (const key of ['name', 'Name', 'NAME', 'title', 'label']) {
    const value = props[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
    if (typeof value === 'number') return String(value);
  }
  return feature.id !== undefined ? String(feature.id) : '';
}

function featureSize(feature: Feature): string {
  const area = geometryArea(feature.geometry);
  if (area > 0) return formatArea(area);
  const length = geometryLength(feature.geometry);
  return length > 0 ? formatLength(length) : '—';
}

const plural = (count: number, one: string): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : `${one}s`}`;

const formatValue = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value) ?? 'null');

const formatBbox = (bbox: BBox): string => bbox.map((n) => Number(n.toFixed(5))).join(', ');

const toFinding = (issue: GeoIssue, index: number): FindingItem => ({
  id: `${index}-${issue.code}`,
  severity: issue.severity === 'error' ? 'danger' : 'warning',
  title: issue.path === '' ? 'Whole file' : issue.path,
  detail: REPAIRABLE_CODES.has(issue.code) ? `${issue.message} Turn on "Repair geometry" to fix it.` : issue.message,
});

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (delayMs === 0) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return delayMs === 0 ? value : debounced;
}

export default function GeoJsonViewer() {
  const [input, setInput] = useState('');
  const [format, setFormat] = useState<FormatChoice>('auto');
  const [swap, setSwap] = useState(DEFAULT_TRANSFORM.swap);
  const [repair, setRepair] = useState(DEFAULT_TRANSFORM.repair);
  const [decimals, setDecimals] = useState<number | null>(DEFAULT_TRANSFORM.decimals);
  const [selected, setSelected] = useState<number | null>(null);
  const [exampleId, setExampleId] = useState(GEO_EXAMPLES[0]?.id ?? '');
  const [outputFormat, setOutputFormat] = useState<GeoOutputFormat>('geojson');
  const [zoomTo, setZoomTo] = useState<{ bbox: BBox; seq: number } | null>(null);
  const { isDragActive, dropHandlers } = useTextFileDrop(setInput);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      const v = restored.value;
      if (typeof v.input === 'string') setInput(v.input);
      if (v.format === 'auto' || isGeoFormat(v.format)) setFormat(v.format);
      if (typeof v.swap === 'boolean') setSwap(v.swap);
      if (typeof v.repair === 'boolean') setRepair(v.repair);
      if (isDecimals(v.decimals)) setDecimals(v.decimals);
      if (isGeoOutputFormat(v.outputFormat)) setOutputFormat(v.outputFormat);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const source = useDebounced(input, input.length > LARGE_INPUT ? LARGE_INPUT_DEBOUNCE_MS : 0);
  const pending = source !== input;

  const read = useMemo(() => (source.trim() === '' ? null : readGeoInput(source, format)), [source, format]);
  const parsed = read?.ok ? read.value : null;

  const output = useMemo(
    () => (parsed ? transformCollection(parsed.collection, { swap, repair, decimals }) : null),
    [parsed, swap, repair, decimals]
  );
  const summary = useMemo(() => (output ? summarizeCollection(output) : null), [output]);
  const shapes = useMemo(() => (output && summary ? collectionShapes(output, coordinateDecimals(summary.bbox)) : []), [output, summary]);
  const fixesOn = swap || repair || decimals !== null;
  const remaining = useMemo(() => (output && parsed && fixesOn ? validateCollection(output, (i) => parsed.geometryPaths[i] ?? `feature ${i + 1}`) : null), [output, parsed, fixesOn]);
  const written = useMemo(() => (output ? writeGeoOutput(output, outputFormat) : null), [output, outputFormat]);
  const outputText = written?.text ?? '';
  const outputInfo = GEO_OUTPUT_FORMATS[outputFormat];

  // A new dataset invalidates the selection (indices would point at different features).
  useEffect(() => setSelected(null), [parsed]);

  const issues = parsed?.issues ?? [];
  const counts = countBySeverity(issues);
  const selectedFeature = selected !== null ? output?.features[selected] : undefined;

  const example = GEO_EXAMPLES.find((e) => e.id === exampleId) ?? GEO_EXAMPLES[0];
  // Resets the fixes too, so each example is first shown exactly as written.
  const loadExample = (id: string = exampleId) => {
    const chosen = GEO_EXAMPLES.find((e) => e.id === id);
    if (!chosen) return;
    setExampleId(id);
    setFormat('auto');
    setSwap(false);
    setRepair(false);
    setDecimals(null);
    setInput(chosen.text);
  };
  const clear = () => {
    setInput('');
    setSwap(false);
    setRepair(false);
    setDecimals(null);
  };

  const typeSummary = summary
    ? Object.entries(summary.typeCounts)
        .map(([type, n]) => `${n.toLocaleString('en-US')} ${type}`)
        .join(', ')
    : '';

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Examples and input format">
        <button type="button" class="btn" onClick={() => loadExample()} title={example ? `Load: ${example.description}` : 'Load an example'}>
          Load example
        </button>
        <select
          class="select"
          style="width:auto"
          value={exampleId}
          aria-label="Example to load"
          title={example ? `${example.description} — choosing an example loads it` : 'Choosing an example loads it'}
          onChange={(event) => loadExample((event.target as HTMLSelectElement).value)}
        >
          {GEO_EXAMPLES.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label}
            </option>
          ))}
        </select>
        <label class="checkbox">
          <span class="field__hint">Format</span>
          <select
            class="select"
            style="width:auto"
            value={format}
            aria-label="Input format"
            title="Auto-detect recognises GeoJSON, KML, GPX, WKT, CSV with coordinate columns and encoded polylines; pick one to force it"
            onChange={(event) => setFormat((event.target as HTMLSelectElement).value as FormatChoice)}
          >
            <option value="auto">Auto-detect</option>
            {GEO_FORMATS.map((f) => (
              <option key={f} value={f}>
                {GEO_FORMAT_LABELS[f]}
              </option>
            ))}
          </select>
        </label>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={(): ShareState => ({ input, format, swap, repair, decimals, outputFormat })} describe="this data and its fixes" />
        <button type="button" class="btn" onClick={clear} disabled={input === ''} title="Clear the input and reset the fixes">
          Clear
        </button>
      </div>

      <div class="panes geo-panes">
        <div class="field">
          <label class="field__label" for="geo-input">
            <span>GeoJSON, KML, GPX, WKT, CSV or polyline</span>
            {parsed && (
              <span class="field__hint">
                {format === 'auto' ? 'Detected: ' : ''}
                {GEO_FORMAT_LABELS[parsed.format]}
              </span>
            )}
          </label>
          <textarea
            id="geo-input"
            class={`textarea geo-input${isDragActive ? ' textarea--drag-active' : ''}`}
            spellcheck={false}
            autocomplete="off"
            placeholder={'{ "type": "Point", "coordinates": [-0.1276, 51.5072] }\n\nOr POINT (-0.1276 51.5072), a KML or GPX file, a CSV with lat/lon columns, or an encoded polyline. You can also drop a file here.'}
            value={input}
            aria-invalid={read !== null && !read.ok}
            aria-describedby="geo-input-status"
            onInput={(event) => setInput((event.target as HTMLTextAreaElement).value)}
            {...dropHandlers}
          />
        </div>

        <div class="geo-map-col">
          <GeoMap
            shapes={shapes}
            bbox={summary?.bbox ?? null}
            selected={selected}
            onSelect={setSelected}
            zoomTo={zoomTo}
            label={summary ? `Map of ${summary.featureCount} features` : 'Empty map'}
            placeholder={pending ? 'Reading…' : 'Load the example, paste geo data, or drop a .geojson, .kml, .gpx, .wkt or .csv file to see it on the map.'}
            filenameStem="map"
          />
          {selectedFeature && selected !== null && (
            <section class="result-card geo-selected-card" aria-label="Selected feature">
              <div class="geo-selected-card__head">
                <p class="result-card__title">
                  Feature {selected + 1}
                  {featureName(selectedFeature) ? ` — ${featureName(selectedFeature)}` : ''}
                </p>
                <span class="tool-bar__group">
                  {selectedFeature.geometry && (
                    <button
                      type="button"
                      class="btn"
                      onClick={() => {
                        const box = geometryBbox(selectedFeature.geometry);
                        if (box) setZoomTo((z) => ({ bbox: box, seq: (z?.seq ?? 0) + 1 }));
                      }}
                    >
                      Zoom to
                    </button>
                  )}
                  <button type="button" class="btn" onClick={() => setSelected(null)}>
                    Close
                  </button>
                </span>
              </div>
              <p class="field__hint">
                {selectedFeature.geometry
                  ? `${selectedFeature.geometry.type} · ${plural(countPositions(selectedFeature.geometry), 'position')} · ${featureSize(selectedFeature)}`
                  : 'No geometry (null)'}
              </p>
              {selectedFeature.properties && Object.keys(selectedFeature.properties).length > 0 ? (
                <dl class="geo-props">
                  {Object.entries(selectedFeature.properties).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{formatValue(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p class="field__hint">No properties.</p>
              )}
            </section>
          )}
        </div>
      </div>

      <div id="geo-input-status">
        <ErrorMessage message={read && !read.ok ? read.error : null} />
      </div>

      {summary && (
        <p class="stats" aria-label="Summary">
          <span class="stats__item">
            <strong>{summary.featureCount.toLocaleString('en-US')}</strong> {summary.featureCount === 1 ? 'feature' : 'features'}
            {typeSummary ? ` (${typeSummary}${summary.nullGeometryCount ? `, ${summary.nullGeometryCount} without geometry` : ''})` : ''}
          </span>
          <span class="stats__item">
            <strong>{summary.positionCount.toLocaleString('en-US')}</strong> positions
          </span>
          {summary.totalLength > 0 && (
            <span class="stats__item" title="Great-circle length of all line features">
              Length <strong>{formatLength(summary.totalLength)}</strong>
            </span>
          )}
          {summary.totalArea > 0 && (
            <span class="stats__item" title="Area of all polygon features on a spherical Earth, holes subtracted">
              Area <strong>{formatArea(summary.totalArea)}</strong>
            </span>
          )}
          {summary.bbox && (
            <span class="stats__item" title="Bounding box as [west, south, east, north]">
              BBox <strong class="tnum">[{formatBbox(summary.bbox)}]</strong>
            </span>
          )}
        </p>
      )}

      {output && written && (
        <section class="geo-section" aria-label="Convert and export">
          <h3 class="geo-section__title">Convert to another format</h3>
          <div class="tool-bar">
            <span class="field__hint">Convert to</span>
            <div class="seg" role="group" aria-label="Output format">
              {GEO_OUTPUT_FORMAT_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  class="seg__btn"
                  aria-pressed={outputFormat === id}
                  onClick={() => setOutputFormat(id)}
                  title={`Convert the data${fixesOn ? ', with your fixes applied,' : ''} to ${GEO_OUTPUT_FORMATS[id].label}`}
                >
                  {GEO_OUTPUT_FORMATS[id].label}
                </button>
              ))}
            </div>
          </div>
          <div class="field">
            <div class="field__label">
              <span>
                {outputInfo.label} output{fixesOn ? ' (with fixes)' : ''}
              </span>
              <span class="tool-bar__group">
                <CopyButton value={outputText} label={`Copy ${outputInfo.label}`} describe={`the ${outputInfo.label} output`} />
                <DownloadButton
                  value={outputText}
                  filename={`data.${outputInfo.extension}`}
                  mimeType={outputInfo.mimeType}
                  label={`Download .${outputInfo.extension}`}
                  describe={`the ${outputInfo.label} output`}
                />
              </span>
            </div>
            {written.notes.map((note) => (
              <p key={note} class="msg msg--info">
                {note}
              </p>
            ))}
            <pre class={`output geo-output${outputText === '' ? ' output--empty' : ''}`} tabIndex={0} aria-label="Converted output">
              {outputText === ''
                ? `Nothing in this data can be written as ${outputInfo.label}.`
                : outputText.length > OUTPUT_PREVIEW_CHARS
                  ? `${outputText.slice(0, OUTPUT_PREVIEW_CHARS)}\n\n… preview truncated — Copy or Download gets the full ${(outputText.length / 1_000_000).toFixed(1)} MB.`
                  : outputText}
            </pre>
          </div>
        </section>
      )}

      {parsed && (
        <section class="geo-section" aria-label="Validation">
          <h3 class="geo-section__title">Validation</h3>
          {issues.length === 0 ? (
            <p class="msg msg--success">
              {parsed.format === 'geojson'
                ? 'Valid GeoJSON — no RFC 7946 problems found.'
                : `Read ${parsed.collection.features.length.toLocaleString('en-US')} ${parsed.collection.features.length === 1 ? 'feature' : 'features'} from ${GEO_FORMAT_LABELS[parsed.format]} — no geometry problems found.`}
            </p>
          ) : (
            <>
              <p class="field__hint">
                {counts.error > 0 && `${counts.error} ${counts.error === 1 ? 'error' : 'errors'}`}
                {counts.error > 0 && counts.warning > 0 && ', '}
                {counts.warning > 0 && `${counts.warning} ${counts.warning === 1 ? 'warning' : 'warnings'}`}
              </p>
              <FindingList items={issues.slice(0, MAX_FINDINGS_SHOWN).map(toFinding)} />
              {issues.length > MAX_FINDINGS_SHOWN && (
                <p class="field__hint">…and {(issues.length - MAX_FINDINGS_SHOWN).toLocaleString('en-US')} more.</p>
              )}
            </>
          )}
        </section>
      )}

      {parsed && (
        <section class="geo-section" aria-label="Fixes">
          <h3 class="geo-section__title">Fixes</h3>
          <div class="tool-bar" role="group" aria-label="Fixes applied to the map and the output">
            <label class="checkbox" title="Swap the first two values of every position, for data written as [latitude, longitude]">
              <input type="checkbox" checked={swap} onChange={(event) => setSwap((event.target as HTMLInputElement).checked)} />
              Swap lon/lat
            </label>
            <label class="checkbox" title="Close open rings, drop repeated points and fix winding order to RFC 7946">
              <input type="checkbox" checked={repair} onChange={(event) => setRepair((event.target as HTMLInputElement).checked)} />
              Repair geometry
            </label>
            <label class="checkbox">
              <span class="field__hint">Decimals</span>
              <select
                class="select"
                style="width:auto"
                value={decimals === null ? 'keep' : String(decimals)}
                aria-label="Coordinate decimals"
                title="Round coordinates to shrink the file. RFC 7946 suggests 6 decimals (about 10 cm) is plenty"
                onChange={(event) => {
                  const value = (event.target as HTMLSelectElement).value;
                  setDecimals(value === 'keep' ? null : Number(value));
                }}
              >
                {DECIMAL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p class="field__hint">Fixes apply to the map and to the converted output; the validation above always describes your original input.</p>
          {remaining && (
            <p class={`msg ${remaining.length === 0 ? 'msg--success' : 'msg--info'}`}>
              {remaining.length === 0
                ? 'With these fixes, the output passes every geometry check.'
                : `With these fixes, ${remaining.length} ${remaining.length === 1 ? 'geometry problem remains' : 'geometry problems remain'}: ${remaining[0]?.message ?? ''}`}
            </p>
          )}
        </section>
      )}

      {output && output.features.length > 0 && (
        <section class="geo-section" aria-label="Features">
          <h3 class="geo-section__title">Features</h3>
          <div class="geo-table-wrap">
            <table class="geo-table">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Name</th>
                  <th scope="col">Geometry</th>
                  <th scope="col">Positions</th>
                  <th scope="col">Size</th>
                </tr>
              </thead>
              <tbody>
                {output.features.slice(0, MAX_ROWS_SHOWN).map((feature, index) => (
                  <tr key={index} class={selected === index ? 'geo-table__row--selected' : undefined}>
                    <td class="tnum">
                      <button
                        type="button"
                        class="geo-table__select"
                        aria-pressed={selected === index}
                        onClick={() => setSelected(selected === index ? null : index)}
                        title="Highlight this feature on the map and show its properties"
                      >
                        {index + 1}
                      </button>
                    </td>
                    <td>{featureName(feature) || <span class="field__hint">—</span>}</td>
                    <td>{feature.geometry?.type ?? 'null'}</td>
                    <td class="tnum">{countPositions(feature.geometry).toLocaleString('en-US')}</td>
                    <td class="tnum">{featureSize(feature)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {output.features.length > MAX_ROWS_SHOWN && (
            <p class="field__hint">
              Showing the first {MAX_ROWS_SHOWN} of {output.features.length.toLocaleString('en-US')} features; click any feature on the map to inspect it.
            </p>
          )}
        </section>
      )}

      <style>{`
        @media (min-width: 62rem) {
          .geo-panes { grid-template-columns: 1fr 1.5fr; }
        }
        .geo-input { min-height: 30rem; }
        .geo-map-col { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
        .geo-selected-card__head { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; justify-content: space-between; }
        .geo-props { display: grid; gap: var(--space-1); margin: 0; max-height: 14rem; overflow: auto; font-size: var(--text-sm); }
        .geo-props > div { display: grid; grid-template-columns: minmax(6rem, 30%) 1fr; gap: var(--space-3); }
        .geo-props dt { color: var(--text-muted); font-family: var(--font-mono); overflow-wrap: anywhere; }
        .geo-props dd { margin: 0; font-family: var(--font-mono); overflow-wrap: anywhere; white-space: pre-wrap; }
        /* Sits right under the map, so it stays compact and scrolls rather than pushing validation off-screen. */
        .geo-output { max-height: 18rem; overflow: auto; }
        .geo-section { display: flex; flex-direction: column; gap: var(--space-2); }
        .geo-section__title { margin: 0; font-size: var(--text-base); }
        .geo-table-wrap { overflow: auto; max-height: 24rem; border: 1px solid var(--border); border-radius: var(--radius); }
        .geo-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
        .geo-table th, .geo-table td { padding: 0.4rem 0.65rem; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }
        .geo-table td:nth-child(2) { white-space: normal; overflow-wrap: anywhere; }
        .geo-table thead th { position: sticky; top: 0; background: var(--surface-2); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: .04em; color: var(--text-muted); }
        .geo-table__row--selected td { background: var(--accent-subtle); }
        .geo-table__select { background: none; border: none; padding: 0; font: inherit; color: var(--accent); cursor: pointer; text-decoration: underline; }
        .geo-table__select:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
      `}</style>
    </div>
  );
}
