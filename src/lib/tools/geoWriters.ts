import type { Feature, FeatureCollection, Geometry, Position } from './geoGeometry';
import { flattenGeometry } from './geoGeometry';
import { writeGeoJson } from './geoJson';

/**
 * Writers from the shared GeoJSON model to every output format. Each returns the text plus
 * notes on anything the target format could not hold (GPX has no polygons, an encoded polyline
 * is only a line, KML/GPX/WKT have no place for arbitrary nested properties), so a lossy
 * conversion is always said out loud rather than silently dropping data.
 */

export type GeoOutputFormat = 'geojson' | 'kml' | 'gpx' | 'wkt' | 'csv' | 'polyline';

export interface GeoOutputInfo {
  label: string;
  extension: string;
  mimeType: string;
}

export const GEO_OUTPUT_FORMATS: Record<GeoOutputFormat, GeoOutputInfo> = {
  geojson: { label: 'GeoJSON', extension: 'geojson', mimeType: 'application/geo+json' },
  kml: { label: 'KML', extension: 'kml', mimeType: 'application/vnd.google-earth.kml+xml' },
  gpx: { label: 'GPX', extension: 'gpx', mimeType: 'application/gpx+xml' },
  wkt: { label: 'WKT', extension: 'wkt', mimeType: 'text/plain' },
  csv: { label: 'CSV', extension: 'csv', mimeType: 'text/csv' },
  polyline: { label: 'Encoded polyline', extension: 'txt', mimeType: 'text/plain' },
};

export const GEO_OUTPUT_FORMAT_IDS = Object.keys(GEO_OUTPUT_FORMATS) as GeoOutputFormat[];

export const isGeoOutputFormat = (value: unknown): value is GeoOutputFormat =>
  typeof value === 'string' && (GEO_OUTPUT_FORMAT_IDS as string[]).includes(value);

export interface GeoWriteResult {
  text: string;
  /** What did not survive the conversion, in plain words. Empty when nothing was lost. */
  notes: string[];
}

const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

const num = (n: number): string => String(n);

// ---------------------------------------------------------------------------------------------
// WKT
// ---------------------------------------------------------------------------------------------

/** Z only when every position in the geometry has an altitude — WKT cannot mix 2D and 3D. */
function hasZ(geometry: Geometry): boolean {
  let all = true;
  let any = false;
  for (const part of flattenGeometry(geometry)) {
    const visit = (p: Position) => {
      if (p.length >= 3) any = true;
      else all = false;
    };
    if (part.type === 'Point') visit(part.coordinates);
    else if (part.type === 'MultiPoint' || part.type === 'LineString') part.coordinates.forEach(visit);
    else if (part.type === 'MultiLineString' || part.type === 'Polygon') part.coordinates.forEach((l) => l.forEach(visit));
    else part.coordinates.forEach((poly) => poly.forEach((ring) => ring.forEach(visit)));
  }
  return any && all;
}

function wktBody(geometry: Geometry, z: boolean): string {
  const pos = ([x = 0, y = 0, alt = 0]: Position) => (z ? `${num(x)} ${num(y)} ${num(alt)}` : `${num(x)} ${num(y)}`);
  const line = (positions: Position[]) => `(${positions.map(pos).join(', ')})`;
  const rings = (r: Position[][]) => `(${r.map(line).join(', ')})`;
  switch (geometry.type) {
    case 'Point':
      return `(${pos(geometry.coordinates)})`;
    case 'MultiPoint':
      return `(${geometry.coordinates.map((p) => `(${pos(p)})`).join(', ')})`;
    case 'LineString':
      return line(geometry.coordinates);
    case 'MultiLineString':
    case 'Polygon':
      return rings(geometry.coordinates);
    case 'MultiPolygon':
      return `(${geometry.coordinates.map(rings).join(', ')})`;
    case 'GeometryCollection':
      return geometry.geometries.length === 0 ? 'EMPTY' : `(${geometry.geometries.map((g) => geometryToWkt(g)).join(', ')})`;
  }
}

/** One geometry as WKT, e.g. `POLYGON ((0 0, 1 0, 1 1, 0 0))` or `POINT Z (1 2 3)`. */
export function geometryToWkt(geometry: Geometry): string {
  const z = geometry.type !== 'GeometryCollection' && hasZ(geometry);
  return `${geometry.type.toUpperCase()}${z ? ' Z' : ''} ${wktBody(geometry, z)}`;
}

export function writeWkt(collection: FeatureCollection): GeoWriteResult {
  const lines: string[] = [];
  let nulls = 0;
  for (const feature of collection.features) {
    if (feature.geometry) lines.push(geometryToWkt(feature.geometry));
    else nulls += 1;
  }
  const notes: string[] = [];
  if (collection.features.some((f) => Object.keys(f.properties ?? {}).length > 0)) {
    notes.push('WKT holds geometry only; feature properties are not included (choose CSV to keep them next to a WKT column).');
  }
  if (nulls > 0) notes.push(`${plural(nulls, 'feature')} without geometry left out.`);
  return { text: lines.join('\n'), notes };
}

