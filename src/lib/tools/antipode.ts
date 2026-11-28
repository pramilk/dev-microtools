import { geoContains, geoDistance, geoEquirectangular, geoGraticule, geoOrthographic, geoPath } from 'd3-geo';
import type { MultiPolygon } from 'geojson';
import { countryInfo } from './countryCodes';
import { shapeGeometry } from './countrySize';
import { MAX_ZOOM, MIN_ZOOM, type PanelView, clampView } from './mapProjections';
import type { CountryShape } from './data/worldCountries110m';
import type { LatLon } from './geoCoordinates';
import { sphericalDistance, wrapLongitude } from './geodesy';

/**
 * The Antipode Map's logic: the point diametrically opposite another, what is there, and the
 * map drawings. Pure: numbers and path strings, no DOM.
 */

export const antipodeOf = ({ lat, lon }: LatLon): LatLon => ({ lat: lat === 0 ? 0 : -lat, lon: wrapLongitude(lon + 180) });

/** Straight through the middle: the mean diameter, in metres. */
export const THROUGH_EARTH_M = 12_742_018;
/** Over the surface, to the antipode: half a great circle, in metres. */
export const OVER_SURFACE_M = 20_015_115;

/**
 * A whole geometry moved to its antipodes. The point reflection turns every ring inside out,
 * so each is reversed to keep d3's winding (otherwise it would fill the rest of the globe).
 */
export const antipodalGeometry = (geometry: MultiPolygon): MultiPolygon => ({
  type: 'MultiPolygon',
  coordinates: geometry.coordinates.map((polygon) =>
    polygon.map((ring) => ring.map(([lon = 0, lat = 0]) => [lon > 0 ? lon - 180 : lon + 180, -lat]).reverse())
  ),
});

const nameOf = (shape: CountryShape): string => countryInfo(shape.id)?.name ?? shape.name;

export function countryAt(point: LatLon, shapes: readonly CountryShape[]): string | null {
  const shape = shapes.find((s) => geoContains(shapeGeometry(s), [point.lon, point.lat]));
  return shape ? nameOf(shape) : null;
}

export interface NearestLand extends LatLon {
  country: string;
  /** Metres. */
  distance: number;
}

/** The closest vertex of any country outline (to the outlines' coarse 1:110m accuracy). */
export function nearestLand(point: LatLon, shapes: readonly CountryShape[]): NearestLand | null {
  let best: NearestLand | null = null;
  for (const shape of shapes) {
    for (const polygon of shape.polygons) {
      const ring = polygon[0] ?? [];
      for (let i = 0; i + 1 < ring.length; i += 2) {
        const vertex = { lon: ring[i] ?? 0, lat: ring[i + 1] ?? 0 };
        const distance = sphericalDistance(point, vertex);
        if (!best || distance < best.distance) best = { ...vertex, distance, country: nameOf(shape) };
      }
    }
  }
  return best;
}

/**
 * Which ocean a point at sea is in, from rough meridian and parallel boundaries. Only used for
 * points that are not on land, so the boundaries only need to run between the oceans.
 */
export function oceanAt({ lat, lon }: LatLon): string {
  if (lat >= 66.5) return 'Arctic Ocean';
  if (lat <= -60) return 'Southern Ocean';
  const atlanticWest = lat > 18 ? -100 : lat > 8 ? -85 : -70;
  if (lon > atlanticWest && lon <= 20) return 'Atlantic Ocean';
  if (lat > 30) return lon > 20 && lon <= 45 ? 'Atlantic Ocean' : 'Pacific Ocean';
  const indianEast = lat > -10 ? 100 : lat > -45 ? 142 : 147;
  if (lon > 20 && lon <= indianEast) return 'Indian Ocean';
  return 'Pacific Ocean';
}

export interface Side {
  /** The country at the point, or null at sea. */
  country: string | null;
  /** Null on land. */
  ocean: string | null;
  /** Null on land. */
  land: NearestLand | null;
}

