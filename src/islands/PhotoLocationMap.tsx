import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatLatLon, formatLatLonDms } from '../lib/tools/geoCoordinates';
import { collectionShapes } from '../lib/tools/geoMap';
import type { BBox } from '../lib/tools/geoGeometry';
import { GEO_OUTPUT_FORMATS, type GeoOutputFormat, writeGeoOutput } from '../lib/tools/geoWriters';
import { isPhotoName } from '../lib/tools/photoExif';
import {
  EXAMPLE_PHOTOS,
  type PhotoEntry,
  type PhotoSource,
  type ScanResult,
  cameraOf,
  exportCollection,
  folderOf,
  formatTaken,
  isLocated,
  photoFeatures,
  scanPhotos,
  sortByTaken,
  summarise,
} from '../lib/tools/photoMap';
import { formatDistance } from '../lib/tools/distanceRoute';
import { CopyButton } from './shared/CopyButton';
import { DownloadButton } from './shared/DownloadButton';
import { ErrorMessage } from './shared/ErrorMessage';
import { GeoMap } from './shared/GeoMap';

// No share link on purpose: the input is the visitor's own photo files, which cannot go in a URL,
// and their GPS positions are exactly the kind of private data a shared link would leak.

const EXPORT_FORMATS: GeoOutputFormat[] = ['geojson', 'kml', 'gpx', 'csv'];
const MAX_ROWS_SHOWN = 500;
const PREVIEWABLE = new Set(['jpeg', 'png', 'webp']);
/** Degrees around a photo when jumping to it: close, but wide enough to keep the coastline drawn. */
const ZOOM_PAD = 0.6;

interface Scanned {
  result: ScanResult;
  /** File for each scanned photo id (absent for the example). */
  files: (File | undefined)[];
  example: boolean;
}

/** Reads a file's bytes on demand — only the slices the metadata parser asks for. */
const readerFor = (file: File) => ({
  size: file.size,
  read: async (offset: number, length: number) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
});

/** Every file under a dropped folder (or the dropped files themselves), with its folder path. */
async function filesFromDrop(items: DataTransferItemList): Promise<{ file: File; path: string }[]> {
  const out: { file: File; path: string }[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      out.push({ file, path: `${path}${file.name}` });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries returns at most ~100 entries per call; keep calling until it returns none.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (batch.length === 0) break;
        for (const child of batch) await walk(child, `${path}${entry.name}/`);
      }
    }
  };
  const entries = Array.from(items)
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => e !== null && e !== undefined);
  for (const entry of entries) await walk(entry, '');
  return out;
}

