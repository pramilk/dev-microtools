import { type ToolResult, ok, err, messageFrom } from './result';
import type { Feature, FeatureCollection, Geometry, Position, Properties } from './geoGeometry';
import { type GeoIssue, validateCollection } from './geoValidate';
import { type GeoReadResult, readGeoJson } from './geoJson';
import { parseCsv } from './dataFormat';

/**
 * Readers for every geo input format the viewer accepts, all producing the same GeoJSON model
 * (see geoGeometry.ts), plus format auto-detection and the single entry point the UI calls.
 * KML and GPX are read with the native DOMParser; everything else is hand-parsed.
 */

export type GeoFormat = 'geojson' | 'kml' | 'gpx' | 'wkt' | 'csv' | 'polyline' | 'polyline6';

export const GEO_FORMAT_LABELS: Record<GeoFormat, string> = {
  geojson: 'GeoJSON',
  kml: 'KML',
  gpx: 'GPX',
  wkt: 'WKT / EWKT',
  csv: 'CSV (lat/lon or WKT column)',
  polyline: 'Encoded polyline (precision 5)',
  polyline6: 'Encoded polyline (precision 6)',
};

export const GEO_FORMATS = Object.keys(GEO_FORMAT_LABELS) as GeoFormat[];

export const isGeoFormat = (value: unknown): value is GeoFormat =>
  typeof value === 'string' && (GEO_FORMATS as string[]).includes(value);

/** Bounds the synchronous, main-thread parse. A 20 MB GeoJSON already takes a moment to draw. */
export const MAX_INPUT_LENGTH = 20_000_000;

const emptyResult = (): GeoReadResult => ({ collection: { type: 'FeatureCollection', features: [] }, issues: [], geometryPaths: [] });

/** "line 3, column 14" for an offset into `text`. */
function lineColumn(text: string, offset: number): string {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - before.lastIndexOf('\n');
  return `line ${line}, column ${column}`;
}

// ---------------------------------------------------------------------------------------------
// WKT / EWKT
// ---------------------------------------------------------------------------------------------

