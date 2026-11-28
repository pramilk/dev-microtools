import type { FeatureCollection } from './geoGeometry';
import { sphericalDistance } from './geodesy';
import { type ByteReader, type PhotoMeta, isPhotoName, readPhotoMeta } from './photoExif';

/**
 * The Photo Location Map's logic: scanning a list of files for photo metadata with bounded
 * concurrency and cancellation, then turning the located photos into map features, a time-
 * ordered route, a summary and exports. Pure: the island supplies the file readers.
 */

export interface PhotoSource {
  name: string;
  /** Folder path inside the chosen folder, e.g. "2024 Iceland/Day 2". */
  folder: string;
  size: number;
  reader: () => ByteReader;
}

export interface PhotoEntry {
  id: number;
  name: string;
  folder: string;
  size: number;
  meta: PhotoMeta;
}

export interface ScanResult {
  photos: PhotoEntry[];
  /** Files skipped without reading, because their extension is not a photo format. */
  notPhotos: number;
  /** Photo-named files that could not be read or were not really images. */
  unreadable: { name: string; folder: string; reason: string }[];
  cancelled: boolean;
}

export interface ScanProgress {
  done: number;
  total: number;
  located: number;
}

export interface ScanOptions {
  concurrency?: number;
  onProgress?: (progress: ScanProgress) => void;
  isCancelled?: () => boolean;
}

/** Reads every photo's metadata, a few files at a time, reporting progress as it goes. */
export async function scanPhotos(sources: readonly PhotoSource[], { concurrency = 8, onProgress, isCancelled }: ScanOptions = {}): Promise<ScanResult> {
  const candidates = sources.filter((s) => isPhotoName(s.name));
  const result: ScanResult = { photos: [], notPhotos: sources.length - candidates.length, unreadable: [], cancelled: false };
  let next = 0;
  let done = 0;
  let located = 0;
  const found: (PhotoEntry | null)[] = new Array<PhotoEntry | null>(candidates.length).fill(null);

  const worker = async (): Promise<void> => {
    for (;;) {
      if (isCancelled?.()) {
        result.cancelled = true;
        return;
      }
      const index = next;
      next += 1;
      const source = candidates[index];
      if (!source) return;
      try {
        const meta = await readPhotoMeta(source.reader());
        if (meta) {
          found[index] = { id: index, name: source.name, folder: source.folder, size: source.size, meta };
          if (meta.lat !== null) located += 1;
        } else result.unreadable.push({ name: source.name, folder: source.folder, reason: 'Not a recognised image format' });
      } catch (error) {
        result.unreadable.push({ name: source.name, folder: source.folder, reason: error instanceof Error && error.message ? error.message : 'Could not be read' });
      }
      done += 1;
      onProgress?.({ done, total: candidates.length, located });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, candidates.length)) }, worker));
  result.photos = found.filter((p): p is PhotoEntry => p !== null);
  return result;
}

export const isLocated = (p: PhotoEntry): p is PhotoEntry & { meta: PhotoMeta & { lat: number; lon: number } } => p.meta.lat !== null && p.meta.lon !== null;

/** Located photos, oldest first; photos without a capture time go last, by name. */
export function sortByTaken<T extends PhotoEntry>(photos: readonly T[]): T[] {
  return [...photos].sort((a, b) => {
    const ta = a.meta.taken;
    const tb = b.meta.taken;
    if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
    if (ta && !tb) return -1;
    if (!ta && tb) return 1;
    return a.folder === b.folder ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.folder.localeCompare(b.folder);
  });
}

const camera = (meta: PhotoMeta): string | null => {
  if (!meta.make && !meta.model) return null;
  if (meta.make && meta.model && meta.model.toLowerCase().startsWith(meta.make.toLowerCase())) return meta.model;
  return [meta.make, meta.model].filter(Boolean).join(' ');
};

export const cameraOf = camera;

/**
 * Map features: one Point per located photo, in the order given (so feature i is photo i), then —
 * when `route` is on and at least two photos have a time — a LineString through them in time order.
 */
export function photoFeatures(located: readonly PhotoEntry[], route: boolean): FeatureCollection {
  const features: FeatureCollection['features'] = located.map((p) => ({
    type: 'Feature',
    properties: {
      name: p.name,
      folder: p.folder,
      taken: p.meta.taken,
      camera: camera(p.meta),
      altitude_m: p.meta.altitude === null ? null : Math.round(p.meta.altitude * 10) / 10,
    },
    geometry: { type: 'Point', coordinates: [p.meta.lon ?? 0, p.meta.lat ?? 0] },
  }));
  if (route) {
    const timed = sortByTaken(located.filter((p) => p.meta.taken !== null));
    if (timed.length >= 2) {
      features.push({ type: 'Feature', properties: { name: 'Route in time order' }, geometry: { type: 'LineString', coordinates: timed.map((p) => [p.meta.lon ?? 0, p.meta.lat ?? 0]) } });
    }
  }
  return { type: 'FeatureCollection', features };
}

