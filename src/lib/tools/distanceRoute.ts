import type { BBox, FeatureCollection } from './geoGeometry';
import { type LatLon, type ParsedPoint, compassPoint } from './geoCoordinates';
import {
  type Rhumb,
  greatCircleMidpoint,
  interpolateGreatCircle,
  interpolateRhumb,
  rhumbLine,
  sphericalBearing,
  sphericalDistance,
  splitAtAntimeridian,
  vincentyInverse,
} from './geodesy';

/**
 * The Distance & Bearing Calculator's logic: legs of a route between parsed points, with the
 * ellipsoidal (geodesic) distance and bearings, the spherical and rhumb-line figures for
 * comparison, totals, unit conversion, and GeoJSON features for the map. Pure, no DOM.
 */

export type DistanceUnit = 'km' | 'mi' | 'nmi' | 'm';

export const DISTANCE_UNITS: Record<DistanceUnit, { label: string; metres: number; short: string }> = {
  km: { label: 'Kilometres', metres: 1000, short: 'km' },
  mi: { label: 'Miles', metres: 1609.344, short: 'mi' },
  nmi: { label: 'Nautical miles', metres: 1852, short: 'nmi' },
  m: { label: 'Metres', metres: 1, short: 'm' },
};

export const isDistanceUnit = (value: unknown): value is DistanceUnit => typeof value === 'string' && value in DISTANCE_UNITS;

export interface Leg {
  from: ParsedPoint;
  to: ParsedPoint;
  /** Metres on the WGS 84 ellipsoid (or on the sphere when `ellipsoidal` is false). */
  distance: number;
  initialBearing: number;
  finalBearing: number;
  /** False for (nearly) antipodal points, where Vincenty does not converge and the sphere is used. */
  ellipsoidal: boolean;
  /** Haversine distance on a sphere of mean radius, for comparison. */
  sphericalDistance: number;
  rhumb: Rhumb;
  midpoint: LatLon;
}

export interface Route {
  legs: Leg[];
  /** Sum of the leg distances, metres. */
  total: number;
  /** Sum of the rhumb-line distances, metres. */
  rhumbTotal: number;
}

export function computeRoute(points: readonly ParsedPoint[]): Route {
  const legs: Leg[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1];
    const to = points[i];
    if (!from || !to) continue;
    const geodesic = vincentyInverse(from, to);
    const spherical = sphericalDistance(from, to);
    legs.push({
      from,
      to,
      distance: geodesic ? geodesic.distance : spherical,
      initialBearing: geodesic ? geodesic.initialBearing : sphericalBearing(from, to),
      finalBearing: geodesic ? geodesic.finalBearing : (sphericalBearing(to, from) + 180) % 360,
      ellipsoidal: geodesic !== null,
      sphericalDistance: spherical,
      rhumb: rhumbLine(from, to),
      midpoint: greatCircleMidpoint(from, to),
    });
  }
  return {
    legs,
    total: legs.reduce((sum, leg) => sum + leg.distance, 0),
    rhumbTotal: legs.reduce((sum, leg) => sum + leg.rhumb.distance, 0),
  };
}

/** Metres in `unit`, with sensible precision: 3 significant decimals for short distances. */
export function formatDistance(metres: number, unit: DistanceUnit): string {
  const value = metres / DISTANCE_UNITS[unit].metres;
  const decimals = unit === 'm' ? (value < 100 ? 2 : 1) : value < 10 ? 3 : value < 1000 ? 2 : 1;
  return `${value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ${DISTANCE_UNITS[unit].short}`;
}

/** "306.87° (NW)", or "—" when the bearing is undefined (coincident points). */
export function formatBearing(bearing: number): string {
  if (!Number.isFinite(bearing)) return '—';
  return `${bearing.toFixed(2)}° (${compassPoint(bearing)})`;
}

/** Points per degree of arc when drawing a leg; enough to look smooth on a world map. */
const SEGMENTS_PER_DEGREE = 0.5;
const MIN_SEGMENTS = 8;
const MAX_SEGMENTS = 256;