const WKT_TYPES = ['POINT', 'LINESTRING', 'POLYGON', 'MULTIPOINT', 'MULTILINESTRING', 'MULTIPOLYGON', 'GEOMETRYCOLLECTION'] as const;
type WktType = (typeof WKT_TYPES)[number];
const WKT_START = /^\s*(SRID=\d+\s*;\s*)?(POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)(\s*(ZM|Z|M))?\s*(\(|EMPTY\b)/i;

type Dims = 'xy' | 'xyz' | 'xym' | 'xyzm';

class WktError extends Error {}

class WktParser {
  private pos = 0;
  constructor(private readonly text: string) {}

  private skipSpace(): void {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos] ?? '')) this.pos += 1;
  }

  private fail(expected: string): never {
    this.skipSpace();
    const found = this.pos >= this.text.length ? 'the end of the input' : `"${this.text.slice(this.pos, this.pos + 12)}"`;
    throw new WktError(`Expected ${expected} at ${lineColumn(this.text, this.pos)}, but found ${found}.`);
  }

  atEnd(): boolean {
    this.skipSpace();
    return this.pos >= this.text.length;
  }

  /** Skips the separators allowed between several geometries: whitespace, `;` or `,`. */
  skipSeparators(): void {
    while (this.pos < this.text.length && /[\s;,]/.test(this.text[this.pos] ?? '')) this.pos += 1;
  }

  private peek(char: string): boolean {
    this.skipSpace();
    return this.text[this.pos] === char;
  }

  private expect(char: string): void {
    if (!this.peek(char)) this.fail(`"${char}"`);
    this.pos += 1;
  }

  private word(): string | null {
    this.skipSpace();
    const match = /^[A-Za-z]+/.exec(this.text.slice(this.pos, this.pos + 24));
    if (!match) return null;
    this.pos += match[0].length;
    return match[0].toUpperCase();
  }

  private peekWord(value: string): boolean {
    this.skipSpace();
    const slice = this.text.slice(this.pos, this.pos + value.length).toUpperCase();
    const after = this.text[this.pos + value.length] ?? '';
    return slice === value && !/[A-Za-z]/.test(after);
  }

  private number(): number {
    this.skipSpace();
    const match = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(this.text.slice(this.pos, this.pos + 40));
    if (!match) this.fail('a number');
    this.pos += match[0].length;
    return Number(match[0]);
  }

  private position(dims: Dims): Position {
    const values = [this.number(), this.number()];
    while (values.length <= 4 && /^\s*[-+.\d]/.test(this.text.slice(this.pos, this.pos + 64))) values.push(this.number());
    if (values.length > 4) this.fail('"," or ")" after at most four coordinate values');
    const [x = 0, y = 0, third] = values;
    // M (a measure) has no place in GeoJSON: keep Z as the altitude and drop M. Four values
    // without a tag are XYZM, so the third is still Z.
    if (dims === 'xym' || third === undefined) return [x, y];
    return [x, y, third];
  }

  private list<T>(item: () => T): T[] {
    this.expect('(');
    const out = [item()];
    while (this.peek(',')) {
      this.pos += 1;
      out.push(item());
    }
    this.expect(')');
    return out;
  }

  private line(dims: Dims): Position[] {
    return this.list(() => this.position(dims));
  }

  private rings(dims: Dims): Position[][] {
    return this.list(() => this.line(dims));
  }

  /** Reads one geometry. `srid` is reported back so the caller can warn about non-4326 data. */
  geometry(): { geometry: Geometry | null; srid: number | null; hasM: boolean } {
    this.skipSpace();
    let srid: number | null = null;
    const sridMatch = /^SRID=(\d+)\s*;/i.exec(this.text.slice(this.pos, this.pos + 24));
    if (sridMatch) {
      srid = Number(sridMatch[1]);
      this.pos += sridMatch[0].length;
    }
    const raw = this.word();
    if (!raw) this.fail(`a geometry type (${WKT_TYPES.join(', ')})`);
    // PostGIS also writes the dimension glued on: POINTZ, LINESTRINGM.
    const glued = /^(POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)(ZM|Z|M)?$/.exec(raw);
    if (!glued) this.fail(`a geometry type (${WKT_TYPES.join(', ')})`);
    const type = glued[1] as WktType;
    let tag = glued[2] ?? '';
    if (!tag) {
      if (this.peekWord('ZM')) tag = 'ZM';
      else if (this.peekWord('Z')) tag = 'Z';
      else if (this.peekWord('M')) tag = 'M';
      if (tag) this.word();
    }
    const dims: Dims = tag === 'ZM' ? 'xyzm' : tag === 'Z' ? 'xyz' : tag === 'M' ? 'xym' : 'xy';
    const hasM = dims === 'xym' || dims === 'xyzm';

    if (this.peekWord('EMPTY')) {
      this.word();
      return { geometry: null, srid, hasM };
    }

    switch (type) {
      case 'POINT': {
        this.expect('(');
        const coordinates = this.position(dims);
        this.expect(')');
        return { geometry: { type: 'Point', coordinates }, srid, hasM };
      }
      case 'LINESTRING':
        return { geometry: { type: 'LineString', coordinates: this.line(dims) }, srid, hasM };
      case 'POLYGON':
        return { geometry: { type: 'Polygon', coordinates: this.rings(dims) }, srid, hasM };
      case 'MULTIPOINT': {
        // Both MULTIPOINT ((1 2), (3 4)) and the older MULTIPOINT (1 2, 3 4) are in the wild.
        const coordinates = this.list(() => {
          if (this.peek('(')) {
            this.pos += 1;
            const p = this.position(dims);
            this.expect(')');
            return p;
          }
          return this.position(dims);
        });
        return { geometry: { type: 'MultiPoint', coordinates }, srid, hasM };
      }
      case 'MULTILINESTRING':
        return { geometry: { type: 'MultiLineString', coordinates: this.rings(dims) }, srid, hasM };
      case 'MULTIPOLYGON':
        return { geometry: { type: 'MultiPolygon', coordinates: this.list(() => this.rings(dims)) }, srid, hasM };
      case 'GEOMETRYCOLLECTION': {
        const geometries = this.list(() => this.geometry().geometry).filter((g): g is Geometry => g !== null);
        return { geometry: { type: 'GeometryCollection', geometries }, srid, hasM };
      }
    }
  }
}

