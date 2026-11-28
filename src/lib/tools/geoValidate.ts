import {
  type FeatureCollection,
  type Geometry,
  type Position,
  flattenGeometry,
  isCounterClockwise,
  isRingClosed,
} from './geoGeometry';

/**
 * Geometric checks against RFC 7946, run on the parsed model — so they apply equally to
 * GeoJSON, KML, GPX, WKT or CSV input. Structural problems in raw GeoJSON (a missing
 * `properties` member, an unknown `type`) are reported by the GeoJSON reader instead, since
 * only that format has them.
 *
 * Problems are aggregated per geometry (and, for the dataset-wide hints, per dataset), so a
 * file with 40,000 out-of-range points produces a handful of readable findings, not 40,000.
 */

export type GeoIssueSeverity = 'error' | 'warning';

export type GeoIssueCode =
  // Reader-level (GeoJSON structure, format-specific input problems)
  | 'not-geojson'
  | 'unknown-type'
  | 'bad-coordinates'
  | 'missing-properties'
  | 'missing-geometry'
  | 'bad-id'
  | 'crs-member'
  | 'bbox-mismatch'
  | 'nested-collection'
  | 'top-level-array'
  | 'input-skipped'
  // Geometric
  | 'out-of-range'
  | 'swapped-axes'
  | 'projected-coordinates'
  | 'too-few-positions'
  | 'ring-not-closed'
  | 'winding'
  | 'extra-dimensions'
  | 'antimeridian';

export interface GeoIssue {
  severity: GeoIssueSeverity;
  code: GeoIssueCode;
  /** Where in the input, e.g. `features[3].geometry`. Empty for dataset-wide findings. */
  path: string;
  message: string;
}

/** True when the issue can be corrected by the viewer's "Repair geometry" option. */
export const REPAIRABLE_CODES: ReadonlySet<GeoIssueCode> = new Set(['ring-not-closed', 'winding']);

const inRange = ([lon = NaN, lat = NaN]: Position): boolean => Math.abs(lon) <= 180 && Math.abs(lat) <= 90;
const inRangeSwapped = ([lon = NaN, lat = NaN]: Position): boolean => Math.abs(lat) <= 180 && Math.abs(lon) <= 90;
/** Beyond any plausible degree value — metres or feet from a projected CRS. */
const looksProjected = ([lon = 0, lat = 0]: Position): boolean => Math.abs(lon) > 1000 || Math.abs(lat) > 1000;

const formatPosition = (position: Position): string => `[${position.slice(0, 3).join(', ')}]`;

const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

interface Tally {
  outOfRange: number;
  swappable: number;
  projected: number;
  firstBad: Position | null;
}

