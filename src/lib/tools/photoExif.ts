/**
 * Reads where and when a photo was taken from its EXIF metadata, without decoding the image:
 * GPS position and altitude, the capture time, the camera, and where the embedded thumbnail
 * is. Works on JPEG, HEIC/HEIF/AVIF (iPhone), PNG, WebP and TIFF-based files (TIFF, DNG and
 * most camera raw formats), reading only the few kilobytes that hold the metadata through
 * an injected `ByteReader`, so a folder of thousands of photos scans quickly. Pure: no DOM.
 */

/** Random access to a file's bytes (a File in the browser, an array in tests). */
export interface ByteReader {
  size: number;
  read: (offset: number, length: number) => Promise<Uint8Array>;
}

export type PhotoFormat = 'jpeg' | 'heif' | 'png' | 'webp' | 'tiff';

export interface PhotoMeta {
  format: PhotoFormat;
  /** Decimal degrees, or null when the photo has no usable GPS position. */
  lat: number | null;
  lon: number | null;
  /** Metres above sea level (negative below), or null. */
  altitude: number | null;
  /** Capture time as written by the camera, "2024-06-01T14:03:22", local to where it was taken. */
  taken: string | null;
  /** UTC offset of `taken` ("+02:00") when the camera recorded it. */
  offset: string | null;
  make: string | null;
  model: string | null;
  /** The embedded JPEG thumbnail's position in the file, if there is one. */
  thumbnail: { offset: number; length: number } | null;
  /** Why there is no position, when lat/lon are null. */
  noLocationReason: string | null;
}

const HEAD_BYTES = 128 * 1024;
const TIFF_HEAD_BYTES = 512 * 1024;
const MAX_CHUNKS = 10_000;

const ascii = (bytes: Uint8Array, start: number, length: number): string => {
  let s = '';
  for (let i = start; i < start + length && i < bytes.length; i += 1) s += String.fromCharCode(bytes[i] ?? 0);
  return s;
};

const u32be = (b: Uint8Array, o: number): number => (((b[o] ?? 0) << 24) >>> 0) + ((b[o + 1] ?? 0) << 16) + ((b[o + 2] ?? 0) << 8) + (b[o + 3] ?? 0);
const u16be = (b: Uint8Array, o: number): number => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32le = (b: Uint8Array, o: number): number => (b[o] ?? 0) + ((b[o + 1] ?? 0) << 8) + ((b[o + 2] ?? 0) << 16) + (((b[o + 3] ?? 0) << 24) >>> 0);

