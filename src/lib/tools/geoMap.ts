import { type BBox, type FeatureCollection, type Geometry, type Position, flattenGeometry } from './geoGeometry';

/**
 * Map maths for the geo viewer: Web Mercator projection, view fitting / zooming / panning, and
 * SVG path generation. Pure: it produces numbers and markup strings, and the island decides
 * how to show them.
 *
 * Projected units are "Mercator degrees": x is longitude, y is the Mercator ordinate scaled to
 * degrees and negated so it grows downward like SVG. The whole world is then the square
 * x ∈ [−180, 180], y ∈ [−180, 180] — the same square every web map tile pyramid uses.
 */

/** Web Mercator's latitude limit — the latitude whose projected y equals 180°. */
export const MAX_LATITUDE = 85.0511287798066;

export interface MapView {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const WORLD_VIEW: MapView = { x: -180, y: -180, width: 360, height: 360 };

/** What an empty map shows: every continent but Antarctica. */
export const DEFAULT_WORLD_BBOX: BBox = [-180, -58, 180, 78];

const RAD = Math.PI / 180;
const MIN_VIEW_WIDTH = 1e-6;
const MAX_VIEW_WIDTH = 720;

export function project(lon: number, lat: number): [number, number] {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  const y = Math.log(Math.tan(Math.PI / 4 + (clamped * RAD) / 2)) / RAD;
  return [lon, -y];
}

export function unproject(x: number, y: number): [number, number] {
  const lat = (2 * Math.atan(Math.exp(-y * RAD)) - Math.PI / 2) / RAD;
  return [x, lat];
}

/** Projected bounds of a lon/lat bbox. */
export function projectBbox([west, south, east, north]: BBox): MapView {
  const [x1, y1] = project(west, north);
  const [x2, y2] = project(east, south);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * A view that shows `bbox` with some padding, at the given width/height `aspect`. A single
 * point (zero-size bbox) gets a small fixed window around it rather than an infinite zoom.
 */
export function fitView(bbox: BBox | null, aspect: number, padding = 0.08): MapView {
  // With no data, frame the inhabited latitudes: the full Mercator square is mostly an
  // enormously stretched Antarctica.
  if (!bbox) return fitView(DEFAULT_WORLD_BBOX, aspect, 0);
  const box = projectBbox(bbox);
  const minSpan = 0.01;
  const width = Math.max(box.width, minSpan) * (1 + 2 * padding);
  const height = Math.max(box.height, minSpan) * (1 + 2 * padding);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return withAspect({ x: cx - width / 2, y: cy - height / 2, width, height }, aspect);
}

/** Grows the view's short side so it matches `aspect`, keeping the centre. */
export function withAspect(view: MapView, aspect: number): MapView {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1.6;
  let { width, height } = view;
  if (width / height < safeAspect) width = height * safeAspect;
  else height = width / safeAspect;
  return { x: view.x + view.width / 2 - width / 2, y: view.y + view.height / 2 - height / 2, width, height };
}

/** Zooms by `factor` (>1 zooms in) keeping the projected point `anchor` fixed on screen. */
export function zoomView(view: MapView, factor: number, anchor?: [number, number]): MapView {
  const [ax, ay] = anchor ?? [view.x + view.width / 2, view.y + view.height / 2];
  const width = Math.min(MAX_VIEW_WIDTH, Math.max(MIN_VIEW_WIDTH, view.width / factor));
  const applied = view.width / width;
  const height = view.height / applied;
  return { x: ax - (ax - view.x) / applied, y: ay - (ay - view.y) / applied, width, height };
}

export const panView = (view: MapView, dx: number, dy: number): MapView => ({ ...view, x: view.x + dx, y: view.y + dy });

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Projected units per screen pixel, and the letterbox offsets, for an SVG drawn with
 * `preserveAspectRatio="xMidYMid meet"` into `rect`.
 */
function meet(rect: Rect, view: MapView): { scale: number; offsetX: number; offsetY: number } {
  const scale = Math.max(view.width / Math.max(rect.width, 1), view.height / Math.max(rect.height, 1));
  return {
    scale,
    offsetX: (rect.width - view.width / scale) / 2,
    offsetY: (rect.height - view.height / scale) / 2,
  };
}

/** Projected coordinates under a client (mouse) point. */
export function clientToMap(rect: Rect, view: MapView, clientX: number, clientY: number): [number, number] {
  const { scale, offsetX, offsetY } = meet(rect, view);
  return [view.x + (clientX - rect.left - offsetX) * scale, view.y + (clientY - rect.top - offsetY) * scale];
}

/** Projected units per screen pixel. */
export const unitsPerPixel = (rect: Rect, view: MapView): number => meet(rect, view).scale;

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

/** Enough decimals to stay sharp several zoom levels past the fitted view, and no more. */
export function coordinateDecimals(bbox: BBox | null): number {
  if (!bbox) return 3;
  const box = projectBbox(bbox);
  const span = Math.max(box.width, box.height, 1e-9);
  return Math.max(0, Math.min(10, Math.ceil(Math.log10(5000 / span)) + 2));
}

const formatter = (decimals: number) => (n: number): string => String(Number(n.toFixed(decimals)));

function lineData(line: Position[], fmt: (n: number) => string, close: boolean): string {
  let d = '';
  line.forEach(([lon = 0, lat = 0], i) => {
    const [x, y] = project(lon, lat);
    d += `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`;
  });
  return d && close ? `${d}Z` : d;
}

const pointData = ([lon = 0, lat = 0]: Position, fmt: (n: number) => string): string => {
  const [x, y] = project(lon, lat);
  // A zero-length subpath with a round cap draws a dot whose size does not depend on zoom.
  return `M${fmt(x)} ${fmt(y)}h0`;
};

export interface FeatureShapes {
  index: number;
  /** Polygon parts (drawn filled, holes via even-odd). */
  area: string;
  /** Line parts. */
  line: string;
  /** Point parts, as dot subpaths. */
  point: string;
  /** Drawn as a secondary (muted, dashed) line, e.g. a reference route beside the main one. */
  secondary?: boolean;
}

export function geometryShapes(geometry: Geometry, index: number, decimals: number): FeatureShapes {
  const fmt = formatter(decimals);
  let area = '';
  let line = '';
  let point = '';
  for (const part of flattenGeometry(geometry)) {
    switch (part.type) {
      case 'Point':
        point += pointData(part.coordinates, fmt);
        break;
      case 'MultiPoint':
        for (const p of part.coordinates) point += pointData(p, fmt);
        break;
      case 'LineString':
        line += lineData(part.coordinates, fmt, false);
        break;
      case 'MultiLineString':
        for (const l of part.coordinates) line += lineData(l, fmt, false);
        break;
      case 'Polygon':
        for (const ring of part.coordinates) area += lineData(ring, fmt, true);
        break;
      case 'MultiPolygon':
        for (const polygon of part.coordinates) for (const ring of polygon) area += lineData(ring, fmt, true);
        break;
    }
  }
  return { index, area, line, point };
}

export function collectionShapes(collection: FeatureCollection, decimals: number): FeatureShapes[] {
  const shapes: FeatureShapes[] = [];
  collection.features.forEach((feature, index) => {
    if (feature.geometry) shapes.push(geometryShapes(feature.geometry, index, decimals));
  });
  return shapes;
}

/**
 * `<path>` markup for features, tagged with `data-feature` so a click can be mapped back to
 * one. Contains only numbers and fixed class names — never property text — so it is safe to
 * set as innerHTML.
 */
export function featureMarkup(shapes: readonly FeatureShapes[]): string {
  let out = '';
  // Areas first, then lines, then points, so small things are never hidden under big fills.
  for (const s of shapes) if (s.area) out += `<path class="geo-area" data-feature="${s.index}" d="${s.area}"/>`;
  for (const s of shapes) if (s.line) out += `<path class="geo-line${s.secondary ? ' geo-line--secondary' : ''}" data-feature="${s.index}" d="${s.line}"/>`;
  for (const s of shapes) if (s.point) out += `<path class="geo-point-halo" data-feature="${s.index}" d="${s.point}"/><path class="geo-point" data-feature="${s.index}" d="${s.point}"/>`;
  return out;
}

type Pt = [number, number];

/** Keeps the part of a (implicitly closed) ring on one side of the meridian `limit`. */
function clipAtLongitude(ring: Pt[], limit: number, keepBelow: boolean): Pt[] {
  const inside = ([lon]: Pt) => (keepBelow ? lon <= limit : lon >= limit);
  const out: Pt[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) {
      const t = (limit - a[0]) / (b[0] - a[0]);
      out.push([limit, a[1] + t * (b[1] - a[1])]);
    }
  });
  return out;
}