/** Points only, for exporting the photo locations. */
export const exportCollection = (located: readonly PhotoEntry[]): FeatureCollection => photoFeatures(sortByTaken(located), false);

export interface PhotoSummary {
  photos: number;
  located: number;
  /** Earliest and latest capture time among located photos. */
  first: string | null;
  last: string | null;
  /** Straight-line distance along the time-ordered route, metres. */
  routeLength: number;
  cameras: string[];
}

export function summarise(photos: readonly PhotoEntry[]): PhotoSummary {
  const located = photos.filter(isLocated);
  const timed = sortByTaken(located.filter((p) => p.meta.taken !== null));
  let routeLength = 0;
  for (let i = 1; i < timed.length; i += 1) {
    const a = timed[i - 1];
    const b = timed[i];
    if (a && b) routeLength += sphericalDistance({ lat: a.meta.lat ?? 0, lon: a.meta.lon ?? 0 }, { lat: b.meta.lat ?? 0, lon: b.meta.lon ?? 0 });
  }
  const cameras = [...new Set(photos.map((p) => camera(p.meta)).filter((c): c is string => c !== null))].sort();
  return { photos: photos.length, located: located.length, first: timed[0]?.meta.taken ?? null, last: timed[timed.length - 1]?.meta.taken ?? null, routeLength, cameras };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2024-06-01T14:03:22" (+ "+02:00") → "1 Jun 2024, 14:03 (UTC+02:00)". No time-zone conversion. */
export function formatTaken(taken: string | null, offset: string | null = null): string {
  if (!taken) return 'Unknown';
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(taken);
  if (!m) return taken;
  const month = MONTHS[Number(m[2]) - 1] ?? m[2];
  return `${Number(m[3])} ${month} ${m[1]}, ${m[4]}:${m[5]}${offset ? ` (UTC${offset})` : ''}`;
}

/** "2024/Iceland/IMG_0001.HEIC" → folder "2024/Iceland" (the top folder name kept). */
export function folderOf(relativePath: string): string {
  const parts = relativePath.split('/').filter(Boolean);
  return parts.slice(0, -1).join('/');
}

// ---------------------------------------------------------------------------------------------
// Example
// ---------------------------------------------------------------------------------------------

const sample = (id: number, name: string, lat: number, lon: number, taken: string, altitude: number): PhotoEntry => ({
  id,
  name,
  folder: 'Example — Iceland ring road',
  size: 2_400_000,
  meta: { format: 'heif', lat, lon, altitude, taken, offset: '+00:00', make: 'Apple', model: 'iPhone 14', thumbnail: null, noLocationReason: null },
});

/** A made-up trip with real places, so a first-time visitor sees the map without their own photos. */
export const EXAMPLE_PHOTOS: readonly PhotoEntry[] = [
  sample(0, 'IMG_4101.HEIC', 64.1417, -21.9266, '2024-06-01T10:12:40', 74),
  sample(1, 'IMG_4127.HEIC', 64.2559, -21.1299, '2024-06-01T14:35:02', 102),
  sample(2, 'IMG_4150.HEIC', 64.3104, -20.3024, '2024-06-01T17:48:19', 110),
  sample(3, 'IMG_4163.HEIC', 64.3271, -20.1199, '2024-06-01T19:05:55', 180),
  sample(4, 'IMG_4210.HEIC', 63.6156, -19.9886, '2024-06-02T09:41:10', 32),
  sample(5, 'IMG_4236.HEIC', 63.5321, -19.5114, '2024-06-02T12:20:44', 28),
  sample(6, 'IMG_4259.HEIC', 63.4044, -19.0449, '2024-06-02T16:02:31', 6),
  sample(7, 'IMG_4271.HEIC', 63.4186, -19.006, '2024-06-02T18:30:12', 40),
  sample(8, 'IMG_4344.HEIC', 64.0784, -16.2306, '2024-06-03T11:15:27', 5),
  {
    id: 9,
    name: 'IMG_4345.PNG',
    folder: 'Example — Iceland ring road',
    size: 640_000,
    meta: { format: 'png', lat: null, lon: null, altitude: null, taken: null, offset: null, make: null, model: null, thumbnail: null, noLocationReason: 'No EXIF metadata' },
  },
];
