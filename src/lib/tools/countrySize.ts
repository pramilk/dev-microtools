import { geoArea, geoCentroid, geoGraticule, geoPath, geoRotation } from 'd3-geo';
import type { GeoProjection } from 'd3-geo';
import type { MultiPolygon } from 'geojson';
import { countryInfo } from './countryCodes';
import type { CountryShape } from './data/worldCountries110m';
import { type ProjectionInfo, fitProjection, landMultiPolygon } from './mapProjections';

/**
 * The Country Size Comparison's logic. A country is moved by ROTATING its outline on the sphere
 * — taking its centroid along a great circle to the new spot — so its true shape and area never
 * change; only the map projection then stretches it. That is what makes Greenland shrink as it
 * is dragged to the equator on a Mercator map. Pure: path strings and numbers, no DOM.
 */

/** Mean Earth radius in km (IUGG), for areas from steradians. */
const R_KM = 6371.0088;

export interface Placed {
  /** Outline id (ISO numeric or slug). */
  id: string;
  /** Where its centroid is now, [lon, lat]. */
  centre: [number, number];
}

export const shapeGeometry = (shape: CountryShape): MultiPolygon => landMultiPolygon(shape.polygons);

/** The country's centroid, [lon, lat] — its "home". */
export const homeOf = (shape: CountryShape): [number, number] => {
  const [lon, lat] = geoCentroid(shapeGeometry(shape));
  return [lon, lat];
};

/** True area in km², on a sphere of mean radius. */
export const trueAreaKm2 = (geometry: MultiPolygon): number => geoArea(geometry) * R_KM * R_KM;

/**
 * The geometry rotated on the sphere so that `from` lands on `to`: first `from` to (0, 0), then
 * (0, 0) to `to`. Rotations keep every distance and angle on the globe, so the country keeps its
 * real size and shape.
 */
export function moveGeometry(geometry: MultiPolygon, from: [number, number], to: [number, number]): MultiPolygon {
  const toOrigin = geoRotation([-from[0], -from[1]]);
  const fromOrigin = geoRotation([-to[0], -to[1]]);
  const move = (p: number[]): number[] => {
    const atOrigin = toOrigin([p[0] ?? 0, p[1] ?? 0]);
    return fromOrigin.invert(atOrigin);
  };
  return { type: 'MultiPolygon', coordinates: geometry.coordinates.map((polygon) => polygon.map((ring) => ring.map(move))) };
}

export interface CountryLayer {
  id: string;
  name: string;
  /** Path at its current position. */
  d: string;
  /** Path at home, drawn faintly when it has been moved. */
  homeD: string;
  moved: boolean;
  trueArea: number;
  /**
   * How much bigger it is drawn here than its true size would be at the projection's nominal
   * scale (1 = true size). On Mercator this is about 1/cos² of the latitude.
   */
  scaleHere: number;
  scaleAtHome: number;
}

export interface SizeMap {
  width: number;
  height: number;
  sphere: string;
  graticule: string;
  /** Every country, one path each, so any of them can be hovered and picked. */
  countries: { id: string; name: string; d: string }[];
  layers: CountryLayer[];
  projection: GeoProjection;
}

/** Map area ÷ (true area at nominal scale) for a geometry in this projection. */
function drawnScale(path: ReturnType<typeof geoPath>, projection: GeoProjection, geometry: MultiPolygon): number {
  const steradians = geoArea(geometry);
  if (steradians <= 0) return 1;
  const k = projection.scale();
  return path.area(geometry) / (steradians * k * k);
}

/** The parts that only change with the projection — computed once, not on every drag step. */
export type SizeBase = Omit<SizeMap, 'layers'>;

export function renderSizeBase(projectionInfo: ProjectionInfo, shapes: readonly CountryShape[]): SizeBase {
  const { projection, height } = fitProjection(projectionInfo, projectionInfo.family === 'Azimuthal' ? projectionInfo.defaultCentre : [0, 0]);
  const path = geoPath(projection);
  return {
    width: 960,
    height,
    sphere: path({ type: 'Sphere' }) ?? '',
    graticule: path(geoGraticule().step([15, 15])()) ?? '',
    countries: shapes.map((s) => ({ id: s.id, name: countryInfo(s.id)?.name ?? s.name, d: path(shapeGeometry(s)) ?? '' })).filter((c) => c.d !== ''),
    projection,
  };
}

/** The placed countries, drawn where they are now and (faintly) at home. */
export function renderLayers(base: SizeBase, shapes: readonly CountryShape[], placed: readonly Placed[]): CountryLayer[] {
  const { projection } = base;
  const path = geoPath(projection);
  const layers: CountryLayer[] = [];
  for (const item of placed) {
    const shape = shapes.find((s) => s.id === item.id);
    if (!shape) continue;
    const home = shapeGeometry(shape);
    const centroid = homeOf(shape);
    const moved = Math.hypot(item.centre[0] - centroid[0], item.centre[1] - centroid[1]) > 1e-6;
    const here = moved ? moveGeometry(home, centroid, item.centre) : home;
    layers.push({
      id: item.id,
      name: countryInfo(item.id)?.name ?? shape.name,
      d: path(here) ?? '',
      homeD: moved ? (path(home) ?? '') : '',
      moved,
      trueArea: trueAreaKm2(home),
      scaleHere: drawnScale(path, projection, here),
      scaleAtHome: drawnScale(path, projection, home),
    });
  }
  return layers;
}