/**
 * Cuts a spherical ring (flat `[lon, lat, …]`) into pieces that each stay within −180…180, for
 * drawing on a flat map. Without this, a ring that crosses the antimeridian (Russia, Fiji)
 * draws a line straight across the world, and one that circles a pole (Antarctica) has no
 * inside at all.
 *
 *  1. unwrap longitudes so the ring is continuous (it may then run past ±180);
 *  2. a ring whose longitudes end 360° from where they started goes round a pole — close it
 *     along that pole;
 *  3. take a copy shifted by ±360° wherever it spills past an edge, and clip every copy to
 *     −180…180 (Sutherland–Hodgman against the two meridians).
 */
export function cutRingAtAntimeridian(flat: readonly number[]): Pt[][] {
  const points: Pt[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) points.push([flat[i] ?? 0, flat[i + 1] ?? 0]);
  const [first] = points;
  if (!first) return [];
  let ring: Pt[] = [[first[0], first[1]]];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1] ?? first;
    const curr = points[i] ?? first;
    let d = curr[0] - prev[0];
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    ring.push([(ring[i - 1]?.[0] ?? 0) + d, curr[1]]);
  }
  const start = ring[0] ?? first;
  const end = ring[ring.length - 1] ?? first;
  if (Math.abs(end[0] - start[0]) > 180) {
    const meanLat = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const pole = meanLat < 0 ? -90 : 90;
    ring = [...ring, [end[0], pole], [start[0], pole]];
  } else if (end[0] === start[0] && end[1] === start[1]) {
    ring = ring.slice(0, -1); // the clipper treats rings as implicitly closed
  }
  const lons = ring.map(([lon]) => lon);
  const min = Math.min(...lons);
  const max = Math.max(...lons);
  const pieces: Pt[][] = [];
  for (const shift of [-360, 0, 360]) {
    if (max + shift <= -180 || min + shift >= 180) continue;
    const copy = ring.map(([lon, lat]): Pt => [lon + shift, lat]);
    const clipped = clipAtLongitude(clipAtLongitude(copy, 180, true), -180, false);
    if (clipped.length >= 3) pieces.push(clipped);
  }
  return pieces;
}