// ---------------------------------------------------------------------------------------------
// XML helpers
// ---------------------------------------------------------------------------------------------

const xmlEscape = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const propertyText = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value) ?? '');

const nameOf = (feature: Feature): string | undefined => {
  const value = feature.properties?.name;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
};

// ---------------------------------------------------------------------------------------------
// KML
// ---------------------------------------------------------------------------------------------

const kmlCoords = (positions: Position[]): string => positions.map(([x = 0, y = 0, z]) => (z === undefined ? `${num(x)},${num(y)}` : `${num(x)},${num(y)},${num(z)}`)).join(' ');

function kmlGeometry(geometry: Geometry, indent: string): string {
  const i2 = `${indent}  `;
  const ring = (positions: Position[]) => `<LinearRing><coordinates>${kmlCoords(positions)}</coordinates></LinearRing>`;
  const polygon = (rings: Position[][]) => {
    const [outer, ...holes] = rings;
    return `${indent}<Polygon>\n${i2}<outerBoundaryIs>${ring(outer ?? [])}</outerBoundaryIs>\n${holes
      .map((h) => `${i2}<innerBoundaryIs>${ring(h)}</innerBoundaryIs>\n`)
      .join('')}${indent}</Polygon>`;
  };
  const multi = (parts: string[]) => `${indent}<MultiGeometry>\n${parts.join('\n')}\n${indent}</MultiGeometry>`;
  switch (geometry.type) {
    case 'Point':
      return `${indent}<Point><coordinates>${kmlCoords([geometry.coordinates])}</coordinates></Point>`;
    case 'LineString':
      return `${indent}<LineString><coordinates>${kmlCoords(geometry.coordinates)}</coordinates></LineString>`;
    case 'Polygon':
      return polygon(geometry.coordinates);
    case 'MultiPoint':
      return multi(geometry.coordinates.map((p) => kmlGeometry({ type: 'Point', coordinates: p }, i2)));
    case 'MultiLineString':
      return multi(geometry.coordinates.map((l) => kmlGeometry({ type: 'LineString', coordinates: l }, i2)));
    case 'MultiPolygon':
      return multi(geometry.coordinates.map((p) => kmlGeometry({ type: 'Polygon', coordinates: p }, i2)));
    case 'GeometryCollection':
      return multi(geometry.geometries.map((g) => kmlGeometry(g, i2)));
  }
}

export function writeKml(collection: FeatureCollection, documentName = 'Exported features'): GeoWriteResult {
  const placemarks = collection.features.map((feature) => {
    const lines = ['    <Placemark>'];
    const name = nameOf(feature);
    if (name !== undefined) lines.push(`      <name>${xmlEscape(name)}</name>`);
    const description = feature.properties?.description;
    if (typeof description === 'string') lines.push(`      <description>${xmlEscape(description)}</description>`);
    const extra = Object.entries(feature.properties ?? {}).filter(([key]) => key !== 'name' && key !== 'description');
    if (extra.length > 0) {
      lines.push('      <ExtendedData>');
      for (const [key, value] of extra) lines.push(`        <Data name="${xmlEscape(key)}"><value>${xmlEscape(propertyText(value))}</value></Data>`);
      lines.push('      </ExtendedData>');
    }
    if (feature.geometry) lines.push(kmlGeometry(feature.geometry, '      '));
    lines.push('    </Placemark>');
    return lines.join('\n');
  });
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${xmlEscape(documentName)}</name>
${placemarks.join('\n')}
  </Document>
</kml>`;
  return { text, notes: [] };
}

// ---------------------------------------------------------------------------------------------
// GPX
// ---------------------------------------------------------------------------------------------

const gpxPoint = (tag: string, [lon = 0, lat = 0, ele]: Position, inner = ''): string =>
  `<${tag} lat="${num(lat)}" lon="${num(lon)}">${ele === undefined ? '' : `<ele>${num(ele)}</ele>`}${inner}</${tag}>`;

function gpxMeta(feature: Feature): string {
  const parts: string[] = [];
  const name = nameOf(feature);
  if (name !== undefined) parts.push(`<name>${xmlEscape(name)}</name>`);
  const desc = feature.properties?.desc ?? feature.properties?.description;
  if (typeof desc === 'string') parts.push(`<desc>${xmlEscape(desc)}</desc>`);
  return parts.join('');
}

export function writeGpx(collection: FeatureCollection): GeoWriteResult {
  const waypoints: string[] = [];
  const tracks: string[] = [];
  let polygons = 0;
  let nulls = 0;
  for (const feature of collection.features) {
    if (!feature.geometry) {
      nulls += 1;
      continue;
    }
    const meta = gpxMeta(feature);
    const segments: Position[][] = [];
    for (const part of flattenGeometry(feature.geometry)) {
      if (part.type === 'Point') waypoints.push(`  ${gpxPoint('wpt', part.coordinates, meta)}`);
      else if (part.type === 'MultiPoint') part.coordinates.forEach((p) => waypoints.push(`  ${gpxPoint('wpt', p, meta)}`));
      else if (part.type === 'LineString') segments.push(part.coordinates);
      else if (part.type === 'MultiLineString') segments.push(...part.coordinates);
      else polygons += 1;
    }
    if (segments.length > 0) {
      const segs = segments.map((seg) => `    <trkseg>\n${seg.map((p) => `      ${gpxPoint('trkpt', p)}`).join('\n')}\n    </trkseg>`).join('\n');
      tracks.push(`  <trk>${meta ? `\n    ${meta}` : ''}\n${segs}\n  </trk>`);
    }
  }
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="DevMicroTools GeoJSON Viewer" xmlns="http://www.topografix.com/GPX/1/1">
${[...waypoints, ...tracks].join('\n')}
</gpx>`;
  const notes: string[] = [];
  if (polygons > 0) notes.push(`GPX has no polygons: ${plural(polygons, 'polygon')} left out. Choose KML to keep them.`);
  if (nulls > 0) notes.push(`${plural(nulls, 'feature')} without geometry left out.`);
  if (collection.features.some((f) => Object.keys(f.properties ?? {}).some((k) => !['name', 'desc', 'description'].includes(k)))) {
    notes.push('GPX keeps only each feature’s name and description; other properties are not included.');
  }
  return { text, notes };
}

