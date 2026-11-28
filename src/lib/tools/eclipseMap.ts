import { contours } from 'd3-contour';
import type { MultiPolygon } from 'geojson';
import type { Eclipse, Grid, PathPoint } from './eclipse';
import type { LatLon } from './geoCoordinates';
import { PROJECTIONS, type ProjectionInfo } from './mapProjections';
import { MOON_COLORS, SUN_MAP_WIDTH, type SunMapBase, renderSunMapBase, sunMapPoint, sunMapXY, sunMarkup } from './sunMap';

/**
 * Drawings for the Eclipse Map in any of the site's projections: the zones of partial eclipse, the
 * central path, and a download. Pure: path strings.
 */

export const MAP_W = SUN_MAP_WIDTH;
export const DEFAULT_ECLIPSE_PROJECTION = 'natural-earth';

/** The Lambert conformal conic cannot hold a whole world: its far pole is infinitely far away. */
export const ECLIPSE_PROJECTIONS: readonly ProjectionInfo[] = PROJECTIONS.filter((p) => p.id !== 'lambert-conic');

export type Base = SunMapBase;

/** The Moon's size on the map: smaller than the Sun, so that over it at a solar eclipse both can be seen. */
export const MAP_MOON_RADIUS = 7;

/** The fixed layers. A globe projection turns to face `centre`. */
export const renderBase = (info: ProjectionInfo, land: MultiPolygon, centre: LatLon = { lat: 0, lon: 0 }): Base => renderSunMapBase(info, land, centre);

/** Where a point is drawn, or null when it is on the far side of a globe. */
export const mapXY = sunMapXY;
export const mapPoint = sunMapPoint;

/** Spacing, in map units, of the screen samples the zones are traced from. */
const CELL = 3;

interface Cells {
  columns: number;
  rows: number;
  /** The place under each sample, or null where the map shows nothing. */
  points: (LatLon | null)[];
}

const cellCache = new WeakMap<Base, Cells>();

/**
 * The place under every screen sample. Zones are traced on the screen, not on the globe, so any
 * projection works without cutting shapes at its edges. Samples just outside the outline take the
 * place just inside it, so that zones run cleanly up to the edge, where they are clipped.
 */
function cellsOf(base: Base): Cells {
  const cached = cellCache.get(base);
  if (cached) return cached;
  const columns = Math.floor(MAP_W / CELL) + 2;
  const rows = Math.floor(base.height / CELL) + 2;
  const points: (LatLon | null)[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = column * CELL;
      const y = row * CELL;
      const dx = MAP_W / 2 - x;
      const dy = base.height / 2 - y;
      const away = Math.hypot(dx, dy) || 1;
      let point: LatLon | null = null;
      for (let pull = 0; !point && pull <= 3 * CELL; pull += CELL) point = mapPoint(base, x + (dx * pull) / away, y + (dy * pull) / away);
      points.push(point);
    }
  }
  const cells = { columns, rows, points };
  cellCache.set(base, cells);
  return cells;
}

/** The grid's value at a place, between its four nearest samples. */
function valueAt(grid: Grid, { lat, lon }: LatLon): number {
  const gx = Math.max(0, Math.min(grid.columns - 1, (lon + 180) / grid.step));
  const gy = Math.max(0, Math.min(grid.rows - 1, (90 - lat) / grid.step));
  const x = Math.min(grid.columns - 2, Math.floor(gx));
  const y = Math.min(grid.rows - 2, Math.floor(gy));
  const tx = gx - x;
  const ty = gy - y;
  const at = (column: number, row: number): number => grid.values[row * grid.columns + column] ?? 0;
  return (at(x, y) * (1 - tx) + at(x + 1, y) * tx) * (1 - ty) + (at(x, y + 1) * (1 - tx) + at(x + 1, y + 1) * tx) * ty;
}

/** The fractions of the Sun covered at which zones are shaded. The first is the edge of the eclipse. */
export const ZONES = [0.001, 0.2, 0.4, 0.6, 0.8] as const;

/** One path per zone: everywhere that sees at least that fraction of the Sun covered. */
export function zonePaths(grid: Grid, base: Base, thresholds: readonly number[] = ZONES): string[] {
  const { columns, rows, points } = cellsOf(base);
  const values = points.map((point) => (point ? valueAt(grid, point) : 0));
  // d3-contour puts the centre of sample i at i + 0.5.
  const at = (g: number): string => ((g - 0.5) * CELL).toFixed(1);
  return contours()
    .size([columns, rows])
    .thresholds([...thresholds])(values)
    .map((zone) => zone.coordinates.map((polygon) => polygon.map((ring) => `M${ring.map(([gx = 0, gy = 0]) => `${at(gx)} ${at(gy)}`).join('L')}Z`).join('')).join(''));
}