/** Reads one or more WKT / EWKT geometries (separated by line breaks, `;` or `,`), one feature each. */
export function readWkt(text: string): ToolResult<GeoReadResult> {
  const out = emptyResult();
  const parser = new WktParser(text);
  const srids = new Set<number>();
  let measured = false;
  try {
    while (!parser.atEnd()) {
      const { geometry, srid, hasM } = parser.geometry();
      if (srid !== null) srids.add(srid);
      measured ||= hasM;
      out.collection.features.push({ type: 'Feature', geometry, properties: null });
      out.geometryPaths.push(`geometry ${out.collection.features.length}`);
      parser.skipSeparators();
    }
  } catch (error) {
    if (error instanceof WktError) return err(`This WKT could not be read. ${error.message}`);
    return err(messageFrom(error, 'This WKT could not be read.'));
  }
  if (out.collection.features.length === 0) return err('No WKT geometry found.');
  const foreign = [...srids].filter((srid) => srid !== 4326);
  if (foreign.length > 0) {
    out.issues.push({
      severity: 'warning',
      code: 'crs-member',
      path: '',
      message: `The EWKT says SRID=${foreign.join(', ')}, so its coordinates are in that reference system, not WGS 84 longitude/latitude (SRID 4326). They are drawn as if they were degrees; reproject them first if the SRID is right.`,
    });
  }
  if (measured) {
    out.issues.push({ severity: 'warning', code: 'extra-dimensions', path: '', message: 'M (measure) values were dropped: GeoJSON has no place for them. Z values are kept as altitude.' });
  }
  return ok(out);
}

// ---------------------------------------------------------------------------------------------
// XML helpers (KML, GPX)
// ---------------------------------------------------------------------------------------------

function parseXml(text: string, format: string): ToolResult<Document> {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(text, 'application/xml');
  } catch (error) {
    return err(messageFrom(error, `Could not parse this ${format}.`));
  }
  // DOMParser never throws on malformed XML; it returns a document with a <parsererror>.
  const parserError = doc.getElementsByTagName('parsererror')[0];
  if (parserError) {
    return err(`This ${format} is not well-formed XML: ${parserError.textContent?.trim().split('\n')[0] || 'the parser did not say why.'}`);
  }
  return ok(doc);
}

/** Direct children with a given local name, ignoring namespaces (KML 2.2, gx:, GPX 1.0/1.1). */
const children = (parent: Element, name: string): Element[] => Array.from(parent.children).filter((el) => el.localName === name);
const child = (parent: Element, name: string): Element | undefined => children(parent, name)[0];
const childText = (parent: Element, name: string): string | undefined => child(parent, name)?.textContent?.trim() || undefined;
const descendants = (root: Document | Element, name: string): Element[] => Array.from(root.getElementsByTagNameNS('*', name));

// ---------------------------------------------------------------------------------------------
// KML
// ---------------------------------------------------------------------------------------------

