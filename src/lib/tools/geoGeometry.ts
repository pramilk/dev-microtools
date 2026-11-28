/**
 * GeoJSON (RFC 7946) data model and the geometry maths every geo tool shares: bounding boxes,
 * ring orientation, geodesic length and area, and the coordinate transforms (swap axes, repair
 * rings, round). Pure functions over plain objects — no DOM, no parsing, no rendering.
 */

/** `[longitude, latitude]` or `[longitude, latitude, altitude]`, in WGS 84 degrees. */
export type Position = number[];

export type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
  | { type: 'GeometryCollection'; geometries: Geometry[] };

export type GeometryType = Geometry['type'];

export const GEOMETRY_TYPES: readonly GeometryType[] = [
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
  'GeometryCollection',
];

export type Properties = Record<string, unknown> | null;

export interface Feature {
  type: 'Feature';
  id?: string | number;
  geometry: Geometry | null;
  properties: Properties;
  /** Members other than type/id/geometry/properties/bbox, kept so output does not lose them. */
  foreign?: Record<string, unknown>;
}

export interface FeatureCollection {
  type: 'FeatureCollection';
  features: Feature[];
  foreign?: Record<string, unknown>;
}

/** `[west, south, east, north]`. */
export type BBox = [number, number, number, number];

/** Mean Earth radius (IUGG), the value turf and most web tooling use. */
export const EARTH_RADIUS_M = 6_371_008.8;

const toRad = (deg: number): number => (deg * Math.PI) / 180;

// ---------------------------------------------------------------------------------------------
// Traversal
// ---------------------------------------------------------------------------------------------

/** Calls `visit` for every position in a geometry, in document order. */
export function forEachPosition(geometry: Geometry, visit: (position: Position) => void): void {
  switch (geometry.type) {
    case 'Point':
      visit(geometry.coordinates);
      return;
    case 'MultiPoint':
    case 'LineString':
      geometry.coordinates.forEach(visit);
      return;
    case 'MultiLineString':
    case 'Polygon':
      for (const line of geometry.coordinates) line.forEach(visit);
      return;
    case 'MultiPolygon':
      for (const polygon of geometry.coordinates) for (const ring of polygon) ring.forEach(visit);
      return;
    case 'GeometryCollection':
      for (const child of geometry.geometries) forEachPosition(child, visit);
  }
}

export function countPositions(geometry: Geometry | null): number {
  if (!geometry) return 0;
  let count = 0;
  forEachPosition(geometry, () => {
    count += 1;
  });
  return count;
}

/** The non-collection geometries inside `geometry` (itself, unless it is a GeometryCollection). */
export function flattenGeometry(geometry: Geometry): Exclude<Geometry, { type: 'GeometryCollection' }>[] {
  if (geometry.type !== 'GeometryCollection') return [geometry];
  return geometry.geometries.flatMap(flattenGeometry);
}

// ---------------------------------------------------------------------------------------------
// Bounding box
// ---------------------------------------------------------------------------------------------

export function geometryBbox(geometry: Geometry | null): BBox | null {
  if (!geometry) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  forEachPosition(geometry, ([lon = NaN, lat = NaN]) => {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  });
  return west === Infinity ? null : [west, south, east, north];
}

export function mergeBbox(a: BBox | null, b: BBox | null): BBox | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

export function collectionBbox(collection: FeatureCollection): BBox | null {
  let box: BBox | null = null;
  for (const feature of collection.features) box = mergeBbox(box, geometryBbox(feature.geometry));
  return box;
}

// ---------------------------------------------------------------------------------------------
// Rings
// ---------------------------------------------------------------------------------------------

export const samePosition = (a: Position | undefined, b: Position | undefined): boolean =>
  a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1];

export const isRingClosed = (ring: Position[]): boolean => ring.length > 1 && samePosition(ring[0], ring[ring.length - 1]);

/**
 * Planar signed area (shoelace) in square degrees: positive when the ring runs
 * counter-clockwise with longitude as x and latitude as y — the orientation RFC 7946 §3.1.6
 * asks of an exterior ring.
 */
export function ringSignedArea(ring: Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1 = 0, y1 = 0] = ring[i] ?? [];
    const [x2 = 0, y2 = 0] = ring[(i + 1) % ring.length] ?? [];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/** True when the ring is counter-clockwise. A degenerate (zero-area) ring counts as either. */
export const isCounterClockwise = (ring: Position[]): boolean => ringSignedArea(ring) >= 0;

// ---------------------------------------------------------------------------------------------
// Geodesic measures (spherical Earth — within ~0.5% of the ellipsoid, which is plenty here)
// ---------------------------------------------------------------------------------------------