/** A step longer than this on screen is a jump across the edge of the map, not a real move. */
const JUMP = 150;

export interface DrawnPath {
  /** The band of totality or annularity. */
  band: string;
  /** Its centre line. */
  line: string;
}

const near = (a: [number, number], b: [number, number]): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < JUMP;
const text = ([x, y]: [number, number]): string => `${x.toFixed(1)} ${y.toFixed(1)}`;

export function drawCentralPath(base: Base, path: readonly PathPoint[]): DrawnPath {
  let band = '';
  let line = '';
  let last: [number, number] | null = null;
  path.forEach((point, i) => {
    const centre = mapXY(base, point.centre);
    if (centre) line += `${last && near(last, centre) ? 'L' : 'M'}${text(centre)}`;
    last = centre;
    const previous = path[i - 1];
    if (!previous) return;
    const [a, b, c, d] = [previous.north, point.north, point.south, previous.south].map((p) => mapXY(base, p));
    // Parts on the far side of a globe, or split by the edge of a flat map, are left out.
    if (!a || !b || !c || !d || !near(a, b) || !near(b, c) || !near(c, d)) return;
    band += `M${text(a)}L${text(b)}L${text(c)}L${text(d)}Z`;
  });
  return { band, line };
}

export const KIND_LABEL: Record<Eclipse['kind'] | 'penumbral', string> = { total: 'Total', annular: 'Annular', partial: 'Partial', penumbral: 'Penumbral' };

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
  /** Where the Sun and Moon are overhead. */
  sun: LatLon | null;
  moon: LatLon | null;
  /** A full Moon (lunar eclipse) is drawn lit, a new one (solar) dark. */
  moonLit: boolean;
}

export function exportEclipseSvg({ base, zones, path, greatest, place, caption, sun, moon, moonLit }: EclipseSvgInput): string {
  // A point on the far side of a globe is not drawn.
  const marker = (p: LatLon | null, draw: (x: number, y: number) => string): string => {
    const xy = p ? mapXY(base, p) : null;
    return xy ? draw(...xy) : '';
  };
  const at = (x: number, y: number) => `cx="${x.toFixed(1)}" cy="${y.toFixed(1)}"`;
  const dot = (color: string) => (x: number, y: number) => `<circle ${at(x, y)} r="5" fill="${color}" stroke="#ffffff" stroke-width="1.5"/>`;
  const label = base.equatorLabel;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${MAP_W}" height="${base.height}" viewBox="0 0 ${MAP_W} ${base.height}" font-family="system-ui, sans-serif">`,
    `<title>${escape(caption)}</title>`,
    `<clipPath id="globe"><path d="${base.sphere}"/></clipPath>`,
    `<rect width="${MAP_W}" height="${base.height}" fill="#ffffff"/>`,
    `<path d="${base.sphere}" fill="#cfe3f3" stroke="#6f8f66" stroke-width="0.8"/>`,
    `<path d="${base.graticule}" fill="none" stroke="#ffffff" stroke-opacity="0.7"/>`,
    `<path d="${base.land}" fill="#c3d3b8"/>`,
    `<path d="${base.equator}" fill="none" stroke="#c0392b" stroke-width="1.2" stroke-dasharray="8 5"/>`,
    label ? `<text x="${label[0].toFixed(1)}" y="${(label[1] - 5).toFixed(1)}" font-size="12" fill="#0f151c" stroke="#ffffff" stroke-width="3" paint-order="stroke">Equator</text>` : '',
    '<g clip-path="url(#globe)">',
    ...zones.map((d) => `<path d="${d}" fill="#1b2a52" fill-opacity="0.14" fill-rule="evenodd" stroke="#1b2a52" stroke-opacity="0.45" stroke-width="0.6"/>`),
    '</g>',
    `<path d="${path.band}" fill="#b3261e" fill-opacity="0.75"/>`,
    `<path d="${path.line}" fill="none" stroke="#ffffff" stroke-width="0.8"/>`,
    marker(greatest, dot('#7a1fa2')),
    marker(sun, sunMarkup),
    marker(moon, (x, y) => `<circle class="moon" ${at(x, y)} r="${MAP_MOON_RADIUS}" fill="${moonLit ? MOON_COLORS.lit : MOON_COLORS.dark}" stroke="${MOON_COLORS.edge}" stroke-width="1.2"/>`),
    marker(place, dot('#0b6e80')),
    `<text x="12" y="${base.height - 12}" font-size="14" fill="#0f151c" stroke="#ffffff" stroke-width="3" paint-order="stroke">${escape(caption)}</text>`,
    '</svg>',
  ].join('');
}