/** KML `<coordinates>`: whitespace-separated `lon,lat[,alt]` tuples. */
function kmlCoordinates(el: Element | undefined, bad: { count: number }): Position[] {
  if (!el) return [];
  const out: Position[] = [];
  for (const tuple of (el.textContent ?? '').trim().split(/\s+/)) {
    if (tuple === '') continue;
    const values = tuple.split(',').map(Number);
    const [lon, lat, alt] = values;
    if (lon === undefined || lat === undefined || !Number.isFinite(lon) || !Number.isFinite(lat) || values.length > 3) {
      bad.count += 1;
      continue;
    }
    out.push(alt !== undefined && Number.isFinite(alt) && tuple.split(',').length === 3 ? [lon, lat, alt] : [lon, lat]);
  }
  return out;
}

const KML_GEOMETRY_TAGS = new Set(['Point', 'LineString', 'LinearRing', 'Polygon', 'MultiGeometry', 'Track', 'MultiTrack']);

function kmlGeometry(el: Element, bad: { count: number }): Geometry | null {
  switch (el.localName) {
    case 'Point': {
      const [position] = kmlCoordinates(child(el, 'coordinates'), bad);
      return position ? { type: 'Point', coordinates: position } : null;
    }
    case 'LineString': {
      const line = kmlCoordinates(child(el, 'coordinates'), bad);
      return line.length > 0 ? { type: 'LineString', coordinates: line } : null;
    }
    case 'LinearRing': {
      const ring = kmlCoordinates(child(el, 'coordinates'), bad);
      return ring.length > 0 ? { type: 'Polygon', coordinates: [ring] } : null;
    }
    case 'Polygon': {
      const ringOf = (boundary: Element | undefined) => {
        const ring = boundary ? child(boundary, 'LinearRing') : undefined;
        return ring ? kmlCoordinates(child(ring, 'coordinates'), bad) : [];
      };
      const outer = ringOf(child(el, 'outerBoundaryIs'));
      if (outer.length === 0) return null;
      const inner = children(el, 'innerBoundaryIs').map(ringOf).filter((ring) => ring.length > 0);
      return { type: 'Polygon', coordinates: [outer, ...inner] };
    }
    case 'Track': {
      // gx:Track — <gx:coord>lon lat alt</gx:coord>, space-separated, one per sample.
      const line: Position[] = [];
      for (const coord of children(el, 'coord')) {
        const values = (coord.textContent ?? '').trim().split(/\s+/).map(Number);
        const [lon, lat, alt] = values;
        if (lon === undefined || lat === undefined || !Number.isFinite(lon) || !Number.isFinite(lat)) {
          bad.count += 1;
          continue;
        }
        line.push(alt !== undefined && Number.isFinite(alt) ? [lon, lat, alt] : [lon, lat]);
      }
      return line.length > 0 ? { type: 'LineString', coordinates: line } : null;
    }
    case 'MultiTrack':
    case 'MultiGeometry': {
      const parts = Array.from(el.children)
        .filter((c) => KML_GEOMETRY_TAGS.has(c.localName))
        .map((c) => kmlGeometry(c, bad))
        .filter((g): g is Geometry => g !== null);
      return combineParts(parts);
    }
    default:
      return null;
  }
}

/** Several parts of one kind become a Multi*; a mix becomes a GeometryCollection. */
function combineParts(parts: Geometry[]): Geometry | null {
  const [first] = parts;
  if (!first) return null;
  if (parts.length === 1) return first;
  if (parts.every((p) => p.type === 'Point')) return { type: 'MultiPoint', coordinates: parts.map((p) => (p.type === 'Point' ? p.coordinates : [])) };
  if (parts.every((p) => p.type === 'LineString')) return { type: 'MultiLineString', coordinates: parts.map((p) => (p.type === 'LineString' ? p.coordinates : [])) };
  if (parts.every((p) => p.type === 'Polygon')) return { type: 'MultiPolygon', coordinates: parts.map((p) => (p.type === 'Polygon' ? p.coordinates : [])) };
  return { type: 'GeometryCollection', geometries: parts };
}

