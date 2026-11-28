import { contours } from 'd3-contour';
import { geoEquirectangular, geoGraticule, geoPath } from 'd3-geo';
import type { MultiPolygon } from 'geojson';
import type { Eclipse, Grid, PathPoint } from './eclipse';
import type { LatLon } from './geoCoordinates';

/**
 * Drawings for the Solar Eclipse Map, on a flat equirectangular world 960 × 480: the zones of
 * partial eclipse, the central path, and a download. Pure: path strings.
 */

export const MAP_W = 960;
export const MAP_H = 480;

export const mapXY = ({ lat, lon }: LatLon): [number, number] => [((lon + 180) / 360) * MAP_W, ((90 - lat) / 180) * MAP_H];

export interface Base {
  land: string;
  graticule: string;
}

export function renderBase(land: MultiPolygon): Base {
  const projection = geoEquirectangular()
    .scale(MAP_W / (2 * Math.PI))
    .translate([MAP_W / 2, MAP_H / 2]);
  const path = geoPath(projection);
  return { land: path(land) ?? '', graticule: path(geoGraticule().step([30, 30])()) ?? '' };
}

/** The fractions of the Sun covered at which zones are shaded. The first is the edge of the eclipse. */
export const ZONES = [0.001, 0.2, 0.4, 0.6, 0.8] as const;

/** One path per zone: everywhere that sees at least that fraction of the Sun covered. */
export function zonePaths(grid: Grid, thresholds: readonly number[] = ZONES): string[] {
  const at = (gx: number, gy: number): string => {
    // d3-contour puts the centre of sample i at i + 0.5.
    const [x, y] = mapXY({ lat: 90 - (gy - 0.5) * grid.step, lon: (gx - 0.5) * grid.step - 180 });
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  };
  return contours()
    .size([grid.columns, grid.rows])
    .thresholds([...thresholds])(grid.values)
    .map((zone) => zone.coordinates.map((polygon) => polygon.map((ring) => `M${ring.map(([gx = 0, gy = 0]) => at(gx, gy)).join('L')}Z`).join('')).join(''));
}

/** Is this step a jump across the edge of the map rather than a real move? */
const wraps = (a: LatLon, b: LatLon): boolean => Math.abs(a.lon - b.lon) > 180;

const xy = (p: LatLon): string =>
  mapXY(p)
    .map((v) => v.toFixed(1))
    .join(' ');

export interface DrawnPath {
  /** The band of totality or annularity. */
  band: string;
  /** Its centre line. */
  line: string;
}

export function drawCentralPath(path: readonly PathPoint[]): DrawnPath {
  let band = '';
  let line = '';
  path.forEach((point, i) => {
    const previous = path[i - 1];
    const jump = !previous || wraps(previous.centre, point.centre);
    line += `${jump ? 'M' : 'L'}${xy(point.centre)}`;
    if (!previous || jump || wraps(previous.north, point.north) || wraps(previous.south, point.south) || wraps(point.north, point.south)) return;
    band += `M${xy(previous.north)}L${xy(point.north)}L${xy(point.south)}L${xy(previous.south)}Z`;
  });
  return { band, line };
}

export const KIND_LABEL: Record<Eclipse['kind'], string> = { total: 'Total', annular: 'Annular', partial: 'Partial' };

export const longDate = (ms: number): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(ms);

/** "4 min 28 s". */
export function formatSeconds(ms: number): string {
  const total = Math.round(ms / 1000);
  return total >= 60 ? `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s` : `${total} s`;
}

const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface EclipseSvgInput {
  base: Base;
  zones: readonly string[];
  path: DrawnPath;
  greatest: LatLon | null;
  place: LatLon | null;
  caption: string;
}

export function exportEclipseSvg({ base, zones, path, greatest, place, caption }: EclipseSvgInput): string {
  const dot = (p: LatLon, color: string) => {
    const [x, y] = mapXY(p);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${color}" stroke="#ffffff" stroke-width="1.5"/>`;
  };
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${MAP_W}" height="${MAP_H}" viewBox="0 0 ${MAP_W} ${MAP_H}" font-family="system-ui, sans-serif">`,
    `<title>${escape(caption)}</title>`,
    `<rect width="${MAP_W}" height="${MAP_H}" fill="#cfe3f3"/>`,
    `<path d="${base.graticule}" fill="none" stroke="#ffffff" stroke-opacity="0.7"/>`,
    `<path d="${base.land}" fill="#c3d3b8"/>`,
    ...zones.map((d) => `<path d="${d}" fill="#1b2a52" fill-opacity="0.14" fill-rule="evenodd" stroke="#1b2a52" stroke-opacity="0.45" stroke-width="0.6"/>`),
    `<path d="${path.band}" fill="#b3261e" fill-opacity="0.75"/>`,
    `<path d="${path.line}" fill="none" stroke="#ffffff" stroke-width="0.8"/>`,
    greatest ? dot(greatest, '#ffc21a') : '',
    place ? dot(place, '#0b6e80') : '',
    `<text x="12" y="${MAP_H - 12}" font-size="14" fill="#0f151c" stroke="#ffffff" stroke-width="3" paint-order="stroke">${escape(caption)}</text>`,
    '</svg>',
  ].join('');
}
