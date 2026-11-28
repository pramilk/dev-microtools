import { describe, it, expect } from 'vitest';
import { type ByteReader, detectPhotoFormat, exifDateToIso, isPhotoName, parseTiff, readPhotoMeta } from './photoExif';

// ---------------------------------------------------------------------------------------------
// Builders: real EXIF structures, written byte by byte, wrapped in each container format.
// ---------------------------------------------------------------------------------------------

interface Entry {
  tag: number;
  type: number;
  count: number;
  /** Value bytes in the file's byte order, or a pointer to another IFD (resolved at layout). */
  value: number[] | { ifd: string };
}

const enc = (le: boolean) => ({
  u16: (n: number) => (le ? [n & 255, (n >> 8) & 255] : [(n >> 8) & 255, n & 255]),
  u32: (n: number) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]),
});

interface TiffSpec {
  le?: boolean;
  gps?: { lat: number; lon: number; latRef?: string; lonRef?: string; alt?: number; altBelow?: boolean; date?: string; time?: [number, number, number] } | 'empty';
  taken?: string;
  offset?: string;
  make?: string;
  model?: string;
  thumbnail?: number[];
}

function buildTiff(spec: TiffSpec): Uint8Array {
  const le = spec.le ?? true;
  const { u16, u32 } = enc(le);
  const asciiEntry = (tag: number, s: string): Entry => ({ tag, type: 2, count: s.length + 1, value: [...s].map((c) => c.charCodeAt(0)).concat(0) });
  const rationalEntry = (tag: number, values: number[]): Entry => ({
    tag,
    type: 5,
    count: values.length,
    value: values.flatMap((v) => {
      const den = 1_000_000;
      return [...u32(Math.round(v * den)), ...u32(den)];
    }),
  });
  const dms = (v: number) => {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = Math.floor((a - d) * 60);
    return [d, m, (a - d - m / 60) * 3600];
  };

  const ifds: Record<string, Entry[]> = { ifd0: [] };
  const order = ['ifd0'];
  if (spec.make) ifds['ifd0']?.push(asciiEntry(0x010f, spec.make));
  if (spec.model) ifds['ifd0']?.push(asciiEntry(0x0110, spec.model));
  if (spec.taken) {
    ifds['exif'] = [asciiEntry(0x9003, spec.taken), ...(spec.offset ? [asciiEntry(0x9011, spec.offset)] : [])];
    ifds['ifd0']?.push({ tag: 0x8769, type: 4, count: 1, value: { ifd: 'exif' } });
    order.push('exif');
  }
  if (spec.gps) {
    const gps: Entry[] = [];
    if (spec.gps !== 'empty') {
      const g = spec.gps;
      gps.push(asciiEntry(0x0001, g.latRef ?? (g.lat < 0 ? 'S' : 'N')));
      gps.push(rationalEntry(0x0002, dms(g.lat)));
      gps.push(asciiEntry(0x0003, g.lonRef ?? (g.lon < 0 ? 'W' : 'E')));
      gps.push(rationalEntry(0x0004, dms(g.lon)));
      if (g.alt !== undefined) {
        gps.push({ tag: 0x0005, type: 1, count: 1, value: [g.altBelow ? 1 : 0] });
        gps.push(rationalEntry(0x0006, [g.alt]));
      }
      if (g.time) gps.push(rationalEntry(0x0007, g.time));
      if (g.date) gps.push(asciiEntry(0x001d, g.date));
    }
    ifds['gps'] = gps;
    ifds['ifd0']?.push({ tag: 0x8825, type: 4, count: 1, value: { ifd: 'gps' } });
    order.push('gps');
  }
  if (spec.thumbnail) {
    ifds['ifd1'] = [
      { tag: 0x0201, type: 4, count: 1, value: { ifd: 'thumb' } },
      { tag: 0x0202, type: 4, count: 1, value: u32(spec.thumbnail.length) },
    ];
    order.splice(1, 0, 'ifd1');
  }

  // Layout: header, every IFD in order, then the out-of-line values, then the thumbnail.
  const offsets: Record<string, number> = {};
  let pos = 8;
  for (const name of order) {
    offsets[name] = pos;
    pos += 2 + 12 * (ifds[name]?.length ?? 0) + 4;
  }
  let dataPos = pos;
  const dataAt = new Map<Entry, number>();
  for (const name of order) {
    for (const e of ifds[name] ?? []) {
      if (Array.isArray(e.value) && e.value.length > 4) {
        dataAt.set(e, dataPos);
        dataPos += e.value.length + (e.value.length % 2);
      }
    }
  }
  offsets['thumb'] = dataPos;
  const total = dataPos + (spec.thumbnail?.length ?? 0);
  const out = new Uint8Array(total);
  out.set(le ? [0x49, 0x49] : [0x4d, 0x4d], 0);
  out.set(u16(42), 2);
  out.set(u32(8), 4);
  order.forEach((name, i) => {
    const entries = (ifds[name] ?? []).slice().sort((a, b) => a.tag - b.tag);
    let p = offsets[name] ?? 0;
    out.set(u16(entries.length), p);
    p += 2;
    for (const e of entries) {
      out.set(u16(e.tag), p);
      out.set(u16(e.type), p + 2);
      out.set(u32(e.count), p + 4);
      if (!Array.isArray(e.value)) out.set(u32(offsets[e.value.ifd] ?? 0), p + 8);
      else if (e.value.length <= 4) out.set(e.value, p + 8);
      else {
        out.set(u32(dataAt.get(e) ?? 0), p + 8);
        out.set(e.value, dataAt.get(e) ?? 0);
      }
      p += 12;
    }
    // IFD0's "next" points at IFD1 when there is one.
    const next = name === 'ifd0' && order[1] === 'ifd1' ? (offsets['ifd1'] ?? 0) : 0;
    out.set(u32(next), p);
    void i;
  });
  if (spec.thumbnail) out.set(spec.thumbnail, offsets['thumb'] ?? 0);
  return out;
}