/** Great-circle (haversine) distance in metres. */
export function haversineDistance(a: Position, b: Position): number {
  const [lon1 = 0, lat1 = 0] = a;
  const [lon2 = 0, lat2 = 0] = b;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineLength(line: Position[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i += 1) {
    const prev = line[i - 1];
    const curr = line[i];
    if (prev && curr) total += haversineDistance(prev, curr);
  }
  return total;
}

/**
 * Area enclosed by a ring on the sphere, in square metres (always positive). The spherical
 * excess formula from Chamberlain & Duquette, "Some Algorithms for Polygons on a Sphere"
 * (JPL, 2007) — the same one turf and OpenLayers use.
 */
export function ringArea(ring: Position[]): number {
  const n = ring.length;
  if (n < 3) return 0;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const [lonA = 0] = ring[i] ?? [];
    const [, latB = 0] = ring[(i + 1) % n] ?? [];
    const [lonC = 0] = ring[(i + 2) % n] ?? [];
    total += (toRad(lonC) - toRad(lonA)) * Math.sin(toRad(latB));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

const polygonArea = (rings: Position[][]): number => {
  const [exterior, ...holes] = rings;
  if (!exterior) return 0;
  return Math.max(0, ringArea(exterior) - holes.reduce((sum, hole) => sum + ringArea(hole), 0));
};

/** Total length in metres of the line parts of a geometry (polygons are not included). */
export function geometryLength(geometry: Geometry | null): number {
  if (!geometry) return 0;
  let total = 0;
  for (const part of flattenGeometry(geometry)) {
    if (part.type === 'LineString') total += lineLength(part.coordinates);
    else if (part.type === 'MultiLineString') for (const line of part.coordinates) total += lineLength(line);
  }
  return total;
}

/** Total area in square metres of the polygon parts of a geometry, holes subtracted. */
export function geometryArea(geometry: Geometry | null): number {
  if (!geometry) return 0;
  let total = 0;
  for (const part of flattenGeometry(geometry)) {
    if (part.type === 'Polygon') total += polygonArea(part.coordinates);
    else if (part.type === 'MultiPolygon') for (const polygon of part.coordinates) total += polygonArea(polygon);
  }
  return total;
}

// ---------------------------------------------------------------------------------------------
// Transforms — each returns a new geometry and never mutates its input
// ---------------------------------------------------------------------------------------------

/** Rebuilds a geometry with every position passed through `fn`. */
export function mapPositions(geometry: Geometry, fn: (position: Position) => Position): Geometry {
  switch (geometry.type) {
    case 'Point':
      return { type: 'Point', coordinates: fn(geometry.coordinates) };
    case 'MultiPoint':
      return { type: 'MultiPoint', coordinates: geometry.coordinates.map(fn) };
    case 'LineString':
      return { type: 'LineString', coordinates: geometry.coordinates.map(fn) };
    case 'MultiLineString':
      return { type: 'MultiLineString', coordinates: geometry.coordinates.map((line) => line.map(fn)) };
    case 'Polygon':
      return { type: 'Polygon', coordinates: geometry.coordinates.map((ring) => ring.map(fn)) };
    case 'MultiPolygon':
      return { type: 'MultiPolygon', coordinates: geometry.coordinates.map((p) => p.map((ring) => ring.map(fn))) };
    case 'GeometryCollection':
      return { type: 'GeometryCollection', geometries: geometry.geometries.map((g) => mapPositions(g, fn)) };
  }
}

/** Swaps the first two values of every position — fixes `[lat, lon]` data. */
export const swapAxes = (geometry: Geometry): Geometry =>
  mapPositions(geometry, ([a = 0, b = 0, ...rest]) => [b, a, ...rest]);

/** Rounds every coordinate to `decimals` places (6 is ~10 cm, RFC 7946's suggestion). */
export function roundPositions(geometry: Geometry, decimals: number): Geometry {
  const factor = 10 ** decimals;
  return mapPositions(geometry, (position) => position.map((value) => Math.round(value * factor) / factor));
}

const dedupe = (positions: Position[]): Position[] =>
  positions.filter((position, i) => i === 0 || !samePosition(position, positions[i - 1]));

/** Closes, de-duplicates and orients one ring; null when too few distinct points remain. */
function repairRing(ring: Position[], exterior: boolean): Position[] | null {
  let fixed = dedupe(ring);
  if (fixed.length > 1 && samePosition(fixed[0], fixed[fixed.length - 1])) fixed = fixed.slice(0, -1);
  // A ring needs three distinct corners before it closes back on the first.
  if (fixed.length < 3) return null;
  const first = fixed[0];
  if (!first) return null;
  fixed = [...fixed, first];
  if (isCounterClockwise(fixed) !== exterior) fixed = fixed.slice().reverse();
  return fixed;
}

function repairPolygon(rings: Position[][]): Position[][] | null {
  const [exterior, ...holes] = rings;
  if (!exterior) return null;
  const outer = repairRing(exterior, true);
  if (!outer) return null;
  const inner = holes.map((hole) => repairRing(hole, false)).filter((hole): hole is Position[] => hole !== null);
  return [outer, ...inner];
}

/**
 * Makes a geometry RFC 7946-clean where that can be done without guessing: closes open rings,
 * drops repeated consecutive points, orients exterior rings counter-clockwise and holes
 * clockwise, and drops parts too degenerate to keep (a two-point "polygon", a one-point line).
 * Returns null when nothing drawable is left.
 */
export function repairGeometry(geometry: Geometry): Geometry | null {
  switch (geometry.type) {
    case 'Point':
    case 'MultiPoint':
      return geometry;
    case 'LineString': {
      const line = dedupe(geometry.coordinates);
      return line.length >= 2 ? { type: 'LineString', coordinates: line } : null;
    }
    case 'MultiLineString': {
      const lines = geometry.coordinates.map(dedupe).filter((line) => line.length >= 2);
      return lines.length > 0 ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    case 'Polygon': {
      const polygon = repairPolygon(geometry.coordinates);
      return polygon ? { type: 'Polygon', coordinates: polygon } : null;
    }
    case 'MultiPolygon': {
      const polygons = geometry.coordinates.map(repairPolygon).filter((p): p is Position[][] => p !== null);
      return polygons.length > 0 ? { type: 'MultiPolygon', coordinates: polygons } : null;
    }
    case 'GeometryCollection': {
      const parts = geometry.geometries.map(repairGeometry).filter((g): g is Geometry => g !== null);
      return parts.length > 0 ? { type: 'GeometryCollection', geometries: parts } : null;
    }
  }
}

export interface TransformOptions {
  /** Swap the first two values of every position (for `[lat, lon]` data). */
  swap: boolean;
  /** Close rings, drop duplicate points, and fix winding to RFC 7946. */
  repair: boolean;
  /** Round coordinates to this many decimal places, or null to keep them as they are. */
  decimals: number | null;
}

export const DEFAULT_TRANSFORM: TransformOptions = { swap: false, repair: false, decimals: null };

/** Applies the chosen transforms to every feature, in the order swap → repair → round. */
export function transformCollection(collection: FeatureCollection, options: TransformOptions): FeatureCollection {
  if (!options.swap && !options.repair && options.decimals === null) return collection;
  return {
    ...collection,
    features: collection.features.map((feature) => {
      let geometry = feature.geometry;
      if (geometry && options.swap) geometry = swapAxes(geometry);
      if (geometry && options.repair) geometry = repairGeometry(geometry);
      if (geometry && options.decimals !== null) geometry = roundPositions(geometry, options.decimals);
      return { ...feature, geometry };
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------------------------

export interface CollectionSummary {
  featureCount: number;
  /** Features with a null geometry ("unlocated" features). */
  nullGeometryCount: number;
  typeCounts: Partial<Record<GeometryType, number>>;
  positionCount: number;
  bbox: BBox | null;
  /** Metres, line parts only. */
  totalLength: number;
  /** Square metres, polygon parts only. */
  totalArea: number;
}

export function summarizeCollection(collection: FeatureCollection): CollectionSummary {
  const typeCounts: Partial<Record<GeometryType, number>> = {};
  let nullGeometryCount = 0;
  let positionCount = 0;
  let totalLength = 0;
  let totalArea = 0;
  for (const feature of collection.features) {
    const { geometry } = feature;
    if (!geometry) {
      nullGeometryCount += 1;
      continue;
    }
    typeCounts[geometry.type] = (typeCounts[geometry.type] ?? 0) + 1;
    positionCount += countPositions(geometry);
    totalLength += geometryLength(geometry);
    totalArea += geometryArea(geometry);
  }
  return {
    featureCount: collection.features.length,
    nullGeometryCount,
    typeCounts,
    positionCount,
    bbox: collectionBbox(collection),
    totalLength,
    totalArea,
  };
}

/** "1.2 km", "850 m". */
export function formatLength(metres: number): string {
  if (metres >= 1000) return `${(metres / 1000).toLocaleString('en-US', { maximumFractionDigits: metres >= 100_000 ? 0 : 2 })} km`;
  return `${metres.toLocaleString('en-US', { maximumFractionDigits: 1 })} m`;
}

/** "1,234 km²", "5.2 ha", "120 m²". */
export function formatArea(squareMetres: number): string {
  if (squareMetres >= 1_000_000) {
    return `${(squareMetres / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: squareMetres >= 100_000_000 ? 0 : 2 })} km²`;
  }
  if (squareMetres >= 10_000) return `${(squareMetres / 10_000).toLocaleString('en-US', { maximumFractionDigits: 2 })} ha`;
  return `${squareMetres.toLocaleString('en-US', { maximumFractionDigits: 1 })} m²`;
}