export function describeSide(point: LatLon, shapes: readonly CountryShape[]): Side {
  const country = countryAt(point, shapes);
  return country ? { country, ocean: null, land: null } : { country: null, ocean: oceanAt(point), land: nearestLand(point, shapes) };
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

export const landOf = (shapes: readonly CountryShape[]): MultiPolygon => ({
  type: 'MultiPolygon',
  coordinates: shapes.flatMap((s) => shapeGeometry(s).coordinates),
});

export const GLOBE_SIZE = 320;
const GLOBE_RADIUS = GLOBE_SIZE / 2 - 2;

export const GLOBE_MAX_ZOOM = 8;

const globeProjection = (centre: LatLon, zoom: number) =>
  geoOrthographic()
    .rotate([-centre.lon, -centre.lat])
    .scale(GLOBE_RADIUS * zoom)
    .translate([GLOBE_SIZE / 2, GLOBE_SIZE / 2]);

export interface Globe {
  sphere: string;
  graticule: string;
  land: string;
}

/** An orthographic globe seen from directly above `centre`, magnified `zoom` times. */
export function renderGlobe(centre: LatLon, land: MultiPolygon, zoom = 1): Globe {
  const path = geoPath(globeProjection(centre, zoom));
  return {
    sphere: path({ type: 'Sphere' }) ?? '',
    graticule: path(geoGraticule().step([30, 30])()) ?? '',
    land: path(land) ?? '',
  };
}

/** The point under (x, y) on such a globe, or null off the globe. */
export function globePoint(centre: LatLon, x: number, y: number, zoom = 1): LatLon | null {
  if (Math.hypot(x - GLOBE_SIZE / 2, y - GLOBE_SIZE / 2) > GLOBE_RADIUS * zoom) return null;
  const hit = globeProjection(centre, zoom).invert?.([x, y]);
  return hit && Number.isFinite(hit[0]) && Number.isFinite(hit[1]) ? { lon: hit[0], lat: hit[1] } : null;
}

/** Where a point appears on such a globe, or null when it is round the back. */
export function globeXY(centre: LatLon, point: LatLon, zoom = 1): [number, number] | null {
  if (geoDistance([centre.lon, centre.lat], [point.lon, point.lat]) > Math.PI / 2) return null;
  return globeProjection(centre, zoom)([point.lon, point.lat]);
}

/** The new view centre after dragging a globe by (dx, dy) drawing units. */
export function rotateGlobe(centre: LatLon, dx: number, dy: number, zoom = 1): LatLon {
  const degrees = 180 / (Math.PI * GLOBE_RADIUS * zoom);
  return { lon: wrapLongitude(centre.lon - dx * degrees), lat: Math.max(-90, Math.min(90, centre.lat + dy * degrees)) };
}

export const OVERLAY_WIDTH = 960;
export const OVERLAY_HEIGHT = 480;

const overlayProjection = () =>
  geoEquirectangular()
    .scale(OVERLAY_WIDTH / (2 * Math.PI))
    .translate([OVERLAY_WIDTH / 2, OVERLAY_HEIGHT / 2]);

export interface Overlay {
  land: string;
  /** Every land mass drawn at its antipodes. */
  antipodes: string;
  graticule: string;
}

export function renderOverlay(land: MultiPolygon): Overlay {
  const path = geoPath(overlayProjection());
  return { land: path(land) ?? '', antipodes: path(antipodalGeometry(land)) ?? '', graticule: path(geoGraticule().step([30, 30])()) ?? '' };
}

export const overlayXY = ({ lat, lon }: LatLon): [number, number] => [((lon + 180) / 360) * OVERLAY_WIDTH, ((90 - lat) / 180) * OVERLAY_HEIGHT];

export function overlayPoint(x: number, y: number): LatLon | null {
  if (x < 0 || y < 0 || x > OVERLAY_WIDTH || y > OVERLAY_HEIGHT) return null;
  return { lon: (x / OVERLAY_WIDTH) * 360 - 180, lat: 90 - (y / OVERLAY_HEIGHT) * 180 };
}

/** Zooms the world map by `factor`, keeping the map point (x, y) where it is on screen. */
export function zoomOverlayAt(view: PanelView, factor: number, x: number, y: number): PanelView {
  const from = clampView(view, OVERLAY_WIDTH, OVERLAY_HEIGHT);
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, from.zoom * factor));
  const ratio = from.zoom / zoom;
  return clampView({ zoom, cx: x + (from.cx - x) * ratio, cy: y + (from.cy - y) * ratio }, OVERLAY_WIDTH, OVERLAY_HEIGHT);
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The overlay map with both points, as a standalone SVG with literal colours. */
export function exportOverlaySvg(overlay: Overlay, from: LatLon & { name: string }, to: LatLon & { name: string }): string {
  const dot = (p: LatLon & { name: string }, color: string) => {
    const [x, y] = overlayXY(p);
    const end = x > OVERLAY_WIDTH - 220;
    return (
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="${color}" stroke="#ffffff" stroke-width="2"/>` +
      `<text x="${(x + (end ? -10 : 10)).toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="${end ? 'end' : 'start'}" font-size="14" fill="#0f151c" stroke="#ffffff" stroke-width="3" paint-order="stroke">${xml(p.name)}</text>`
    );
  };
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OVERLAY_WIDTH}" height="${OVERLAY_HEIGHT}" viewBox="0 0 ${OVERLAY_WIDTH} ${OVERLAY_HEIGHT}" font-family="system-ui, sans-serif">`,
    `<title>${xml(`${from.name} and its antipode`)}</title>`,
    `<rect width="${OVERLAY_WIDTH}" height="${OVERLAY_HEIGHT}" fill="#f4f7fa"/>`,
    `<path d="${overlay.graticule}" fill="none" stroke="#e2e6ee"/>`,
    `<path d="${overlay.land}" fill="#c8cfdb"/>`,
    `<path d="${overlay.antipodes}" fill="#0b6e80" fill-opacity="0.28" stroke="#0b6e80" stroke-width="0.8"/>`,
    dot(from, '#b3261e'),
    dot(to, '#0b6e80'),
    '</svg>',
  ].join('');
}
