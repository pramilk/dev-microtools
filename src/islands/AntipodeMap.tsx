import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  OVERLAY_HEIGHT,
  OVERLAY_WIDTH,
  OVER_SURFACE_M,
  THROUGH_EARTH_M,
  antipodeOf,
  describeSide,
  exportOverlaySvg,
  landOf,
  renderOverlay,
} from '../lib/tools/antipode';
import type { CountryShape } from '../lib/tools/data/worldCountries110m';
import { type LatLon, formatLatLon, formatLatLonDms } from '../lib/tools/geoCoordinates';
import { nearestCity, resolvePlace } from '../lib/tools/places';
import { messageFrom } from '../lib/tools/result';
import { readShareStateFromLocation } from '../lib/shareLink';
import { AntipodeGlobe, AntipodeWorldMap } from './AntipodeViews';
import { CopyButton } from './shared/CopyButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { PlaceField } from './shared/PlaceField';
import { ResultRows, type ResultRow } from './shared/ResultRows';
import { ShareLinkButton } from './shared/ShareLinkButton';
import { downloadUrl } from './shared/downloadUrl';
import { rasterizeSvgToPng } from './shared/rasterizeSvg';

/** The first is the default, and must match `example` in antipode-map.mdx. */
const EXAMPLES = [
  { place: 'Madrid, Spain', label: 'Madrid → New Zealand' },
  { place: 'Shanghai, China', label: 'Shanghai → Argentina' },
  { place: 'Quito, Ecuador', label: 'Quito → Sumatra' },
  { place: 'London, United Kingdom', label: 'London → open ocean' },
  { place: 'New York, United States', label: 'New York → Indian Ocean' },
] as const;

const km = (metres: number): string => `${Math.round(metres / 1000).toLocaleString('en-US')} km`;
const miles = (metres: number): string => `${Math.round(metres / 1609.344).toLocaleString('en-US')} miles`;