const bytes = (...parts: (number[] | Uint8Array | string)[]): Uint8Array => {
  const arrays = parts.map((p) => (typeof p === 'string' ? Uint8Array.from([...p].map((c) => c.charCodeAt(0))) : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    out.set(a, o);
    o += a.length;
  }
  return out;
};
const be32 = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be16 = (n: number) => [(n >> 8) & 255, n & 255];

function jpeg(tiff: Uint8Array, padding = 0): Uint8Array {
  const app0 = bytes([0xff, 0xe0], be16(16), 'JFIF\0', [1, 1, 0, 0, 1, 0, 1, 0, 0]);
  // Optional APP2 segments first (each at most 64 KB, like an ICC profile split across several),
  // so the EXIF lies beyond the first read.
  const segments: Uint8Array[] = [];
  for (let left = padding; left > 0; left -= 60_000) segments.push(bytes([0xff, 0xe2], be16(Math.min(left, 60_000) + 2), new Uint8Array(Math.min(left, 60_000))));
  const app2 = bytes(...segments);
  const app1 = bytes([0xff, 0xe1], be16(2 + 6 + tiff.length), 'Exif\0\0', tiff);
  return bytes([0xff, 0xd8], app0, app2, app1, [0xff, 0xda, 0, 2], [0xff, 0xd9]);
}

const pngChunk = (type: string, data: Uint8Array) => bytes(be32(data.length), type, data, [0, 0, 0, 0]);
const png = (tiff: Uint8Array) => bytes('\x89PNG\r\n\x1a\n', pngChunk('IHDR', new Uint8Array(13)), pngChunk('IDAT', new Uint8Array(5)), pngChunk('eXIf', tiff), pngChunk('IEND', new Uint8Array(0)));

function webp(tiff: Uint8Array, prefix: boolean): Uint8Array {
  const vp8 = bytes('VP8 ', le32(5), new Uint8Array(5), [0]);
  const payload = prefix ? bytes('Exif\0\0', tiff) : tiff;
  const exif = bytes('EXIF', le32(payload.length), payload, payload.length % 2 ? [0] : []);
  const body = bytes('WEBP', vp8, exif);
  return bytes('RIFF', le32(body.length), body);
}

const box = (type: string, ...content: (number[] | Uint8Array | string)[]) => {
  const inner = bytes(...content);
  return bytes(be32(inner.length + 8), type, inner);
};

/** A minimal HEIC: ftyp, a meta box naming an image and an Exif item, and mdat holding both. */
function heic(tiff: Uint8Array, inIdat = false): Uint8Array {
  const exifPayload = bytes(be32(6), 'Exif\0\0', tiff);
  const imageData = new Uint8Array(32);
  const ftyp = box('ftyp', 'heic', be32(0), 'mif1heic');
  const iinf = box('iinf', [0, 0, 0, 0], be16(2), box('infe', [2, 0, 0, 0], be16(1), be16(0), 'hvc1', '\0'), box('infe', [2, 0, 0, 0], be16(2), be16(0), 'Exif', '\0'));
  const buildMeta = (imageOffset: number, exifOffset: number) => {
    const iloc = box(
      'iloc',
      [1, 0, 0, 0],
      [0x44, 0x00],
      be16(2),
      be16(1), be16(0), be16(0), be16(1), be32(imageOffset), be32(imageData.length),
      be16(2), be16(inIdat ? 1 : 0), be16(0), be16(1), be32(exifOffset), be32(exifPayload.length)
    );
    return box('meta', [0, 0, 0, 0], box('hdlr', [0, 0, 0, 0], be32(0), 'pict', new Uint8Array(13)), iinf, iloc, ...(inIdat ? [box('idat', exifPayload)] : []));
  };
  const metaSize = buildMeta(0, 0).length;
  const mdatStart = ftyp.length + metaSize;
  const imageOffset = mdatStart + 8;
  const exifOffset = inIdat ? 0 : imageOffset + imageData.length;
  const meta = buildMeta(imageOffset, exifOffset);
  const mdat = box('mdat', imageData, inIdat ? new Uint8Array(0) : exifPayload);
  return bytes(ftyp, meta, mdat);
}

const readerOf = (data: Uint8Array): ByteReader & { reads: number } => {
  const r = {
    size: data.length,
    reads: 0,
    read: async (offset: number, length: number) => {
      r.reads += 1;
      return data.slice(offset, offset + length);
    },
  };
  return r;
};
const meta = async (data: Uint8Array) => readPhotoMeta(readerOf(data));

const LONDON: TiffSpec = {
  gps: { lat: 51.500729, lon: -0.124625, alt: 21.5, date: '2024:06:01', time: [13, 3, 22] },
  taken: '2024:06:01 14:03:22',
  offset: '+01:00',
  make: 'Apple',
  model: 'iPhone 14 Pro',
};

// ---------------------------------------------------------------------------------------------

describe('readPhotoMeta', () => {
  it('reads position, altitude, time, offset and camera from a little-endian JPEG', async () => {
    const m = await meta(jpeg(buildTiff(LONDON)));
    expect(m?.format).toBe('jpeg');
    expect(m?.lat).toBeCloseTo(51.500729, 6);
    expect(m?.lon).toBeCloseTo(-0.124625, 6);
    expect(m?.altitude).toBeCloseTo(21.5, 6);
    expect(m?.taken).toBe('2024-06-01T14:03:22');
    expect(m?.offset).toBe('+01:00');
    expect(m?.make).toBe('Apple');
    expect(m?.model).toBe('iPhone 14 Pro');
    expect(m?.noLocationReason).toBeNull();
  });

  it('reads a big-endian (Motorola) TIFF block, southern and western hemispheres, and below sea level', async () => {
    const m = await meta(jpeg(buildTiff({ le: false, gps: { lat: -33.8568, lon: 151.2153, alt: 12, altBelow: true }, taken: '2023:12:31 23:59:59' })));
    expect(m?.lat).toBeCloseTo(-33.8568, 6);
    expect(m?.lon).toBeCloseTo(151.2153, 6);
    expect(m?.altitude).toBeCloseTo(-12, 6);
    expect(m?.taken).toBe('2023-12-31T23:59:59');
    const west = await meta(jpeg(buildTiff({ gps: { lat: 40.6892, lon: 74.0445, lonRef: 'W' } })));
    expect(west?.lon).toBeCloseTo(-74.0445, 6);
  });

  it('finds EXIF that lies beyond the first 128 KB of the file', async () => {
    const m = await meta(jpeg(buildTiff(LONDON), 200_000));
    expect(m?.lat).toBeCloseTo(51.500729, 6);
  });

  it('reads PNG eXIf, WebP EXIF (with and without the Exif prefix), HEIC and bare TIFF/DNG', async () => {
    const tiff = buildTiff(LONDON);
    for (const [name, data, format] of [
      ['png', png(tiff), 'png'],
      ['webp', webp(tiff, false), 'webp'],
      ['webp+prefix', webp(tiff, true), 'webp'],
      ['heic', heic(tiff), 'heif'],
      ['heic idat', heic(tiff, true), 'heif'],
      ['tiff', tiff, 'tiff'],
    ] as const) {
      const m = await meta(data);
      expect(m?.format, name).toBe(format);
      expect(m?.lat, name).toBeCloseTo(51.500729, 6);
      expect(m?.lon, name).toBeCloseTo(-0.124625, 6);
      expect(m?.taken, name).toBe('2024-06-01T14:03:22');
    }
  });

  it('locates the embedded thumbnail at its absolute position in the file', async () => {
    const thumb = [0xff, 0xd8, 1, 2, 3, 4, 0xff, 0xd9];
    for (const data of [jpeg(buildTiff({ ...LONDON, thumbnail: thumb })), heic(buildTiff({ ...LONDON, thumbnail: thumb }))]) {
      const m = await meta(data);
      if (!m?.thumbnail) throw new Error('no thumbnail');
      expect([...data.slice(m.thumbnail.offset, m.thumbnail.offset + m.thumbnail.length)]).toEqual(thumb);
    }
  });

  it('explains photos without a position', async () => {
    expect((await meta(jpeg(buildTiff({ taken: '2024:01:01 00:00:00', make: 'Canon' }))))?.noLocationReason).toMatch(/No GPS data/);
    expect((await meta(jpeg(buildTiff({ gps: 'empty' }))))?.noLocationReason).toMatch(/without a position/);
    expect((await meta(jpeg(buildTiff({ gps: { lat: 0, lon: 0 } }))))?.noLocationReason).toMatch(/0, 0/);
    const bare = bytes([0xff, 0xd8], [0xff, 0xda, 0, 2], [0xff, 0xd9], new Uint8Array(20));
    const none = await meta(bare);
    expect(none?.format).toBe('jpeg');
    expect(none?.lat).toBeNull();
    expect(none?.noLocationReason).toBe('No EXIF metadata');
  });

  it('falls back to the GPS timestamp (UTC) when there is no capture time', async () => {
    const m = await meta(jpeg(buildTiff({ gps: { lat: 10, lon: 10, date: '2022:03:04', time: [5, 6, 7] } })));
    expect(m?.taken).toBe('2022-03-04T05:06:07');
    expect(m?.offset).toBe('+00:00');
  });

  it('returns null for files that are not images, and survives corrupt metadata', async () => {
    expect(await meta(bytes('GIF89a', new Uint8Array(40)))).toBeNull();
    expect(await meta(new Uint8Array(4))).toBeNull();
    // An IFD pointer far past the end: no crash, just no location.
    const broken = buildTiff(LONDON);
    broken.set([0xff, 0xff, 0xff, 0x0f], 4);
    const m = await meta(jpeg(broken));
    expect(m?.lat).toBeNull();
    // A JPEG whose APP1 claims more bytes than exist.
    const truncated = jpeg(buildTiff(LONDON)).slice(0, 60);
    await expect(meta(truncated)).resolves.not.toThrow();
  });

  it('reads only a little of a large file', async () => {
    const big = bytes(jpeg(buildTiff(LONDON)), new Uint8Array(5_000_000));
    const reader = readerOf(big);
    const m = await readPhotoMeta(reader);
    expect(m?.lat).toBeCloseTo(51.500729, 6);
    expect(reader.reads).toBeLessThanOrEqual(3);
  });
});

describe('helpers', () => {
  it('detects formats from their signatures', () => {
    expect(detectPhotoFormat(bytes([0xff, 0xd8, 0xff]))).toBe('jpeg');
    expect(detectPhotoFormat(bytes('II*\0'))).toBe('tiff');
    expect(detectPhotoFormat(bytes('MM\0*'))).toBe('tiff');
    expect(detectPhotoFormat(heic(buildTiff(LONDON)))).toBe('heif');
    expect(detectPhotoFormat(bytes(be32(20), 'ftypisom', be32(0), 'isom'))).toBeNull();
  });

  it('converts EXIF dates and rejects zeroed ones', () => {
    expect(exifDateToIso('2024:06:01 14:03:22')).toBe('2024-06-01T14:03:22');
    expect(exifDateToIso('0000:00:00 00:00:00')).toBeNull();
    expect(exifDateToIso('    ')).toBeNull();
  });

  it('recognises photo file names by extension', () => {
    for (const name of ['IMG_0001.JPG', 'a.heic', 'b.HEIF', 'c.dng', 'x/y.webp', 'z.CR2']) expect(isPhotoName(name), name).toBe(true);
    for (const name of ['notes.txt', 'movie.mov', 'jpg', '.DS_Store', 'archive.jpg.zip']) expect(isPhotoName(name), name).toBe(false);
  });

  it('parseTiff rejects non-TIFF bytes', () => {
    expect(parseTiff(bytes('XX*\0', new Uint8Array(20)))).toBeNull();
    expect(parseTiff(bytes('II', [43, 0], new Uint8Array(20)))).toBeNull();
  });
});
