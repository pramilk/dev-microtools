import { type ToolResult, ok, err, messageFrom } from './result';
import {
  type BBox,
  type Feature,
  type FeatureCollection,
  type Geometry,
  type GeometryType,
  type Position,
  GEOMETRY_TYPES,
  countPositions,
  geometryBbox,
} from './geoGeometry';
import type { GeoIssue } from './geoValidate';

/**
 * GeoJSON reader and writer. The reader is deliberately lenient about the *shape* it is
 * handed — a bare geometry, a lone Feature, an array of features, or newline-delimited
 * GeoJSON all load — but strict about reporting: anything that is not RFC 7946 becomes a
 * finding, so "it drew" never hides "it is wrong".
 */

export interface GeoReadResult {
  collection: FeatureCollection;
  /** Reader-level findings (structure); geometric checks are run separately. */
  issues: GeoIssue[];
  /** Where each feature's geometry sits in the input, for geometric findings. */
  geometryPaths: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isGeometryType = (value: unknown): value is GeometryType =>
  typeof value === 'string' && (GEOMETRY_TYPES as readonly string[]).includes(value);

const EXPECTED_SHAPE: Record<Exclude<GeometryType, 'GeometryCollection'>, string> = {
  Point: '[lon, lat]',
  MultiPoint: '[[lon, lat], …]',
  LineString: '[[lon, lat], [lon, lat], …]',
  MultiLineString: '[[[lon, lat], …], …] — an array of lines',
  Polygon: '[[[lon, lat], …]] — an array of rings',
  MultiPolygon: '[[[[lon, lat], …]], …] — an array of polygons',
};

const readPosition = (value: unknown): Position | null => {
  if (!Array.isArray(value) || value.length < 2) return null;
  for (const n of value) if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return value as number[];
};

const readList = <T>(value: unknown, item: (v: unknown) => T | null): T[] | null => {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const v of value) {
    const read = item(v);
    if (read === null) return null;
    out.push(read);
  }
  return out;
};

const readLine = (v: unknown) => readList(v, readPosition);
const readRings = (v: unknown) => readList(v, readLine);

function readGeometry(value: unknown, path: string, issues: GeoIssue[], depth = 0): Geometry | null {
  if (!isObject(value)) {
    issues.push({ severity: 'error', code: 'unknown-type', path, message: 'A geometry must be an object with a "type" member, or null.' });
    return null;
  }
  const { type } = value;
  if (!isGeometryType(type)) {
    const hint = typeof type === 'string' && GEOMETRY_TYPES.some((t) => t.toLowerCase() === type.toLowerCase())
      ? ` Types are case-sensitive — did you mean "${GEOMETRY_TYPES.find((t) => t.toLowerCase() === type.toLowerCase())}"?`
      : '';
    issues.push({
      severity: 'error',
      code: 'unknown-type',
      path,
      message: `"${String(type)}" is not a GeoJSON geometry type. Expected one of ${GEOMETRY_TYPES.join(', ')}.${hint}`,
    });
    return null;
  }

  if (type === 'GeometryCollection') {
    if (!Array.isArray(value.geometries)) {
      issues.push({ severity: 'error', code: 'bad-coordinates', path, message: 'A GeometryCollection needs a "geometries" array.' });
      return null;
    }
    if (depth > 0) {
      issues.push({ severity: 'warning', code: 'nested-collection', path, message: 'Nested GeometryCollections are allowed but RFC 7946 says to avoid them; flatten them for better compatibility.' });
    }
    const geometries = value.geometries
      .map((child, i) => readGeometry(child, `${path}.geometries[${i}]`, issues, depth + 1))
      .filter((g): g is Geometry => g !== null);
    return { type, geometries };
  }

  const coordinates = value.coordinates;
  let geometry: Geometry | null = null;
  switch (type) {
    case 'Point': {
      const c = readPosition(coordinates);
      if (c) geometry = { type, coordinates: c };
      break;
    }
    case 'MultiPoint':
    case 'LineString': {
      const c = readLine(coordinates);
      if (c) geometry = { type, coordinates: c };
      break;
    }
    case 'MultiLineString':
    case 'Polygon': {
      const c = readRings(coordinates);
      if (c) geometry = { type, coordinates: c };
      break;
    }
    case 'MultiPolygon': {
      const c = readList(coordinates, readRings);
      if (c) geometry = { type, coordinates: c };
      break;
    }
  }
  if (!geometry) {
    issues.push({
      severity: 'error',
      code: 'bad-coordinates',
      path,
      message:
        coordinates === undefined
          ? `This ${type} has no "coordinates" member.`
          : `This ${type}'s coordinates are not shaped like ${EXPECTED_SHAPE[type]}, or contain something other than finite numbers (strings such as "12.5" are not allowed).`,
    });
    return null;
  }
  if (type !== 'Point' && countPositions(geometry) === 0) {
    issues.push({ severity: 'warning', code: 'bad-coordinates', path, message: `This ${type} has an empty coordinates array, so it is treated as a null geometry.` });
    return null;
  }
  checkBbox(value, geometry, path, issues);
  return geometry;
}