// ---------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------

const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : propertyText(value);
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * One row per feature. All-point data gets `longitude,latitude` columns (what spreadsheets and
 * most importers expect); anything else gets a single `wkt` column. Properties follow, in
 * first-seen order across all features.
 */
export function writeCsv(collection: FeatureCollection): GeoWriteResult {
  const located = collection.features.filter((f) => f.geometry);
  const pointsOnly = located.length > 0 && located.every((f) => f.geometry?.type === 'Point');
  const keys: string[] = [];
  for (const feature of collection.features) for (const key of Object.keys(feature.properties ?? {})) if (!keys.includes(key)) keys.push(key);
  const geometryHeader = pointsOnly ? ['longitude', 'latitude'] : ['wkt'];
  const header = [...geometryHeader, ...keys.filter((k) => !geometryHeader.includes(k))];
  const rows = collection.features.map((feature) => {
    const g = feature.geometry;
    const geometryCells = pointsOnly
      ? g?.type === 'Point'
        ? [num(g.coordinates[0] ?? 0), num(g.coordinates[1] ?? 0)]
        : ['', '']
      : [g ? csvCell(geometryToWkt(g)) : ''];
    const props = header.slice(geometryHeader.length).map((key) => csvCell(feature.properties?.[key]));
    return [...geometryCells, ...props].join(',');
  });
  return { text: [header.map(csvCell).join(','), ...rows].join('\n'), notes: [] };
}

// ---------------------------------------------------------------------------------------------
// Encoded polyline
// ---------------------------------------------------------------------------------------------

function encodeValue(value: number): string {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let out = '';
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  return out + String.fromCharCode(v + 63);
}

/** Google's polyline algorithm. Positions are [lon, lat]; the encoding is lat-first. */
export function encodePolyline(positions: Position[], precision: 5 | 6 = 5): string {
  const factor = 10 ** precision;
  let prevLat = 0;
  let prevLon = 0;
  let out = '';
  for (const [lon = 0, lat = 0] of positions) {
    const la = Math.round(lat * factor);
    const lo = Math.round(lon * factor);
    out += encodeValue(la - prevLat) + encodeValue(lo - prevLon);
    prevLat = la;
    prevLon = lo;
  }
  return out;
}

/** One polyline per line (and per point), one per text line. Polygons have no polyline form. */
export function writePolyline(collection: FeatureCollection): GeoWriteResult {
  const lines: string[] = [];
  let polygons = 0;
  for (const feature of collection.features) {
    if (!feature.geometry) continue;
    for (const part of flattenGeometry(feature.geometry)) {
      if (part.type === 'LineString') lines.push(encodePolyline(part.coordinates));
      else if (part.type === 'MultiLineString') part.coordinates.forEach((l) => lines.push(encodePolyline(l)));
      else if (part.type === 'Point') lines.push(encodePolyline([part.coordinates]));
      else if (part.type === 'MultiPoint') lines.push(encodePolyline(part.coordinates));
      else polygons += 1;
    }
  }
  const notes = ['An encoded polyline holds coordinates only (precision 5, ~1 m), one line per row; properties and altitude are not included.'];
  if (polygons > 0) notes.push(`${plural(polygons, 'polygon')} left out — a polyline cannot describe an area.`);
  return { text: lines.join('\n'), notes };
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

export function writeGeoOutput(collection: FeatureCollection, format: GeoOutputFormat): GeoWriteResult {
  switch (format) {
    case 'geojson':
      return { text: writeGeoJson(collection), notes: [] };
    case 'kml':
      return writeKml(collection);
    case 'gpx':
      return writeGpx(collection);
    case 'wkt':
      return writeWkt(collection);
    case 'csv':
      return writeCsv(collection);
    case 'polyline':
      return writePolyline(collection);
  }
}