/** Identifies the container from its first bytes. */
export function detectPhotoFormat(head: Uint8Array): PhotoFormat | null {
  if (head[0] === 0xff && head[1] === 0xd8) return 'jpeg';
  if (ascii(head, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') return 'webp';
  if (ascii(head, 0, 4) === 'II*\0' || ascii(head, 0, 4) === 'MM\0*') return 'tiff';
  if (ascii(head, 4, 4) === 'ftyp') {
    const brands = ascii(head, 8, Math.min(u32be(head, 0), 64) - 8);
    if (/heic|heix|hevc|heim|heis|mif1|msf1|avif|avis/.test(brands)) return 'heif';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// TIFF / EXIF structure
// ---------------------------------------------------------------------------------------------

interface ExifFields {
  lat: number | null;
  lon: number | null;
  altitude: number | null;
  taken: string | null;
  offset: string | null;
  gpsDate: string | null;
  make: string | null;
  model: string | null;
  /** Thumbnail offset relative to the TIFF header, and its length. */
  thumbnail: { offset: number; length: number } | null;
  hadGps: boolean;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

/**
 * Parses the TIFF structure at `tiff[0]` (the "II*\0" / "MM\0*" header): IFD0 for the camera, the
 * Exif IFD for the capture time, the GPS IFD for the position, and IFD1 for the thumbnail.
 * Out-of-range pointers are treated as missing rather than read past the end.
 */
export function parseTiff(tiff: Uint8Array): ExifFields | null {
  const order = ascii(tiff, 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const le = order === 'II';
  const u16 = (o: number) => (le ? (tiff[o] ?? 0) | ((tiff[o + 1] ?? 0) << 8) : u16be(tiff, o));
  const u32 = (o: number) => (le ? u32le(tiff, o) : u32be(tiff, o));
  if (u16(2) !== 42) return null;

  interface Entry {
    type: number;
    count: number;
    /** Where the value bytes are (inline in the entry, or at the pointed-to offset). */
    at: number;
  }
  const readIfd = (offset: number): { entries: Map<number, Entry>; next: number } | null => {
    if (offset < 8 || offset + 2 > tiff.length) return null;
    const count = u16(offset);
    if (offset + 2 + count * 12 > tiff.length) return null;
    const entries = new Map<number, Entry>();
    for (let i = 0; i < count; i += 1) {
      const e = offset + 2 + i * 12;
      const type = u16(e + 2);
      const n = u32(e + 4);
      const size = (TYPE_SIZE[type] ?? 0) * n;
      const at = size <= 4 ? e + 8 : u32(e + 8);
      if (size > 0 && at + size <= tiff.length) entries.set(u16(e), { type, count: n, at });
    }
    const nextAt = offset + 2 + count * 12;
    return { entries, next: nextAt + 4 <= tiff.length ? u32(nextAt) : 0 };
  };
  const text = (e: Entry | undefined): string | null => {
    if (!e || e.type !== 2) return null;
    const s = ascii(tiff, e.at, e.count).replace(/\0[\s\S]*$/, '').trim();
    return s === '' ? null : s;
  };
  const number = (e: Entry | undefined): number | null => {
    if (!e) return null;
    if (e.type === 3) return u16(e.at);
    if (e.type === 4) return u32(e.at);
    if (e.type === 1 || e.type === 7) return tiff[e.at] ?? null;
    return null;
  };
  const rationals = (e: Entry | undefined): number[] | null => {
    if (!e || (e.type !== 5 && e.type !== 10)) return null;
    const out: number[] = [];
    for (let i = 0; i < e.count; i += 1) {
      let num = u32(e.at + i * 8);
      let den = u32(e.at + i * 8 + 4);
      if (e.type === 10) {
        num = num | 0;
        den = den | 0;
      }
      out.push(den === 0 ? Number.NaN : num / den);
    }
    return out;
  };

  const ifd0 = readIfd(u32(4));
  if (!ifd0) return null;
  const fields: ExifFields = { lat: null, lon: null, altitude: null, taken: null, offset: null, gpsDate: null, make: null, model: null, thumbnail: null, hadGps: false };
  fields.make = text(ifd0.entries.get(0x010f));
  fields.model = text(ifd0.entries.get(0x0110));
  const modified = text(ifd0.entries.get(0x0132));

  const exifPointer = number(ifd0.entries.get(0x8769));
  const exif = exifPointer ? readIfd(exifPointer) : null;
  const original = text(exif?.entries.get(0x9003)) ?? text(exif?.entries.get(0x9004)) ?? modified;
  fields.taken = original ? exifDateToIso(original) : null;
  const offsetText = text(exif?.entries.get(0x9011));
  fields.offset = offsetText && /^[+-]\d\d:\d\d$/.test(offsetText) ? offsetText : null;

  const gpsPointer = number(ifd0.entries.get(0x8825));
  const gps = gpsPointer ? readIfd(gpsPointer) : null;
  if (gps) {
    fields.hadGps = true;
    const dms = (values: number[] | null): number | null => {
      if (!values || values.length === 0) return null;
      const [d = 0, m = 0, s = 0] = values;
      const v = d + m / 60 + s / 3600;
      return Number.isFinite(v) ? v : null;
    };
    const latRef = text(gps.entries.get(0x0001));
    const lonRef = text(gps.entries.get(0x0003));
    const lat = dms(rationals(gps.entries.get(0x0002)));
    const lon = dms(rationals(gps.entries.get(0x0004)));
    if (lat !== null && lon !== null) {
      fields.lat = latRef?.toUpperCase().startsWith('S') ? -lat : lat;
      fields.lon = lonRef?.toUpperCase().startsWith('W') ? -lon : lon;
    }
    const alt = rationals(gps.entries.get(0x0006))?.[0];
    if (alt !== undefined && Number.isFinite(alt)) fields.altitude = number(gps.entries.get(0x0005)) === 1 ? -alt : alt;
    const date = text(gps.entries.get(0x001d));
    const time = rationals(gps.entries.get(0x0007));
    if (date && /^\d{4}:\d\d:\d\d$/.test(date) && time && time.length === 3 && time.every(Number.isFinite)) {
      const [h = 0, m = 0, s = 0] = time;
      fields.gpsDate = `${date.replace(/:/g, '-')}T${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor(m)).padStart(2, '0')}:${String(Math.floor(s)).padStart(2, '0')}Z`;
    }
  }

  const ifd1 = ifd0.next ? readIfd(ifd0.next) : null;
  const thumbOffset = number(ifd1?.entries.get(0x0201));
  const thumbLength = number(ifd1?.entries.get(0x0202));
  if (thumbOffset && thumbLength) fields.thumbnail = { offset: thumbOffset, length: thumbLength };
  return fields;
}

/** "2024:06:01 14:03:22" → "2024-06-01T14:03:22"; null for blank or zeroed dates. */
export function exifDateToIso(text: string): string | null {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(text.trim());
  if (!m || m[1] === '0000') return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
}

// ---------------------------------------------------------------------------------------------
// Containers: where the TIFF block is
// ---------------------------------------------------------------------------------------------

/** Absolute file offset and length of the TIFF block holding the EXIF data, or null. */
interface ExifLocation {
  offset: number;
  length: number;
}

async function locateInJpeg(reader: ByteReader, head: Uint8Array): Promise<ExifLocation | null> {
  let pos = 2;
  let bytes = head;
  let base = 0;
  for (let n = 0; n < MAX_CHUNKS; n += 1) {
    if (pos + 4 > base + bytes.length) {
      bytes = await reader.read(pos, 4);
      base = pos;
      if (bytes.length < 4) return null;
    }
    const at = pos - base;
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      pos += 1;
      continue;
    }
    // Start of scan or end of image: the metadata always comes before the image data.
    if (marker === 0xda || marker === 0xd9) return null;
    if (marker >= 0xd0 && marker <= 0xd7) {
      pos += 2;
      continue;
    }
    const length = u16be(bytes, at + 2);
    if (marker === 0xe1 && length > 8) {
      const segment = pos + 4 - base + 6 <= bytes.length ? bytes.subarray(pos + 4 - base, pos + 4 - base + 6) : await reader.read(pos + 4, 6);
      if (ascii(segment, 0, 6) === 'Exif\0\0') return { offset: pos + 10, length: length - 8 };
    }
    pos += 2 + length;
    if (pos >= reader.size) return null;
  }
  return null;
}

async function locateInPng(reader: ByteReader): Promise<ExifLocation | null> {
  let pos = 8;
  for (let n = 0; n < MAX_CHUNKS && pos + 8 <= reader.size; n += 1) {
    const header = await reader.read(pos, 8);
    const length = u32be(header, 0);
    const type = ascii(header, 4, 4);
    if (type === 'eXIf') return { offset: pos + 8, length };
    if (type === 'IEND') return null;
    pos += 12 + length;
  }
  return null;
}

async function locateInWebp(reader: ByteReader): Promise<ExifLocation | null> {
  let pos = 12;
  for (let n = 0; n < MAX_CHUNKS && pos + 8 <= reader.size; n += 1) {
    const header = await reader.read(pos, 8);
    const type = ascii(header, 0, 4);
    const length = u32le(header, 4);
    if (type === 'EXIF') {
      // Some writers keep JPEG's "Exif\0\0" prefix in the chunk.
      const prefix = await reader.read(pos + 8, 6);
      return ascii(prefix, 0, 6) === 'Exif\0\0' ? { offset: pos + 14, length: length - 6 } : { offset: pos + 8, length };
    }
    pos += 8 + length + (length % 2);
  }
  return null;
}

/** Reads an unsigned big-endian integer of 0, 4 or 8 bytes. */
const uintN = (b: Uint8Array, o: number, size: number): number => (size === 4 ? u32be(b, o) : size === 8 ? u32be(b, o) * 2 ** 32 + u32be(b, o + 4) : size === 2 ? u16be(b, o) : 0);

/**
 * HEIF (HEIC, AVIF): the EXIF block is an item named in the `meta` box's `iinf` and located by
 * its `iloc` — usually in `mdat`, sometimes in `meta`'s own `idat`.
 */
async function locateInHeif(reader: ByteReader, head: Uint8Array): Promise<ExifLocation | null> {
  // Find the top-level meta box, reading box headers until it turns up.
  let pos = 0;
  let meta: Uint8Array | null = null;
  let metaStart = 0;
  for (let n = 0; n < MAX_CHUNKS && pos + 8 <= reader.size; n += 1) {
    const header = pos + 16 <= head.length ? head.subarray(pos, pos + 16) : await reader.read(pos, 16);
    let size = u32be(header, 0);
    const type = ascii(header, 4, 4);
    let headerSize = 8;
    if (size === 1) {
      size = uintN(header, 8, 8);
      headerSize = 16;
    } else if (size === 0) size = reader.size - pos;
    if (size < headerSize) return null;
    if (type === 'meta') {
      meta = pos + size <= head.length ? head.subarray(pos, pos + size) : await reader.read(pos, Math.min(size, 4 * 1024 * 1024));
      metaStart = pos;
      break;
    }
    pos += size;
  }
  if (!meta) return null;

  // meta is a FullBox: 4 bytes of version/flags after the header, then child boxes.
  const children = new Map<string, { start: number; end: number }>();
  for (let p = 12; p + 8 <= meta.length; ) {
    const size = u32be(meta, p);
    const type = ascii(meta, p + 4, 4);
    if (size < 8) break;
    children.set(type, { start: p, end: Math.min(meta.length, p + size) });
    p += size;
  }
  const iinf = children.get('iinf');
  const iloc = children.get('iloc');
  if (!iinf || !iloc) return null;

  // iinf: find the item whose type is "Exif".
  let exifId: number | null = null;
  {
    const version = meta[iinf.start + 8] ?? 0;
    let p = iinf.start + 12 + (version === 0 ? 2 : 4);
    while (p + 8 <= iinf.end) {
      const size = u32be(meta, p);
      if (size < 8) break;
      if (ascii(meta, p + 4, 4) === 'infe') {
        const v = meta[p + 8] ?? 0;
        if (v >= 2) {
          const id = v === 2 ? u16be(meta, p + 12) : u32be(meta, p + 12);
          const typeAt = p + 12 + (v === 2 ? 2 : 4) + 2;
          if (ascii(meta, typeAt, 4) === 'Exif') {
            exifId = id;
            break;
          }
        }
      }
      p += size;
    }
  }
  if (exifId === null) return null;

  // iloc: where that item's bytes are.
  const v = meta[iloc.start + 8] ?? 0;
  let p = iloc.start + 12;
  const offsetSize = (meta[p] ?? 0) >> 4;
  const lengthSize = (meta[p] ?? 0) & 15;
  const baseOffsetSize = (meta[p + 1] ?? 0) >> 4;
  const indexSize = v === 1 || v === 2 ? (meta[p + 1] ?? 0) & 15 : 0;
  p += 2;
  const itemCount = v < 2 ? u16be(meta, p) : u32be(meta, p);
  p += v < 2 ? 2 : 4;
  for (let i = 0; i < itemCount && p < iloc.end; i += 1) {
    const id = v < 2 ? u16be(meta, p) : u32be(meta, p);
    p += v < 2 ? 2 : 4;
    let method = 0;
    if (v === 1 || v === 2) {
      method = u16be(meta, p) & 15;
      p += 2;
    }
    p += 2; // data_reference_index
    const baseOffset = uintN(meta, p, baseOffsetSize);
    p += baseOffsetSize;
    const extents = u16be(meta, p);
    p += 2;
    let first: ExifLocation | null = null;
    for (let e = 0; e < extents; e += 1) {
      p += indexSize;
      const off = uintN(meta, p, offsetSize);
      p += offsetSize;
      const len = uintN(meta, p, lengthSize);
      p += lengthSize;
      if (e === 0) first = { offset: baseOffset + off, length: len };
    }
    if (id !== exifId || !first) continue;
    let start = first.offset;
    if (method === 1) {
      const idat = children.get('idat');
      if (!idat) return null;
      start = metaStart + idat.start + 8 + first.offset;
    } else if (method !== 0) return null;
    // The item starts with a 4-byte offset to the TIFF header (past any "Exif\0\0").
    const prefix = await reader.read(start, 4);
    const skip = u32be(prefix, 0);
    return { offset: start + 4 + skip, length: first.length - 4 - skip };
  }
  return null;
}

/**
 * Reads a photo's location, time, camera and thumbnail position. Returns null when the file is
 * not a recognised image; a PhotoMeta with null lat/lon (and a reason) when it is an image
 * without a usable position.
 */
export async function readPhotoMeta(reader: ByteReader): Promise<PhotoMeta | null> {
  if (reader.size < 12) return null;
  const head = await reader.read(0, Math.min(reader.size, HEAD_BYTES));
  const format = detectPhotoFormat(head);
  if (!format) return null;

  let location: ExifLocation | null = null;
  if (format === 'jpeg') location = await locateInJpeg(reader, head);
  else if (format === 'png') location = await locateInPng(reader);
  else if (format === 'webp') location = await locateInWebp(reader);
  else if (format === 'heif') location = await locateInHeif(reader, head);
  else location = { offset: 0, length: Math.min(reader.size, TIFF_HEAD_BYTES) };

  const empty: PhotoMeta = { format, lat: null, lon: null, altitude: null, taken: null, offset: null, make: null, model: null, thumbnail: null, noLocationReason: 'No EXIF metadata' };
  if (!location || location.length < 8) return empty;
  const tiffBytes = await reader.read(location.offset, Math.min(location.length, TIFF_HEAD_BYTES));
  const fields = parseTiff(tiffBytes);
  if (!fields) return empty;

  let lat = fields.lat;
  let lon = fields.lon;
  let reason: string | null = null;
  if (!fields.hadGps) reason = 'No GPS data (location was off, or it was removed)';
  else if (lat === null || lon === null) reason = 'GPS data without a position';
  else if (lat === 0 && lon === 0) reason = 'GPS position 0, 0 (no fix when the photo was taken)';
  else if (Math.abs(lat) > 90 || Math.abs(lon) > 180) reason = 'GPS position out of range';
  if (reason) {
    lat = null;
    lon = null;
  }
  const thumbnail = fields.thumbnail ? { offset: location.offset + fields.thumbnail.offset, length: fields.thumbnail.length } : null;
  return {
    format,
    lat,
    lon,
    altitude: reason ? null : fields.altitude,
    taken: fields.taken ?? (fields.gpsDate ? fields.gpsDate.slice(0, 19) : null),
    offset: fields.taken ? fields.offset : fields.gpsDate ? '+00:00' : null,
    make: fields.make,
    model: fields.model,
    thumbnail: thumbnail && thumbnail.offset + thumbnail.length <= reader.size ? thumbnail : null,
    noLocationReason: reason,
  };
}

/** File extensions worth opening; anything else is skipped without reading. */
export const PHOTO_EXTENSIONS: ReadonlySet<string> = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'heic', 'heif', 'hif', 'avif', 'png', 'webp', 'tif', 'tiff', 'dng', 'cr2', 'nef', 'nrw', 'arw', 'srw', 'orf', 'rw2', 'pef', '3fr', 'erf', 'iiq']);

export const isPhotoName = (name: string): boolean => {
  const ext = /\.([^./\\]+)$/.exec(name.toLowerCase())?.[1];
  return ext !== undefined && PHOTO_EXTENSIONS.has(ext);
};