function checkBbox(value: Record<string, unknown>, geometry: Geometry | null, path: string, issues: GeoIssue[]): void {
  if (!('bbox' in value)) return;
  const { bbox } = value;
  if (!Array.isArray(bbox) || (bbox.length !== 4 && bbox.length !== 6) || !bbox.every((n) => typeof n === 'number')) {
    issues.push({ severity: 'warning', code: 'bbox-mismatch', path, message: '"bbox" must be an array of 4 numbers [west, south, east, north] (or 6 with altitudes).' });
    return;
  }
  const actual = geometryBbox(geometry);
  if (!actual) return;
  const nums = bbox as number[];
  const half = nums.length / 2;
  const declared: BBox = [nums[0] ?? 0, nums[1] ?? 0, nums[half] ?? 0, nums[half + 1] ?? 0];
  const EPS = 1e-9;
  // A west > east bbox legitimately spans the antimeridian; only check the ordinary case.
  if (declared[0] > declared[2]) return;
  if (actual[0] < declared[0] - EPS || actual[1] < declared[1] - EPS || actual[2] > declared[2] + EPS || actual[3] > declared[3] + EPS) {
    issues.push({
      severity: 'warning',
      code: 'bbox-mismatch',
      path,
      message: `The declared bbox [${declared.join(', ')}] does not contain the geometry, which spans [${actual.join(', ')}]. It is probably stale; the output drops it.`,
    });
  }
}

const RESERVED_FEATURE_KEYS = new Set(['type', 'id', 'geometry', 'properties', 'bbox']);
const RESERVED_COLLECTION_KEYS = new Set(['type', 'features', 'bbox', 'crs']);

const foreignMembers = (value: Record<string, unknown>, reserved: Set<string>): Record<string, unknown> | undefined => {
  const entries = Object.entries(value).filter(([key]) => !reserved.has(key));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

function readFeature(value: Record<string, unknown>, path: string, issues: GeoIssue[]): Feature {
  const feature: Feature = { type: 'Feature', geometry: null, properties: null };

  if (!('geometry' in value)) {
    issues.push({ severity: 'error', code: 'missing-geometry', path, message: 'A Feature must have a "geometry" member (null is allowed for a feature with no location).' });
  } else if (value.geometry !== null) {
    feature.geometry = readGeometry(value.geometry, `${path}.geometry`, issues);
  }

  if (!('properties' in value)) {
    issues.push({ severity: 'warning', code: 'missing-properties', path, message: 'A Feature must have a "properties" member — use "properties": null if it has none. Some libraries reject features without it.' });
  } else if (isObject(value.properties)) {
    feature.properties = value.properties;
  } else if (value.properties !== null) {
    issues.push({ severity: 'warning', code: 'missing-properties', path, message: '"properties" must be an object or null; this value was ignored.' });
  }

  if ('id' in value) {
    if (typeof value.id === 'string' || typeof value.id === 'number') feature.id = value.id;
    else issues.push({ severity: 'warning', code: 'bad-id', path, message: 'A Feature "id" must be a string or a number; this one was dropped.' });
  }

  checkBbox(value, feature.geometry, path, issues);
  const foreign = foreignMembers(value, RESERVED_FEATURE_KEYS);
  if (foreign) feature.foreign = foreign;
  return feature;
}

/** Turns one parsed JSON value into features, recording where each geometry came from. */
function collect(value: unknown, path: string, out: GeoReadResult): boolean {
  if (!isObject(value)) return false;
  if (value.type === 'Feature') {
    out.collection.features.push(readFeature(value, path, out.issues));
    out.geometryPaths.push(`${path}.geometry`);
    return true;
  }
  if (isGeometryType(value.type)) {
    const geometry = readGeometry(value, path, out.issues);
    out.collection.features.push({ type: 'Feature', geometry, properties: null });
    out.geometryPaths.push(path);
    return true;
  }
  return false;
}

const notGeoJson = (value: unknown): string => {
  if (isObject(value) && typeof value.type === 'string') {
    return `"type": "${value.type}" is not a GeoJSON type. The top level must be a FeatureCollection, a Feature, or a geometry (Point, LineString, Polygon, …).`;
  }
  return 'This is valid JSON but not GeoJSON: the top level needs a "type" of FeatureCollection, Feature, or a geometry type such as Point or Polygon.';
};

function readValue(value: unknown): ToolResult<GeoReadResult> {
  const out: GeoReadResult = { collection: { type: 'FeatureCollection', features: [] }, issues: [], geometryPaths: [] };

  if (Array.isArray(value)) {
    out.issues.push({
      severity: 'warning',
      code: 'top-level-array',
      path: '',
      message: 'The top level is a plain array. It was read as a list of features, but valid GeoJSON wraps them in {"type": "FeatureCollection", "features": [...]}.',
    });
    value.forEach((item, i) => {
      if (!collect(item, `[${i}]`, out)) {
        out.issues.push({ severity: 'error', code: 'not-geojson', path: `[${i}]`, message: 'This array item is not a Feature or a geometry, so it was skipped.' });
      }
    });
    if (out.collection.features.length === 0) return err('This JSON array contains no GeoJSON features or geometries.');
    return ok(out);
  }

  if (isObject(value) && value.type === 'FeatureCollection') {
    if (!Array.isArray(value.features)) return err('This FeatureCollection has no "features" array.');
    if ('crs' in value) {
      out.issues.push({
        severity: 'warning',
        code: 'crs-member',
        path: 'crs',
        message: 'The "crs" member was removed in RFC 7946: GeoJSON coordinates are always WGS 84 longitude/latitude. If this file really uses another CRS, its coordinates need reprojecting; if it says EPSG:4326 / CRS84, the member is harmless but can be dropped.',
      });
    }
    value.features.forEach((item, i) => {
      const path = `features[${i}]`;
      if (isObject(item) && item.type === 'Feature') {
        out.collection.features.push(readFeature(item, path, out.issues));
        out.geometryPaths.push(`${path}.geometry`);
      } else {
        out.issues.push({ severity: 'error', code: 'not-geojson', path, message: 'Every item in "features" must be an object with "type": "Feature"; this one was skipped.' });
      }
    });
    const foreign = foreignMembers(value, RESERVED_COLLECTION_KEYS);
    if (foreign) out.collection.foreign = foreign;
    return ok(out);
  }

  if (isObject(value) && 'crs' in value) {
    out.issues.push({ severity: 'warning', code: 'crs-member', path: 'crs', message: 'The "crs" member was removed in RFC 7946: GeoJSON coordinates are always WGS 84 longitude/latitude.' });
  }
  if (collect(value, isObject(value) && value.type === 'Feature' ? 'feature' : 'geometry', out)) return ok(out);
  return err(notGeoJson(value));
}

/**
 * GeoJSON Text Sequences (RFC 8142) and newline-delimited GeoJSON: one Feature per line,
 * optionally prefixed by the ASCII record separator. Tried only after a whole-text parse fails.
 */
function readSequence(text: string): GeoReadResult | null {
  const lines = text.split(/\r?\n|\x1e/).map((line) => line.trim()).filter((line) => line !== '');
  if (lines.length < 2) return null;
  const out: GeoReadResult = { collection: { type: 'FeatureCollection', features: [] }, issues: [], geometryPaths: [] };
  for (const [i, line] of lines.entries()) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return null; // not a sequence after all — report the whole-text parse error instead
    }
    if (!collect(value, `line ${i + 1}`, out)) return null;
  }
  return out;
}