function kmlProperties(placemark: Element): Properties {
  const props: Record<string, unknown> = {};
  const name = childText(placemark, 'name');
  const description = childText(placemark, 'description');
  if (name !== undefined) props.name = name;
  if (description !== undefined) props.description = description;
  const extended = child(placemark, 'ExtendedData');
  if (extended) {
    for (const data of descendants(extended, 'Data')) {
      const key = data.getAttribute('name');
      if (key) props[key] = childText(data, 'value') ?? '';
    }
    for (const data of descendants(extended, 'SimpleData')) {
      const key = data.getAttribute('name');
      if (key) props[key] = data.textContent?.trim() ?? '';
    }
  }
  return props;
}

export function readKml(text: string): ToolResult<GeoReadResult> {
  const parsed = parseXml(text, 'KML');
  if (!parsed.ok) return parsed;
  const placemarks = descendants(parsed.value, 'Placemark');
  if (placemarks.length === 0) return err('This KML has no <Placemark> elements, so there is nothing to draw. (Overlays, network links and styles are not shown.)');

  const out = emptyResult();
  const bad = { count: 0 };
  for (const [i, placemark] of placemarks.entries()) {
    const geometryEl = Array.from(placemark.children).find((c) => KML_GEOMETRY_TAGS.has(c.localName));
    const properties = kmlProperties(placemark);
    out.collection.features.push({ type: 'Feature', geometry: geometryEl ? kmlGeometry(geometryEl, bad) : null, properties });
    const name = typeof properties?.name === 'string' ? ` "${properties.name}"` : '';
    out.geometryPaths.push(`Placemark ${i + 1}${name}`);
  }
  if (bad.count > 0) {
    out.issues.push({
      severity: 'error',
      code: 'bad-coordinates',
      path: '',
      message: `${bad.count.toLocaleString('en-US')} coordinate tuples could not be read and were skipped. KML coordinates are "lon,lat[,alt]" with no spaces inside a tuple, and whitespace between tuples.`,
    });
  }
  return ok(out);
}

// ---------------------------------------------------------------------------------------------
// GPX
// ---------------------------------------------------------------------------------------------

function gpxPoint(el: Element, bad: { count: number }): Position | null {
  const lat = Number(el.getAttribute('lat'));
  const lon = Number(el.getAttribute('lon'));
  if (el.getAttribute('lat') === null || el.getAttribute('lon') === null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    bad.count += 1;
    return null;
  }
  const ele = childText(el, 'ele');
  const altitude = ele === undefined ? NaN : Number(ele);
  return Number.isFinite(altitude) ? [lon, lat, altitude] : [lon, lat];
}

function gpxProperties(el: Element, kind: string): Record<string, unknown> {
  const props: Record<string, unknown> = { kind };
  for (const key of ['name', 'desc', 'cmt', 'type', 'sym', 'time']) {
    const value = childText(el, key);
    if (value !== undefined) props[key] = value;
  }
  return props;
}