export default function PhotoLocationMap() {
  const [scanned, setScanned] = useState<Scanned | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; located: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [route, setRoute] = useState(true);
  const [exportFormat, setExportFormat] = useState<GeoOutputFormat>('geojson');
  const [preview, setPreview] = useState<{ url: string; kind: 'photo' | 'thumbnail' } | null>(null);
  const [zoomTo, setZoomTo] = useState<{ bbox: BBox; seq: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const cancelled = useRef(false);
  /** Bumped by every new scan and by Clear, so a scan that was superseded never shows its result. */
  const generation = useRef(0);
  const folderInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);

  // `webkitdirectory` is not in the JSX attribute types; every current browser supports it.
  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '');
  }, []);

  const scanning = progress !== null && scanned === null;

  const scan = async (items: { file: File; path: string }[]) => {
    setError(null);
    setScanned(null);
    setSelected(null);
    cancelled.current = false;
    generation.current += 1;
    const mine = generation.current;
    const photos = items.filter((i) => isPhotoName(i.file.name));
    if (photos.length === 0) {
      setProgress(null);
      setError(
        items.length === 0
          ? 'That folder is empty.'
          : `None of the ${items.length.toLocaleString('en-US')} files is a photo (JPEG, HEIC, PNG, WebP, TIFF, DNG or camera raw). Choose the folder your photos are in.`
      );
      return;
    }
    setProgress({ done: 0, total: photos.length, located: 0 });
    const sources: PhotoSource[] = photos.map(({ file, path }) => ({ name: file.name, folder: folderOf(path), size: file.size, reader: () => readerFor(file) }));
    let last = 0;
    const result = await scanPhotos(sources, {
      onProgress: (p) => {
        // Re-render at most every 25 files, so a big folder does not spend its time painting.
        if (p.done - last >= 25 || p.done === p.total) {
          last = p.done;
          setProgress(p);
        }
      },
      isCancelled: () => cancelled.current,
    });
    if (mine !== generation.current) return;
    result.notPhotos = items.length - photos.length;
    setScanned({ result, files: photos.map((p) => p.file), example: false });
    setProgress(null);
  };

  const onPick = (input: HTMLInputElement | null) => {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = '';
    if (files.length > 0) void scan(files.map((file) => ({ file, path: file.webkitRelativePath || file.name })));
  };

  const loadExample = () => {
    generation.current += 1;
    setError(null);
    setSelected(null);
    setScanned({ result: { photos: [...EXAMPLE_PHOTOS], notPhotos: 0, unreadable: [], cancelled: false }, files: [], example: true });
  };
  const clear = () => {
    cancelled.current = true;
    generation.current += 1;
    setScanned(null);
    setProgress(null);
    setSelected(null);
    setError(null);
  };

  const photos = scanned?.result.photos ?? [];
  const located = useMemo(() => sortByTaken(photos.filter(isLocated)), [photos]);
  const withoutLocation = useMemo(() => photos.filter((p) => !isLocated(p)), [photos]);
  const summary = useMemo(() => summarise(photos), [photos]);
  const features = useMemo(() => photoFeatures(located, route), [located, route]);
  const shapes = useMemo(() => collectionShapes(features, 6).map((s) => ({ ...s, secondary: s.index >= located.length })), [features, located.length]);
  const bbox = useMemo((): BBox | null => {
    if (located.length === 0) return null;
    const lons = located.map((p) => p.meta.lon ?? 0);
    const lats = located.map((p) => p.meta.lat ?? 0);
    return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
  }, [located]);
  const photo = selected !== null && selected < located.length ? located[selected] : undefined;
  const written = useMemo(() => (located.length > 0 ? writeGeoOutput(exportCollection(located), exportFormat) : null), [located, exportFormat]);

  // Preview for the selected photo: the image itself where the browser can show it, else the
  // small JPEG thumbnail most cameras embed in the EXIF (this is what makes HEIC previewable).
  useEffect(() => {
    setPreview(null);
    const file = photo ? scanned?.files[photo.id] : undefined;
    if (!photo || !file) return;
    let url: string | null = null;
    if (PREVIEWABLE.has(photo.meta.format)) {
      url = URL.createObjectURL(file);
      setPreview({ url, kind: 'photo' });
    } else if (photo.meta.thumbnail) {
      const { offset, length } = photo.meta.thumbnail;
      url = URL.createObjectURL(new Blob([file.slice(offset, offset + length)], { type: 'image/jpeg' }));
      setPreview({ url, kind: 'thumbnail' });
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo, scanned]);

  const show = (index: number) => {
    const p = located[index];
    if (!p) return;
    setSelected(index);
    const lon = p.meta.lon ?? 0;
    const lat = p.meta.lat ?? 0;
    setZoomTo({ bbox: [lon - ZOOM_PAD, lat - ZOOM_PAD, lon + ZOOM_PAD, lat + ZOOM_PAD], seq: (zoomTo?.seq ?? 0) + 1 });
  };

  const dropHandlers = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDragOver(false);
      const items = event.dataTransfer?.items;
      if (!items) return;
      filesFromDrop(items).then(
        (files) => void scan(files),
        (err: unknown) => setError(`The dropped folder could not be read (${err instanceof Error ? err.message : 'unknown error'}). Try "Choose a folder" instead.`)
      );
    },
  };

  const exportInfo = GEO_OUTPUT_FORMATS[exportFormat];

  return (
    <div class="tool">
      <div class="tool-bar" role="group" aria-label="Choose photos">
        <button type="button" class="btn btn--primary" onClick={() => folderInput.current?.click()} disabled={scanning} title="Pick a folder; every photo in it and its subfolders is checked">
          Choose a folder
        </button>
        <button type="button" class="btn" onClick={() => filesInput.current?.click()} disabled={scanning} title="Pick individual photos">
          Choose photos
        </button>
        <button type="button" class="btn" onClick={loadExample} disabled={scanning} title="Show a sample trip (made-up photos at real places) without opening your own">
          Load example
        </button>
        <span class="tool-bar__spacer" />
        <button type="button" class="btn" onClick={clear} disabled={!scanned && !scanning && !error} title="Forget the photos and clear the map">
          Clear
        </button>
        <input ref={folderInput} type="file" multiple hidden aria-label="Folder of photos" onChange={(e) => onPick(e.target as HTMLInputElement)} />
        <input ref={filesInput} type="file" multiple hidden accept="image/*,.heic,.heif,.dng,.cr2,.nef,.arw,.orf,.rw2,.raf" aria-label="Photos" onChange={(e) => onPick(e.target as HTMLInputElement)} />
      </div>

      <div class={`photo-drop${dragOver ? ' photo-drop--active' : ''}`} {...dropHandlers}>
        {scanning && progress ? (
          <div class="photo-progress" role="status">
            <span>
              Reading photo {progress.done.toLocaleString('en-US')} of {progress.total.toLocaleString('en-US')} — {progress.located.toLocaleString('en-US')} with a location so far
            </span>
            <progress max={progress.total} value={progress.done} />
            <button type="button" class="btn" onClick={() => (cancelled.current = true)}>
              Stop
            </button>
          </div>
        ) : (
          <p class="field__hint">
            Or drop a folder of photos here. Only each photo's metadata is read, on this device — nothing is uploaded.
          </p>
        )}
      </div>
      <ErrorMessage message={error} />

      {scanned && (
        <p class="stats" aria-label="Summary">
          <span class="stats__item">
            <strong>{summary.located.toLocaleString('en-US')}</strong> of {summary.photos.toLocaleString('en-US')} photos have a location
          </span>
          {summary.first && (
            <span class="stats__item">
              {formatTaken(summary.first)} – {formatTaken(summary.last)}
            </span>
          )}
          {summary.routeLength > 0 && <span class="stats__item" title="Straight lines between photos in time order">{formatDistance(summary.routeLength, 'km')} travelled</span>}
          {summary.cameras.length > 0 && <span class="stats__item">{summary.cameras.slice(0, 3).join(', ')}{summary.cameras.length > 3 ? ` +${summary.cameras.length - 3}` : ''}</span>}
          {scanned.result.notPhotos > 0 && <span class="stats__item">{scanned.result.notPhotos.toLocaleString('en-US')} other files skipped</span>}
          {scanned.result.cancelled && <span class="stats__item">Stopped early</span>}
          {scanned.example && <span class="stats__item">Example data</span>}
        </p>
      )}

      <div class="panes photo-panes">
        <div class="photo-map-col">
          <GeoMap
            shapes={shapes}
            bbox={bbox}
            selected={selected}
            onSelect={(i) => setSelected(i !== null && i < located.length ? i : null)}
            zoomTo={zoomTo}
            label={located.length > 0 ? `Map of ${located.length} photo locations` : 'Empty map'}
            placeholder={scanning ? 'Reading photos…' : 'Choose or drop a folder to see where its photos were taken.'}
            hint="Click a dot to see the photo. Scroll to zoom, drag to pan."
            filenameStem="photo-locations"
          />
          <label class="checkbox" title="Join the photos with a line in the order they were taken">
            <input type="checkbox" checked={route} onChange={(e) => setRoute((e.target as HTMLInputElement).checked)} />
            Connect in time order
          </label>
        </div>
        <section class="result-card photo-card" aria-label="Selected photo">
          {photo ? (
            <>
              <p class="result-card__title">{photo.name}</p>
              {preview ? (
                <img class="photo-preview" src={preview.url} alt={`Preview of ${photo.name}`} />
              ) : (
                <p class="field__hint photo-preview photo-preview--empty">
                  {scanned?.example ? 'Example photo — no image.' : 'No preview: this browser cannot display this format, and the photo has no embedded thumbnail.'}
                </p>
              )}
              {preview?.kind === 'thumbnail' && <p class="field__hint">Embedded thumbnail (this browser cannot display {photo.meta.format.toUpperCase()} itself).</p>}
              <dl class="photo-facts">
                <dt>Taken</dt>
                <dd>{formatTaken(photo.meta.taken, photo.meta.offset)}</dd>
                <dt>Location</dt>
                <dd class="tnum">
                  {formatLatLon({ lat: photo.meta.lat ?? 0, lon: photo.meta.lon ?? 0 }, 6)} <CopyButton value={formatLatLon({ lat: photo.meta.lat ?? 0, lon: photo.meta.lon ?? 0 }, 6)} describe="the coordinates" />
                  <br />
                  <span class="field__hint">{formatLatLonDms({ lat: photo.meta.lat ?? 0, lon: photo.meta.lon ?? 0 })}</span>
                </dd>
                {photo.meta.altitude !== null && (
                  <>
                    <dt>Altitude</dt>
                    <dd class="tnum">{Math.round(photo.meta.altitude).toLocaleString('en-US')} m</dd>
                  </>
                )}
                {cameraOf(photo.meta) && (
                  <>
                    <dt>Camera</dt>
                    <dd>{cameraOf(photo.meta)}</dd>
                  </>
                )}
                {photo.folder && (
                  <>
                    <dt>Folder</dt>
                    <dd class="photo-folder">{photo.folder}</dd>
                  </>
                )}
              </dl>
              <div class="tool-bar">
                <button type="button" class="btn" onClick={() => show(Math.max(0, (selected ?? 0) - 1))} disabled={!selected}>
                  ← Previous
                </button>
                <button type="button" class="btn" onClick={() => show((selected ?? 0) + 1)} disabled={selected === null || selected >= located.length - 1}>
                  Next →
                </button>
              </div>
            </>
          ) : (
            <p class="field__hint">{located.length > 0 ? 'Click a dot on the map, or a photo in the list below, to see it here.' : 'Photo details appear here.'}</p>
          )}
        </section>
      </div>

      {written && (
        <section class="photo-section" aria-label="Export">
          <div class="tool-bar">
            <span class="field__hint">Export the locations as</span>
            <div class="seg" role="group" aria-label="Export format">
              {EXPORT_FORMATS.map((f) => (
                <button key={f} type="button" class="seg__btn" aria-pressed={exportFormat === f} onClick={() => setExportFormat(f)}>
                  {GEO_OUTPUT_FORMATS[f].label}
                </button>
              ))}
            </div>
            <span class="tool-bar__spacer" />
            <CopyButton value={written.text} label={`Copy ${exportInfo.label}`} describe="the photo locations" />
            <DownloadButton value={written.text} filename={`photo-locations.${exportInfo.extension}`} mimeType={exportInfo.mimeType} label={`Download ${exportInfo.label}`} describe="the photo locations" />
          </div>
          <p class="field__hint">GPX and KML open in Google Earth, GPS apps and fitness tools; GeoJSON and CSV in GIS software and the GeoJSON Viewer.</p>
        </section>
      )}

      {located.length > 0 && (
        <section class="photo-section" aria-label="Photos with a location">
          <div class="photo-table-wrap">
            <table class="photo-table">
              <thead>
                <tr>
                  <th scope="col">Photo</th>
                  <th scope="col">Taken</th>
                  <th scope="col">Location</th>
                  <th scope="col">Folder</th>
                </tr>
              </thead>
              <tbody>
                {located.slice(0, MAX_ROWS_SHOWN).map((p, i) => (
                  <tr key={p.id} class={selected === i ? 'photo-table__row--selected' : undefined}>
                    <td>
                      <button type="button" class="photo-table__select" onClick={() => show(i)} aria-pressed={selected === i}>
                        {p.name}
                      </button>
                    </td>
                    <td class="tnum">{formatTaken(p.meta.taken)}</td>
                    <td class="tnum">{formatLatLon({ lat: p.meta.lat ?? 0, lon: p.meta.lon ?? 0 }, 5)}</td>
                    <td>{p.folder}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {located.length > MAX_ROWS_SHOWN && <p class="field__hint">Showing the first {MAX_ROWS_SHOWN} of {located.length.toLocaleString('en-US')}; the map and exports include all of them.</p>}
        </section>
      )}

      {(withoutLocation.length > 0 || (scanned?.result.unreadable.length ?? 0) > 0) && (
        <details class="photo-section">
          <summary>
            {withoutLocation.length.toLocaleString('en-US')} photo{withoutLocation.length === 1 ? '' : 's'} without a location
            {(scanned?.result.unreadable.length ?? 0) > 0 && `, ${scanned?.result.unreadable.length.toLocaleString('en-US')} unreadable`}
          </summary>
          <ul class="photo-missing">
            {withoutLocation.slice(0, MAX_ROWS_SHOWN).map((p) => (
              <li key={`m-${p.id}`}>
                <strong>{p.folder ? `${p.folder}/` : ''}{p.name}</strong> — {p.meta.noLocationReason ?? 'No location'}
              </li>
            ))}
            {(scanned?.result.unreadable ?? []).slice(0, MAX_ROWS_SHOWN).map((u) => (
              <li key={`u-${u.folder}/${u.name}`}>
                <strong>{u.folder ? `${u.folder}/` : ''}{u.name}</strong> — {u.reason}
              </li>
            ))}
          </ul>
        </details>
      )}

      <style>{`
        .photo-drop { border: 1px dashed var(--border-strong); border-radius: var(--radius-lg); padding: var(--space-3) var(--space-4); }
        .photo-drop--active { border-color: var(--accent); background: var(--accent-subtle); }
        .photo-drop .field__hint { margin: 0; }
        .photo-progress { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
        .photo-progress progress { flex: 1; min-width: 10rem; accent-color: var(--accent); }
        @media (min-width: 62rem) { .photo-panes { grid-template-columns: 2fr 1fr; } }
        .photo-map-col { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
        .photo-card { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; align-self: start; }
        .photo-card .result-card__title { overflow-wrap: anywhere; }
        .photo-preview { width: 100%; max-height: 16rem; object-fit: contain; border-radius: var(--radius); background: var(--surface-2); }
        .photo-preview--empty { display: flex; align-items: center; justify-content: center; min-height: 8rem; margin: 0; padding: var(--space-3); text-align: center; }
        .photo-facts { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-1) var(--space-3); margin: 0; font-size: var(--text-sm); }
        .photo-facts dt { color: var(--text-muted); }
        .photo-facts dd { margin: 0; overflow-wrap: anywhere; }
        .photo-section { display: flex; flex-direction: column; gap: var(--space-2); }
        .photo-section summary { cursor: pointer; font-weight: 600; }
        .photo-table-wrap { overflow: auto; max-height: 24rem; border: 1px solid var(--border); border-radius: var(--radius); }
        .photo-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
        .photo-table th, .photo-table td { padding: 0.4rem 0.65rem; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }
        .photo-table thead th { position: sticky; top: 0; background: var(--surface-2); font-size: var(--text-xs); text-transform: uppercase; letter-spacing: .04em; color: var(--text-muted); }
        .photo-table__row--selected td { background: var(--accent-subtle); }
        .photo-table__select { background: none; border: none; padding: 0; font: inherit; color: var(--accent); cursor: pointer; text-decoration: underline; }
        .photo-table__select:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
        .photo-missing { margin: 0; padding-left: 1.25rem; display: grid; gap: var(--space-1); font-size: var(--text-sm); max-height: 20rem; overflow: auto; }
      `}</style>
    </div>
  );
}
