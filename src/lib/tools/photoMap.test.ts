import { describe, it, expect } from 'vitest';
import type { ByteReader } from './photoExif';
import { geotaggedJpeg as tinyJpeg } from './photoFixtures';
import { EXAMPLE_PHOTOS, exportCollection, folderOf, formatTaken, isLocated, photoFeatures, scanPhotos, sortByTaken, summarise, type PhotoSource } from './photoMap';

const source = (name: string, data: Uint8Array, folder = 'Trip'): PhotoSource => ({
  name,
  folder,
  size: data.length,
  reader: (): ByteReader => ({ size: data.length, read: async (o, l) => data.slice(o, o + l) }),
});

describe('scanPhotos', () => {
  const files: PhotoSource[] = [
    source('b.jpg', tinyJpeg(48.8584, 2.2945, '2024:05:02 10:00:00')),
    source('a.jpg', tinyJpeg(51.5007, -0.1246, '2024:05:01 09:00:00')),
    source('notes.txt', new Uint8Array(10)),
    source('fake.jpg', new TextEncoder().encode('this is not a jpeg at all')),
    source('screenshot.png', Uint8Array.from([0x89, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 73, 69, 78, 68, 0, 0, 0, 0])),
  ];

  it('reads every photo, counts the rest, and reports progress', async () => {
    const progress: number[] = [];
    const result = await scanPhotos(files, { concurrency: 2, onProgress: (p) => progress.push(p.done) });
    expect(result.photos.map((p) => p.name)).toEqual(['b.jpg', 'a.jpg', 'screenshot.png']);
    expect(result.photos.filter(isLocated)).toHaveLength(2);
    expect(result.notPhotos).toBe(1);
    expect(result.unreadable).toEqual([{ name: 'fake.jpg', folder: 'Trip', reason: 'Not a recognised image format' }]);
    expect(progress[progress.length - 1]).toBe(4);
    expect(result.cancelled).toBe(false);
  });

  it('stops when cancelled', async () => {
    let calls = 0;
    const result = await scanPhotos(files, { concurrency: 1, onProgress: () => (calls += 1), isCancelled: () => calls >= 1 });
    expect(result.cancelled).toBe(true);
    expect(result.photos.length).toBeLessThan(3);
  });

  it('copes with a reader that throws, and with nothing to scan', async () => {
    const failing: PhotoSource = { name: 'x.jpg', folder: '', size: 100, reader: () => ({ size: 100, read: async () => Promise.reject(new Error('Permission denied')) }) };
    const result = await scanPhotos([failing]);
    expect(result.unreadable).toEqual([{ name: 'x.jpg', folder: '', reason: 'Permission denied' }]);
    expect((await scanPhotos([])).photos).toEqual([]);
  });

  it('scans a large folder', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => source(`IMG_${i}.jpg`, tinyJpeg(10 + (i % 50), 20 + (i % 70), '2024:01:01 00:00:00')));
    const result = await scanPhotos(many);
    expect(result.photos.filter(isLocated)).toHaveLength(2000);
  });
});

describe('map features and summary', () => {
  const located = EXAMPLE_PHOTOS.filter(isLocated);
  const at = (i: number) => {
    const photo = located[i];
    if (!photo) throw new Error(`no photo ${i}`);
    return photo;
  };

  it('draws one point per located photo, in order, then the route', () => {
    const fc = photoFeatures(located, true);
    expect(fc.features).toHaveLength(located.length + 1);
    expect(fc.features[0]?.properties?.['name']).toBe('IMG_4101.HEIC');
    expect(fc.features[0]?.properties?.['camera']).toBe('Apple iPhone 14');
    const route = fc.features[located.length]?.geometry;
    expect(route?.type).toBe('LineString');
    expect(photoFeatures(located, false).features).toHaveLength(located.length);
    expect(photoFeatures(located.slice(0, 1), true).features).toHaveLength(1);
  });

  it('exports points in time order', () => {
    const shuffled = [...located].reverse();
    expect(exportCollection(shuffled).features[0]?.properties?.['name']).toBe('IMG_4101.HEIC');
  });

  it('sorts by capture time, then puts undated photos last by name', () => {
    const undated = { ...EXAMPLE_PHOTOS[0], id: 99, name: 'IMG_2.jpg', meta: { ...at(0).meta, taken: null } };
    const undated10 = { ...undated, id: 100, name: 'IMG_10.jpg' };
    const sorted = sortByTaken([undated10, at(3), undated, at(1)]);
    expect(sorted.map((p) => p.name)).toEqual([at(1).name, at(3).name, 'IMG_2.jpg', 'IMG_10.jpg']);
  });

  it('summarises the trip', () => {
    const s = summarise(EXAMPLE_PHOTOS);
    expect(s.photos).toBe(10);
    expect(s.located).toBe(9);
    expect(s.first).toBe('2024-06-01T10:12:40');
    expect(s.last).toBe('2024-06-03T11:15:27');
    // Reykjavík round the south coast to Jökulsárlón, as the crow flies between photos.
    expect(s.routeLength / 1000).toBeGreaterThan(350);
    expect(s.routeLength / 1000).toBeLessThan(600);
    expect(s.cameras).toEqual(['Apple iPhone 14']);
  });

  it('formats capture times and folder paths', () => {
    expect(formatTaken('2024-06-01T14:03:22', '+01:00')).toBe('1 Jun 2024, 14:03 (UTC+01:00)');
    expect(formatTaken('2024-12-25T08:05:00')).toBe('25 Dec 2024, 08:05');
    expect(formatTaken(null)).toBe('Unknown');
    expect(folderOf('Photos/2024/Iceland/IMG_1.HEIC')).toBe('Photos/2024/Iceland');
    expect(folderOf('IMG_1.HEIC')).toBe('');
  });
});