export function renderSizeMap(projectionInfo: ProjectionInfo, shapes: readonly CountryShape[], placed: readonly Placed[]): SizeMap {
  const base = renderSizeBase(projectionInfo, shapes);
  return { ...base, layers: renderLayers(base, shapes, placed) };
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A standalone SVG (literal colours) of the map with the placed countries and their names. */
export function exportSizeSvg(map: SizeMap, title: string): string {
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${map.width} ${map.height}" width="${map.width}" height="${map.height}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif">`,
    `<title>${xml(title)}</title>`,
    `<rect width="${map.width}" height="${map.height}" fill="#ffffff"/>`,
    `<path d="${map.sphere}" fill="#f4f7fa" stroke="#c8cfdb"/>`,
    `<path d="${map.graticule}" fill="none" stroke="#e2e6ee" stroke-width="0.6"/>`,
    `<path d="${map.countries.map((c) => c.d).join('')}" fill="#dfe4ec" stroke="#ffffff" stroke-width="0.4"/>`,
  ];
  map.layers.forEach((layer, i) => {
    const color = LAYER_COLORS[i % LAYER_COLORS.length] ?? '#000000';
    if (layer.homeD) out.push(`<path d="${layer.homeD}" fill="none" stroke="${color}" stroke-width="1" stroke-dasharray="4 3"/>`);
    out.push(`<path d="${layer.d}" fill="${color}" fill-opacity="0.55" stroke="${color}" stroke-width="1.2"><title>${xml(layer.name)}</title></path>`);
  });
  out.push('</svg>');
  return out.join('');
}

/** Geographic point under virtual map coordinates (x, y), or null when off the map. */
export function pointAt(projection: GeoProjection, x: number, y: number): [number, number] | null {
  const point = projection.invert?.([x, y]);
  if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
  const back = projection(point);
  if (!back || Math.hypot(back[0] - x, back[1] - y) > 0.5) return null;
  return [point[0], point[1]];
}

/** "2,166,086 km²" (and square miles in the hint). */
export const formatArea = (km2: number): string => `${Math.round(km2).toLocaleString('en-US')} km²`;
export const formatAreaMi = (km2: number): string => `${Math.round(km2 / 2.589988110336).toLocaleString('en-US')} sq mi`;

/** "×4.2" / "×0.95", for how much bigger a country is drawn than its true size. */
export const formatScale = (scale: number): string => `×${scale >= 10 ? scale.toFixed(0) : scale.toFixed(scale >= 1 ? 1 : 2)}`;

/** "Greenland is 0.92 times the size of DR Congo" style comparison between two areas. */
export function compareAreas(a: { name: string; trueArea: number }, b: { name: string; trueArea: number }): string {
  const ratio = a.trueArea / b.trueArea;
  if (ratio >= 1.05) return `${a.name} is ${ratio.toFixed(ratio >= 10 ? 0 : 1)} times the size of ${b.name}.`;
  if (ratio <= 0.95) return `${a.name} is ${(1 / ratio).toFixed(1 / ratio >= 10 ? 0 : 1)} times smaller than ${b.name}.`;
  return `${a.name} and ${b.name} are about the same size.`;
}

export interface SizePreset {
  id: string;
  label: string;
  projection: string;
  /** Country ids with where to put them; null keeps a country at home. */
  items: { id: string; centre: [number, number] | null }[];
}

/** The first is the default, and must match `example` in country-size-comparison.mdx. */
export const SIZE_PRESETS: readonly SizePreset[] = [
  {
    id: 'greenland-congo',
    label: 'Greenland vs DR Congo',
    projection: 'mercator',
    items: [
      { id: '180', centre: null },
      { id: '304', centre: [-4, 2] },
    ],
  },
  { id: 'russia-equator', label: 'Russia moved to the equator', projection: 'mercator', items: [{ id: '643', centre: [20, 2] }] },
  { id: 'australia-europe', label: 'Australia over Europe', projection: 'mercator', items: [{ id: '036', centre: [15, 52] }] },
  {
    id: 'usa-china',
    label: 'United States vs China, side by side',
    projection: 'mercator',
    items: [
      { id: '840', centre: null },
      { id: '156', centre: [-100, 10] },
    ],
  },
  { id: 'uk-africa', label: 'The UK at the equator', projection: 'mercator', items: [{ id: '826', centre: [20, 0] }] },
  {
    id: 'equal-area',
    label: 'Same Greenland test on Equal Earth (nothing changes)',
    projection: 'equal-earth',
    items: [
      { id: '180', centre: null },
      { id: '304', centre: [-4, 2] },
    ],
  },
];

/** Distinct, colour-blind-safe-ish hues for up to eight placed countries (Okabe–Ito). */
export const LAYER_COLORS = ['#e69f00', '#0072b2', '#009e73', '#cc79a7', '#d55e00', '#56b4e9', '#f0e442', '#9467bd'] as const;