const coordinatesText = (p: LatLon): string => `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;

interface ShareState {
  place: string;
}

export default function AntipodeMap() {
  const [text, setText] = useState<string>(EXAMPLES[0].place);
  const [exampleIndex, setExampleIndex] = useState(0);
  const [shapes, setShapes] = useState<readonly CountryShape[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    import('../lib/tools/data/worldCountries110m').then(
      (m) => live && setShapes(m.WORLD_COUNTRIES),
      (error: unknown) => live && setLoadError(`The country outlines could not be loaded: ${messageFrom(error, 'unknown error')}`)
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    void readShareStateFromLocation<Partial<ShareState>>().then((restored) => {
      if (!restored?.ok) return;
      if (typeof restored.value.place === 'string') setText(restored.value.place);
      history.replaceState(null, '', window.location.pathname);
    });
  }, []);

  const resolved = useMemo(() => resolvePlace(text), [text]);
  const place = resolved.ok ? resolved.value : null;
  const other = useMemo(() => (place ? antipodeOf(place) : null), [place?.lat, place?.lon]);
  const error = !resolved.ok && text.trim() !== '' ? resolved.error : null;

  const land = useMemo(() => (shapes ? landOf(shapes) : null), [shapes]);
  const overlay = useMemo(() => (land ? renderOverlay(land) : null), [land]);
  const here = useMemo(() => (shapes && place ? describeSide(place, shapes) : null), [shapes, place?.lat, place?.lon]);
  const there = useMemo(() => (shapes && other ? describeSide(other, shapes) : null), [shapes, other]);
  const city = other ? nearestCity(other) : null;

  const where = there ? (there.country ?? `the ${there.ocean ?? 'ocean'}`) : '';
  const sentence =
    place && there
      ? `The other side of the world from ${place.name} is in ${where}` +
        (there.land ? `, about ${km(there.land.distance)} from the nearest land (${there.land.country}).` : '.')
      : '';

  const rows: ResultRow[] =
    place && other
      ? [
          { label: 'Antipode', value: formatLatLon(other, 4), hint: formatLatLonDms(other) },
          {
            label: 'Your point',
            value: formatLatLon(place, 4),
            hint: here ? (here.country ?? `In the ${here.ocean ?? 'ocean'}`) : formatLatLonDms(place),
          },
          ...(city ? [{ label: 'Nearest major city to the antipode', value: city.city.label, hint: `${km(city.distance)} (${miles(city.distance)}) away, from the built-in list` }] : []),
          { label: 'Straight through the Earth', value: km(THROUGH_EARTH_M), hint: `${miles(THROUGH_EARTH_M)}, the diameter of the planet` },
          { label: 'Over the surface', value: km(OVER_SURFACE_M), hint: `${miles(OVER_SURFACE_M)} — the same whichever direction you set off` },
          { label: 'Sun and seasons', value: '12 hours apart, seasons reversed', hint: 'Solar noon at one end is solar midnight at the other' },
        ]
      : [];

  const summary = sentence ? [sentence, ...rows.map((r) => `${r.label}: ${r.value}`)].join('\n') : '';

  const loadExample = (index: number = exampleIndex) => {
    const chosen = EXAMPLES[index];
    if (!chosen) return;
    setExampleIndex(index);
    setText(chosen.place);
  };

  const buildSvg = (): string | null =>
    overlay && place && other ? exportOverlaySvg(overlay, { ...place, name: place.name }, { ...other, name: 'Antipode' }) : null;

  const save = async (kind: 'svg' | 'png') => {
    setExportError(null);
    const svg = buildSvg();
    if (!svg) return;
    try {
      const blob =
        kind === 'svg'
          ? new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
          : await rasterizeSvgToPng(svg, OVERLAY_WIDTH, OVERLAY_HEIGHT, { scale: 2, subject: 'map' });
      const url = URL.createObjectURL(blob);
      downloadUrl(url, `antipode-map.${kind}`);
      URL.revokeObjectURL(url);
    } catch (failure) {
      setExportError(messageFrom(failure, 'Could not export this map.'));
    }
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
            <option key={e.place} value={String(i)}>
              {e.label}
            </option>
          ))}
        </select>
        <span class="tool-bar__spacer" />
        <ShareLinkButton getState={(): ShareState => ({ place: text })} describe="this place" />
        <button type="button" class="btn" onClick={() => setText('')} disabled={text === ''} title="Clear the place">
          Clear
        </button>
      </div>

      <PlaceField id="antipode-place" label="Where are you?" value={text} onChange={setText} invalid={error !== null} />
      <ErrorMessage message={error ?? loadError} />

      {!place && !error && <p class="field__hint">Enter a city or coordinates, press Use my location, or click the map below.</p>}

      {sentence && (
        <p class="antipode-answer" role="status">
          {sentence}
        </p>
      )}

      {place && other && (
        <div class="antipode-globes">
          <AntipodeGlobe point={place} land={land} markerClass="antipode-here" title={`Here: ${place.name}`} label={`Globe centred on ${place.name}`} onPick={(p) => setText(coordinatesText(p))} />
          {/* Clicking the far globe moves its point there, so yours follows to the opposite side. */}
          <AntipodeGlobe
            point={other}
            land={land}
            markerClass="antipode-there"
            title={`Other side: ${where || formatLatLon(other, 2)}`}
            label="Globe centred on the antipode"
            onPick={(p) => setText(coordinatesText(antipodeOf(p)))}
          />
        </div>
      )}

      {rows.length > 0 && (
        <>
          <ResultRows rows={rows} label="Antipode details" />
          <div>
            <CopyButton value={summary} label="Copy summary" describe="summary" />
          </div>
        </>
      )}

      <AntipodeWorldMap
        overlay={overlay}
        place={place}
        other={other}
        onPick={(p) => setText(coordinatesText(p))}
        actions={
          <>
            <button type="button" class="btn" onClick={() => void save('svg')} disabled={!overlay || !place} title="Download the whole map as an SVG image">
              <span aria-hidden="true">⭳</span> SVG
            </button>
            <button type="button" class="btn" onClick={() => void save('png')} disabled={!overlay || !place} title="Download the whole map as a PNG image">
              <span aria-hidden="true">⭳</span> PNG
            </button>
          </>
        }
      />
      <ErrorMessage message={exportError} />

      <style>{`
        .antipode-answer { margin: 0; font-size: var(--text-lg); font-weight: 600; }
        .antipode-globes { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--space-4); }
        .antipode-globe { margin: 0; text-align: center; }
        .antipode-globe svg { display: block; width: 100%; max-width: 22rem; margin: 0 auto; aspect-ratio: 1; cursor: grab; }
        .antipode-overlay { display: block; width: 100%; height: auto; aspect-ratio: 2; cursor: crosshair; border: 1px solid var(--border); border-radius: var(--radius-lg); }
        .antipode-overlay--zoomed { cursor: grab; }
        .antipode-globe svg:active, .antipode-overlay--zoomed:active { cursor: grabbing; }
        .antipode-globe svg path, .antipode-overlay path, .antipode-overlay circle { vector-effect: non-scaling-stroke; }
        .antipode-globe .antipode-controls { justify-content: center; }
        .antipode-zoom { min-width: 5ch; text-align: center; }
        .antipode-sea { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1px; }
        .antipode-graticule { fill: none; stroke: var(--border); stroke-width: 1px; }
        .antipode-land { fill: var(--border-strong); stroke: var(--surface); stroke-width: 0.4px; }
        .antipode-flipped { fill: var(--accent); fill-opacity: 0.3; stroke: var(--accent); stroke-width: 0.8px; }
        .antipode-here { fill: var(--danger); stroke: var(--paper); stroke-width: 2px; }
        .antipode-there { fill: var(--accent); stroke: var(--paper); stroke-width: 2px; }
        .antipode-legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); }
        .antipode-key { display: inline-block; width: 0.75rem; height: 0.75rem; border-radius: 2px; vertical-align: -1px; }
        .antipode-key--land { background: var(--border-strong); }
        .antipode-key--flipped { background: var(--accent-border); border: 1px solid var(--accent); }
        .antipode-key--here { background: var(--danger); border-radius: 50%; }
        .antipode-key--there { background: var(--accent); border-radius: 50%; }
      `}</style>
    </div>
  );
}