/** Checks one non-collection geometry and appends findings for it. */
function checkPart(part: Exclude<Geometry, { type: 'GeometryCollection' }>, path: string, issues: GeoIssue[], tally: Tally): void {
  let outOfRange = 0;
  let extraDims = 0;
  let firstBad: Position | null = null;
  const visit = (position: Position) => {
    if (position.length > 3) extraDims += 1;
    if (!inRange(position)) {
      outOfRange += 1;
      firstBad ??= position;
      if (inRangeSwapped(position)) tally.swappable += 1;
      if (looksProjected(position)) tally.projected += 1;
    }
  };

  const lines: Position[][] = [];
  const rings: { ring: Position[]; exterior: boolean; label: string }[] = [];
  switch (part.type) {
    case 'Point':
      visit(part.coordinates);
      break;
    case 'MultiPoint':
      part.coordinates.forEach(visit);
      break;
    case 'LineString':
      lines.push(part.coordinates);
      break;
    case 'MultiLineString':
      lines.push(...part.coordinates);
      break;
    case 'Polygon':
      part.coordinates.forEach((ring, i) => rings.push({ ring, exterior: i === 0, label: `ring ${i}` }));
      break;
    case 'MultiPolygon':
      part.coordinates.forEach((polygon, p) =>
        polygon.forEach((ring, i) => rings.push({ ring, exterior: i === 0, label: `polygon ${p}, ring ${i}` }))
      );
      break;
  }

  let shortLines = 0;
  let crossesAntimeridian = false;
  const scanLine = (line: Position[]) => {
    line.forEach(visit);
    for (let i = 1; i < line.length && !crossesAntimeridian; i += 1) {
      const [a = 0] = line[i - 1] ?? [];
      const [b = 0] = line[i] ?? [];
      if (Math.abs(b - a) > 180) crossesAntimeridian = true;
    }
  };
  for (const line of lines) {
    scanLine(line);
    if (line.length < 2) shortLines += 1;
  }

  const unclosed: string[] = [];
  const tooShort: string[] = [];
  const badWinding: string[] = [];
  for (const { ring, exterior, label } of rings) {
    scanLine(ring);
    const closed = isRingClosed(ring);
    if (!closed) unclosed.push(label);
    if (ring.length < (closed ? 4 : 3)) tooShort.push(label);
    else if (isCounterClockwise(ring) !== exterior) badWinding.push(label);
  }

  if (outOfRange > 0 && firstBad) {
    tally.outOfRange += outOfRange;
    tally.firstBad ??= firstBad;
    issues.push({
      severity: 'error',
      code: 'out-of-range',
      path,
      message: `${plural(outOfRange, 'position')} outside longitude −180…180 / latitude −90…90 (first: ${formatPosition(firstBad)}).`,
    });
  }
  if (shortLines > 0) {
    issues.push({
      severity: 'error',
      code: 'too-few-positions',
      path,
      message: `${plural(shortLines, 'line')} with fewer than 2 positions — a LineString needs at least two.`,
    });
  }
  if (tooShort.length > 0) {
    issues.push({
      severity: 'error',
      code: 'too-few-positions',
      path,
      message: `${tooShort.join('; ')}: a polygon ring needs at least 4 positions (3 corners plus the closing point).`,
    });
  }
  if (unclosed.length > 0) {
    issues.push({
      severity: 'error',
      code: 'ring-not-closed',
      path,
      message: `${unclosed.join('; ')}: the ring is not closed — its last position must repeat the first.`,
    });
  }
  if (badWinding.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'winding',
      path,
      message: `${badWinding.join('; ')}: wrong winding order. RFC 7946 wants exterior rings counter-clockwise and holes clockwise.`,
    });
  }
  if (extraDims > 0) {
    issues.push({
      severity: 'warning',
      code: 'extra-dimensions',
      path,
      message: `${plural(extraDims, 'position')} with more than 3 values. RFC 7946 allows longitude, latitude and an optional altitude; anything after is ignored by most software.`,
    });
  }
  if (crossesAntimeridian) {
    issues.push({
      severity: 'warning',
      code: 'antimeridian',
      path,
      message: 'A segment jumps more than 180° of longitude, so it probably crosses the antimeridian. RFC 7946 says to split such geometries at ±180°, or most maps draw them the long way round the world.',
    });
  }
}

/**
 * Runs every geometric check over a collection. `geometryPathOf` names where feature `index`'s
 * geometry sits in the original input, so findings point at something the reader can find.
 */
export function validateCollection(
  collection: FeatureCollection,
  geometryPathOf: (index: number) => string = (i) => `features[${i}].geometry`
): GeoIssue[] {
  const issues: GeoIssue[] = [];
  const tally: Tally = { outOfRange: 0, swappable: 0, projected: 0, firstBad: null };

  collection.features.forEach((feature, index) => {
    const { geometry } = feature;
    if (!geometry) return;
    const base = geometryPathOf(index);
    if (geometry.type === 'GeometryCollection') {
      flattenGeometry(geometry).forEach((part, i) => checkPart(part, `${base} part ${i}`, issues, tally));
    } else {
      checkPart(geometry, base, issues, tally);
    }
  });

  // Dataset-wide diagnoses go first: they explain the individual out-of-range findings.
  const hints: GeoIssue[] = [];
  if (tally.projected > 0 && tally.projected >= tally.outOfRange / 2) {
    hints.push({
      severity: 'error',
      code: 'projected-coordinates',
      path: '',
      message: `These coordinates look projected (metres or feet, e.g. Web Mercator EPSG:3857 or UTM), not degrees — for example ${tally.firstBad ? formatPosition(tally.firstBad) : 'the values above'}. GeoJSON must be WGS 84 longitude/latitude; reproject the data (for example with ogr2ogr -t_srs EPSG:4326) before using it as GeoJSON.`,
    });
  } else if (tally.outOfRange > 0 && tally.swappable === tally.outOfRange) {
    hints.push({
      severity: 'error',
      code: 'swapped-axes',
      path: '',
      message: 'Every out-of-range position would be valid with its two values swapped, so this data is probably in [latitude, longitude] order. GeoJSON is [longitude, latitude] — turn on "Swap lon/lat" to fix it.',
    });
  }
  return [...hints, ...issues];
}

export const countBySeverity = (issues: readonly GeoIssue[]): Record<GeoIssueSeverity, number> => ({
  error: issues.filter((issue) => issue.severity === 'error').length,
  warning: issues.filter((issue) => issue.severity === 'warning').length,
});