export function readGpx(text: string): ToolResult<GeoReadResult> {
  const parsed = parseXml(text, 'GPX');
  if (!parsed.ok) return parsed;
  const doc = parsed.value;
  const out = emptyResult();
  const bad = { count: 0 };
  const add = (feature: Feature, path: string) => {
    out.collection.features.push(feature);
    out.geometryPaths.push(path);
  };

  descendants(doc, 'wpt').forEach((wpt, i) => {
    const position = gpxPoint(wpt, bad);
    add({ type: 'Feature', geometry: position ? { type: 'Point', coordinates: position } : null, properties: gpxProperties(wpt, 'waypoint') }, `wpt ${i + 1}`);
  });
  descendants(doc, 'rte').forEach((rte, i) => {
    const line = children(rte, 'rtept').map((p) => gpxPoint(p, bad)).filter((p): p is Position => p !== null);
    add({ type: 'Feature', geometry: line.length > 0 ? { type: 'LineString', coordinates: line } : null, properties: gpxProperties(rte, 'route') }, `rte ${i + 1}`);
  });
  descendants(doc, 'trk').forEach((trk, i) => {
    const segments = children(trk, 'trkseg')
      .map((seg) => children(seg, 'trkpt').map((p) => gpxPoint(p, bad)).filter((p): p is Position => p !== null))
      .filter((seg) => seg.length > 0);
    const [only] = segments;
    const geometry: Geometry | null =
      segments.length === 0 ? null : segments.length === 1 && only ? { type: 'LineString', coordinates: only } : { type: 'MultiLineString', coordinates: segments };
    add({ type: 'Feature', geometry, properties: gpxProperties(trk, 'track') }, `trk ${i + 1}`);
  });

  if (out.collection.features.length === 0) return err('This GPX has no waypoints (<wpt>), routes (<rte>) or tracks (<trk>).');
  if (bad.count > 0) {
    out.issues.push({ severity: 'error', code: 'bad-coordinates', path: '', message: `${bad.count.toLocaleString('en-US')} points have a missing or non-numeric lat/lon attribute and were skipped.` });
  }
  return ok(out);
}

// ---------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------

const normalizeHeader = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const LON_HEADERS = new Set(['lon', 'lng', 'long', 'longitude', 'x', 'londd', 'longitudedd', 'decimallongitude', 'xcoord']);
const LAT_HEADERS = new Set(['lat', 'latitude', 'y', 'latdd', 'latitudedd', 'decimallatitude', 'ycoord']);
const WKT_HEADERS = new Set(['wkt', 'geometry', 'geom', 'thegeom', 'shape', 'wktgeometry', 'geomwkt']);

function detectDelimiter(firstLine: string): string {
  const counts = [',', ';', '\t', '|'].map((d) => ({ d, n: firstLine.split(d).length - 1 }));
  counts.sort((a, b) => b.n - a.n);
  return counts[0] && counts[0].n > 0 ? counts[0].d : ',';
}

interface CsvColumns {
  lon: number;
  lat: number;
  wkt: number;
}

function csvColumns(header: string[]): CsvColumns {
  const find = (names: Set<string>) => header.findIndex((h) => names.has(normalizeHeader(h)));
  return { lon: find(LON_HEADERS), lat: find(LAT_HEADERS), wkt: find(WKT_HEADERS) };
}

const looksLikeCsvHeader = (text: string): boolean => {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = detectDelimiter(firstLine);
  if (!firstLine.includes(delimiter)) return false;
  const columns = csvColumns(firstLine.split(delimiter).map((h) => h.replace(/^"|"$/g, '').trim()));
  return columns.wkt >= 0 || (columns.lon >= 0 && columns.lat >= 0);
};

const PLAIN_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;