const segmentsFor = (metres: number): number => {
  const degrees = (metres / 111_195) | 0;
  return Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, Math.ceil(degrees * SEGMENTS_PER_DEGREE * 4)));
};

/**
 * Features for the map: feature 0..n-1 are the great-circle legs, then the rhumb legs (marked
 * `rhumb: true` in properties so the island can draw them dashed), then one point per stop.
 */
export function routeFeatures(points: readonly ParsedPoint[], route: Route, showRhumb: boolean): FeatureCollection {
  const features: FeatureCollection['features'] = [];
  route.legs.forEach((leg, i) => {
    const line = splitAtAntimeridian(interpolateGreatCircle(leg.from, leg.to, segmentsFor(leg.distance)));
    features.push({ type: 'Feature', properties: { kind: 'great-circle', leg: i + 1 }, geometry: { type: 'MultiLineString', coordinates: line } });
  });
  if (showRhumb) {
    route.legs.forEach((leg, i) => {
      const line = splitAtAntimeridian(interpolateRhumb(leg.from, leg.to, segmentsFor(leg.rhumb.distance)));
      features.push({ type: 'Feature', properties: { kind: 'rhumb', leg: i + 1 }, geometry: { type: 'MultiLineString', coordinates: line } });
    });
  }
  points.forEach((p, i) => {
    features.push({ type: 'Feature', properties: { kind: 'point', stop: i + 1, label: p.label }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
  });
  return { type: 'FeatureCollection', features };
}

/** Bounding box of everything drawn, for framing the map; null when there is nothing. */
export function featuresBbox(collection: FeatureCollection): BBox | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const visit = (lon: number, lat: number) => {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  };
  for (const feature of collection.features) {
    const g = feature.geometry;
    if (!g) continue;
    if (g.type === 'Point') visit(g.coordinates[0] ?? 0, g.coordinates[1] ?? 0);
    else if (g.type === 'MultiLineString') for (const line of g.coordinates) for (const p of line) visit(p[0] ?? 0, p[1] ?? 0);
  }
  return Number.isFinite(west) ? [west, south, east, north] : null;
}

/** A plain-text summary of the route, for copying. */
export function routeSummary(route: Route, unit: DistanceUnit): string {
  const name = (p: ParsedPoint) => p.label || `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  const lines = route.legs.map(
    (leg, i) =>
      `${i + 1}. ${name(leg.from)} → ${name(leg.to)}: ${formatDistance(leg.distance, unit)}, initial bearing ${formatBearing(leg.initialBearing)}, final bearing ${formatBearing(leg.finalBearing)}`
  );
  if (route.legs.length > 1) lines.push(`Total: ${formatDistance(route.total, unit)}`);
  return lines.join('\n');
}

export interface DistanceExample {
  id: string;
  label: string;
  text: string;
}

/** The first is the default, and must match `example.input` in distance-bearing-calculator.mdx. */
export const DISTANCE_EXAMPLES: readonly DistanceExample[] = [
  { id: 'transatlantic', label: 'London → New York', text: 'London Heathrow: 51.4700, -0.4543\nNew York JFK: 40.6413, -73.7781' },
  { id: 'pacific', label: 'Tokyo → San Francisco (crosses 180°)', text: 'Tokyo Haneda: 35.5494, 139.7798\nSan Francisco: 37.6213, -122.3790' },
  { id: 'southern', label: 'Sydney → Santiago (over the Southern Ocean)', text: 'Sydney: -33.9399, 151.1753\nSantiago: -33.3930, -70.7858' },
  { id: 'route', label: 'Multi-stop route: Paris, Berlin, Vienna, Rome', text: 'Paris: 48.8566, 2.3522\nBerlin: 52.5200, 13.4050\nVienna: 48.2082, 16.3738\nRome: 41.9028, 12.4964\nParis: 48.8566, 2.3522' },
  { id: 'dms', label: 'Degrees, minutes and seconds', text: 'Royal Observatory, Greenwich: 51°28′40″N 0°00′05″W\nStatue of Liberty: 40°41′21″N 74°02′40″W' },
];