/**
 * The world outline as one Web Mercator path, from spherical polygons of flat `[lon, lat, …]`
 * rings. Drawn fill-only: the cut edges along ±180° would show if stroked.
 */
export function landPath(polygons: readonly (readonly (readonly number[])[])[]): string {
  const fmt = formatter(2);
  let d = '';
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const piece of cutRingAtAntimeridian(ring)) {
        piece.forEach(([lon, lat], i) => {
          const [x, y] = project(lon, lat);
          d += `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`;
        });
        d += 'Z';
      }
    }
  }
  return d;
}

const NICE_STEPS = [90, 45, 30, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.025, 0.01, 0.005, 0.0025, 0.001, 0.0005, 0.0001, 0.00005, 0.00001];

/** The largest "nice" step that puts at least `minLines` lines across `span` degrees. */
export function graticuleStep(span: number, minLines = 4): number {
  for (const step of NICE_STEPS) if (span / step >= minLines) return step;
  return NICE_STEPS[NICE_STEPS.length - 1] ?? 0.00001;
}

/** Meridians and parallels across the visible area, as one path. */
export function graticulePath(view: MapView): string {
  const [west, north] = unproject(view.x, view.y);
  const [east, south] = unproject(view.x + view.width, view.y + view.height);
  const lonStep = graticuleStep(Math.min(east, 180) - Math.max(west, -180));
  const latStep = graticuleStep(Math.min(north, 90) - Math.max(south, -90));
  const decimals = Math.max(2, Math.ceil(-Math.log10(Math.min(lonStep, latStep))) + 3);
  const fmt = formatter(decimals);
  const top = Math.max(view.y, -180);
  const bottom = Math.min(view.y + view.height, 180);
  const left = Math.max(view.x, -180);
  const right = Math.min(view.x + view.width, 180);
  // Integer multiples, not `lon += step`, so float drift never skips or doubles a line.
  const MAX_LINES = 200;
  let d = '';
  const firstLon = Math.ceil(Math.max(west, -180) / lonStep);
  const lastLon = Math.floor(Math.min(east, 180) / lonStep);
  for (let k = firstLon; k <= lastLon && k - firstLon < MAX_LINES; k += 1) {
    d += `M${fmt(k * lonStep)} ${fmt(top)}V${fmt(bottom)}`;
  }
  const firstLat = Math.ceil(Math.max(south, -MAX_LATITUDE) / latStep);
  const lastLat = Math.floor(Math.min(north, MAX_LATITUDE) / latStep);
  for (let k = firstLat; k <= lastLat && k - firstLat < MAX_LINES; k += 1) {
    const [, y] = project(0, k * latStep);
    d += `M${fmt(left)} ${fmt(y)}H${fmt(right)}`;
  }
  return d;
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

export interface ExportColors {
  background: string;
  land: string;
  coast: string;
  graticule: string;
  feature: string;
  halo: string;
  /** Secondary lines (see FeatureShapes.secondary). */
  secondary: string;
}

/** Light-theme colours, matching the site's tokens, used for downloaded images. */
export const EXPORT_COLORS: ExportColors = {
  background: '#f4f7fa',
  land: '#e2e6ee',
  coast: '#c8cfdb',
  graticule: '#dde3ea',
  feature: '#0b6e80',
  halo: '#ffffff',
  secondary: '#5b6577',
};

export interface ExportOptions {
  view: MapView;
  shapes: readonly FeatureShapes[];
  /** Pixel size of the exported image. */
  width: number;
  height: number;
  land?: string;
  graticule?: boolean;
  colors?: ExportColors;
}

/**
 * A self-contained SVG of the current view. Colours are literal (CSS variables do not resolve
 * in a downloaded file) and stroke widths are converted to map units, since
 * `vector-effect: non-scaling-stroke` is not reliable once the SVG is rasterised.
 */
export function exportMapSvg({ view, shapes, width, height, land, graticule = true, colors = EXPORT_COLORS }: ExportOptions): string {
  const fitted = withAspect(view, width / height);
  const px = fitted.width / width;
  const n = formatter(8);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(fitted.x)} ${n(fitted.y)} ${n(fitted.width)} ${n(fitted.height)}">`,
    `<rect x="${n(fitted.x)}" y="${n(fitted.y)}" width="${n(fitted.width)}" height="${n(fitted.height)}" fill="${colors.background}"/>`,
  ];
  // Fill only: rings cut at the antimeridian have straight edges along ±180° that a stroke would draw.
  if (land) parts.push(`<path d="${land}" fill="${colors.land}"/>`);
  if (graticule) parts.push(`<path d="${graticulePath(fitted)}" fill="none" stroke="${colors.graticule}" stroke-width="${n(px)}"/>`);
  const stroke = (w: number) => `stroke-width="${n(w * px)}" stroke-linecap="round" stroke-linejoin="round"`;
  for (const s of shapes) if (s.area) parts.push(`<path d="${s.area}" fill="${colors.feature}" fill-opacity="0.18" fill-rule="evenodd" stroke="${colors.feature}" ${stroke(2)}/>`);
  for (const s of shapes) {
    if (!s.line) continue;
    if (s.secondary) parts.push(`<path d="${s.line}" fill="none" stroke="${colors.secondary}" stroke-dasharray="${n(6 * px)} ${n(5 * px)}" ${stroke(2)}/>`);
    else parts.push(`<path d="${s.line}" fill="none" stroke="${colors.feature}" ${stroke(2.5)}/>`);
  }
  for (const s of shapes) {
    if (!s.point) continue;
    parts.push(`<path d="${s.point}" fill="none" stroke="${colors.halo}" ${stroke(12)}/>`);
    parts.push(`<path d="${s.point}" fill="none" stroke="${colors.feature}" ${stroke(8)}/>`);
  }
  parts.push('</svg>');
  return parts.join('');
}