export function readCsv(text: string): ToolResult<GeoReadResult> {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = detectDelimiter(firstLine);
  const parsed = parseCsv(text, delimiter);
  if (!parsed.ok) return parsed;
  const [header, ...rows] = parsed.value.filter((row) => !(row.length === 1 && row[0]?.trim() === ''));
  if (!header) return err('This CSV is empty.');
  const columns = csvColumns(header);
  const useWkt = columns.wkt >= 0;
  if (!useWkt && (columns.lon < 0 || columns.lat < 0)) {
    return err(`No coordinate columns found. The header needs latitude and longitude columns (named lat/latitude/y and lon/lng/longitude/x) or a WKT column (wkt, geometry, geom). Found: ${header.join(', ')}.`);
  }

  const out = emptyResult();
  const skipped: number[] = [];
  const geometryColumns = new Set(useWkt ? [columns.wkt] : [columns.lon, columns.lat]);
  // In semicolon-separated files, a decimal comma ("48,8566") is the norm.
  const toNumber = (value: string | undefined): number => {
    const trimmed = (value ?? '').trim();
    if (trimmed === '') return NaN;
    return Number(delimiter !== ',' ? trimmed.replace(/^(-?\d+),(\d+)$/, '$1.$2') : trimmed);
  };

  for (const [i, row] of rows.entries()) {
    const rowNumber = i + 2; // 1-based, after the header
    let geometry: Geometry | null = null;
    if (useWkt) {
      const cell = row[columns.wkt]?.trim() ?? '';
      const wkt = cell === '' ? null : readWkt(cell);
      if (wkt?.ok) geometry = wkt.value.collection.features[0]?.geometry ?? null;
      if (!geometry) {
        skipped.push(rowNumber);
        continue;
      }
    } else {
      const lon = toNumber(row[columns.lon]);
      const lat = toNumber(row[columns.lat]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        skipped.push(rowNumber);
        continue;
      }
      geometry = { type: 'Point', coordinates: [lon, lat] };
    }
    const properties: Record<string, unknown> = {};
    header.forEach((name, c) => {
      if (geometryColumns.has(c)) return;
      const value = row[c] ?? '';
      properties[name] = PLAIN_NUMBER.test(value) ? Number(value) : value;
    });
    out.collection.features.push({ type: 'Feature', geometry, properties });
    out.geometryPaths.push(`row ${rowNumber}`);
  }

  if (out.collection.features.length === 0) return err('No row has usable coordinates.');
  if (skipped.length > 0) {
    out.issues.push({
      severity: 'warning',
      code: 'input-skipped',
      path: '',
      message: `${skipped.length.toLocaleString('en-US')} ${skipped.length === 1 ? 'row has' : 'rows have'} empty or unreadable ${useWkt ? 'WKT' : 'coordinates'} and ${skipped.length === 1 ? 'was' : 'were'} skipped (row ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ', …' : ''}).`,
    });
  }
  return ok(out);
}

// ---------------------------------------------------------------------------------------------
// Encoded polyline (Google's algorithm; precision 6 is OSRM / Valhalla's "polyline6")
// ---------------------------------------------------------------------------------------------

/** Undo the escaping a polyline picks up when copied out of JSON or a code string. */
const cleanPolyline = (text: string): string => text.trim().replace(/^["'`]|["'`]$/g, '').replace(/\\\\/g, '\\');

const POLYLINE_CHARS = /^[\x3f-\x7e]+$/;

export function decodePolyline(encoded: string, precision: 5 | 6): ToolResult<Position[]> {
  const factor = 10 ** precision;
  const out: Position[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (index >= encoded.length) return null;
      const byte = encoded.charCodeAt(index) - 63;
      index += 1;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) break;
      if (shift > 30) return null;
    }
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    const dLon = next();
    if (dLat === null || dLon === null) {
      return err(`This polyline is truncated or corrupted near character ${index}. Encoded polylines use only the characters ? through ~; check that nothing was cut off or escaped when it was copied.`);
    }
    lat += dLat;
    lon += dLon;
    out.push([lon / factor, lat / factor]);
  }
  return ok(out);
}

export function readPolyline(text: string, precision: 5 | 6): ToolResult<GeoReadResult> {
  const encoded = cleanPolyline(text);
  if (!POLYLINE_CHARS.test(encoded)) return err('An encoded polyline uses only the ASCII characters ? through ~ with no spaces.');
  const decoded = decodePolyline(encoded, precision);
  if (!decoded.ok) return decoded;
  const out = emptyResult();
  const line = decoded.value;
  const [only] = line;
  const geometry: Geometry | null = line.length === 1 && only ? { type: 'Point', coordinates: only } : line.length > 1 ? { type: 'LineString', coordinates: line } : null;
  out.collection.features.push({ type: 'Feature', geometry, properties: null });
  out.geometryPaths.push('polyline');
  return ok(out);
}