/** Parses GeoJSON text into the shared model plus structural findings. */
export function readGeoJson(text: string): ToolResult<GeoReadResult> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const sequence = readSequence(text);
    if (sequence) return ok(sequence);
    return err(`This is not valid JSON: ${messageFrom(error, 'the parser could not read it.')}`);
  }
  return readValue(value);
}

// ---------------------------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------------------------

const COMPACT_KEYS = new Set(['coordinates', 'bbox']);

/**
 * Pretty-prints JSON with an indent, except that coordinate arrays stay on one line — plain
 * `JSON.stringify(value, null, 2)` puts every number of every position on its own line,
 * which turns a 200-point polygon into 1,000 lines.
 */
function prettyGeoJson(value: unknown, indent: string, depth = 0): string {
  const pad = indent.repeat(depth + 1);
  const close = indent.repeat(depth);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => pad + prettyGeoJson(item, indent, depth + 1)).join(',\n')}\n${close}]`;
  }
  if (isObject(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const body = entries
      .map(([key, v]) => `${pad}${JSON.stringify(key)}: ${COMPACT_KEYS.has(key) ? JSON.stringify(v) : prettyGeoJson(v, indent, depth + 1)}`)
      .join(',\n');
    return `{\n${body}\n${close}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const featureToJson = (feature: Feature): Record<string, unknown> => ({
  type: 'Feature',
  ...(feature.id !== undefined ? { id: feature.id } : {}),
  ...(feature.foreign ?? {}),
  properties: feature.properties,
  geometry: feature.geometry,
});

/** Serialises a collection as GeoJSON text. `indent` of 0 writes it minified. */
export function writeGeoJson(collection: FeatureCollection, indent: 0 | 2 | 4 = 2): string {
  const value = { type: 'FeatureCollection', ...(collection.foreign ?? {}), features: collection.features.map(featureToJson) };
  return indent === 0 ? JSON.stringify(value) : prettyGeoJson(value, ' '.repeat(indent));
}