const polylineInRange = (result: ToolResult<GeoReadResult>): boolean =>
  result.ok &&
  result.value.collection.features.every((f) =>
    f.geometry?.type === 'LineString' || f.geometry?.type === 'Point'
      ? (f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.coordinates).every(([x = 0, y = 0]) => Math.abs(x) <= 180 && Math.abs(y) <= 90)
      : true
  );

// ---------------------------------------------------------------------------------------------
// Detection and the entry point
// ---------------------------------------------------------------------------------------------

/** Best guess at the format of `text`, or null when nothing matches. */
export function detectGeoFormat(text: string): GeoFormat | null {
  const trimmed = text.trimStart();
  if (trimmed === '') return null;
  const head = trimmed.slice(0, 2000);
  if (head.startsWith('{') || head.startsWith('[') || head.startsWith('\x1e')) return 'geojson';
  if (head.startsWith('<')) {
    if (/<(\w+:)?kml[\s>]/i.test(head)) return 'kml';
    if (/<(\w+:)?gpx[\s>]/i.test(head)) return 'gpx';
    return null;
  }
  if (WKT_START.test(head)) return 'wkt';
  if (looksLikeCsvHeader(trimmed)) return 'csv';
  if (POLYLINE_CHARS.test(cleanPolyline(trimmed)) && cleanPolyline(trimmed).length >= 2) return 'polyline';
  return null;
}

export interface GeoInput {
  /** The format actually read (resolved from auto-detection, when that was asked for). */
  format: GeoFormat;
  collection: FeatureCollection;
  /** Reader findings followed by geometric findings. */
  issues: GeoIssue[];
  geometryPaths: string[];
}

const READERS: Record<GeoFormat, (text: string) => ToolResult<GeoReadResult>> = {
  geojson: readGeoJson,
  kml: readKml,
  gpx: readGpx,
  wkt: readWkt,
  csv: readCsv,
  polyline: (text) => readPolyline(text, 5),
  polyline6: (text) => readPolyline(text, 6),
};

/**
 * Reads geo data in `format` (or auto-detects it), then runs the geometric checks. Fails only
 * when nothing usable can be read; everything else is a finding on the result.
 */
export function readGeoInput(text: string, format: GeoFormat | 'auto' = 'auto'): ToolResult<GeoInput> {
  if (text.trim() === '') return err('Nothing to read yet — paste GeoJSON, KML, GPX, WKT, CSV or an encoded polyline.');
  if (text.length > MAX_INPUT_LENGTH) {
    return err(`This input is ${(text.length / 1_000_000).toFixed(1)} million characters; the limit is ${MAX_INPUT_LENGTH / 1_000_000} million. Split it, or simplify the geometry first (for example with mapshaper).`);
  }
  if (/^PK[\x03\x05]/.test(text)) {
    return err('This looks like a zip archive — a KMZ is a zipped KML. Unzip it (rename it to .zip if needed) and open the doc.kml inside.');
  }

  let resolved: GeoFormat;
  if (format === 'auto') {
    const detected = detectGeoFormat(text);
    if (!detected) {
      return err('Could not recognise this format. Paste GeoJSON, KML, GPX, WKT, a CSV with lat/lon or WKT columns, or an encoded polyline — or choose the format from the list.');
    }
    resolved = detected;
  } else {
    resolved = format;
  }

  let result = READERS[resolved](text);
  // Auto-detected polylines default to precision 5; if that decodes off the globe, it is polyline6.
  if (format === 'auto' && resolved === 'polyline' && !polylineInRange(result)) {
    const six = READERS.polyline6(text);
    if (polylineInRange(six)) {
      resolved = 'polyline6';
      result = six;
    }
  }
  if (!result.ok) return result;

  const { collection, issues, geometryPaths } = result.value;
  const pathOf = (index: number) => geometryPaths[index] ?? `feature ${index + 1}`;
  return ok({ format: resolved, collection, issues: [...issues, ...validateCollection(collection, pathOf)], geometryPaths });
}
