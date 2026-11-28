import {
  type GeoPermissibleObjects,
  type GeoProjection,
  geoAzimuthalEqualArea,
  geoAzimuthalEquidistant,
  geoCircle,
  geoConicConformal,
  geoConicEqualArea,
  geoEqualEarth,
  geoEquirectangular,
  geoGnomonic,
  geoGraticule,
  geoMercator,
  geoNaturalEarth1,
  geoOrthographic,
  geoPath,
  geoStereographic,
  geoTransverseMercator,
} from 'd3-geo';
import {
  geoCylindricalEqualArea,
  geoInterruptedHomolosine,
  geoMollweide,
  geoRobinson,
  geoSinusoidal,
  geoWinkel3,
} from 'd3-geo-projection';
import type { MultiPolygon as GeoJsonMultiPolygon } from 'geojson';
import type { FeatureCollection, Geometry, Position } from './geoGeometry';
import { flattenGeometry, repairGeometry } from './geoGeometry';

/**
 * The Map Projection Explorer's logic: a catalogue of projections with what each one preserves,
 * rendering of the sphere / graticule / land / Tissot indicatrices / user data to SVG path
 * strings via d3-geo, the local distortion at any point, and copyable PROJ and d3 snippets.
 * Pure: it returns strings and numbers; the island draws them.
 */

export type ProjectionFamily = 'Cylindrical' | 'Pseudocylindrical' | 'Compromise' | 'Azimuthal' | 'Conic';

export const PROJECTION_FAMILIES: readonly ProjectionFamily[] = ['Cylindrical', 'Pseudocylindrical', 'Compromise', 'Azimuthal', 'Conic'];

export interface ProjectionInfo {
  id: string;
  name: string;
  family: ProjectionFamily;
  /** What the projection keeps true: "Conformal (angles)", "Equal-area", … */
  preserves: string;
  /** Who / when, in a few words. */
  origin: string;
  goodFor: string;
  watchOut: string;
  /** PROJ string for this projection centred on (lon0, lat0). */
  proj: (lon0: number, lat0: number) => string;
  /** EPSG / ESRI code, only meaningful for the default Greenwich-centred world version. */
  code?: string;
  /** The d3 factory call, e.g. `d3.geoRobinson()`. */
  d3: string;
  create: () => GeoProjection;
  /** A sensible starting centre [lon, lat]; most projections start at [0, 0]. */
  defaultCentre: [number, number];
}

const lon0Arg = (lon0: number) => (lon0 === 0 ? '' : ` +lon_0=${round2(lon0)}`);
const lat0Arg = (lat0: number) => (lat0 === 0 ? '' : ` +lat_0=${round2(lat0)}`);
const round2 = (n: number) => String(Math.round(n * 100) / 100);
const WGS84 = ' +datum=WGS84 +units=m +no_defs';

export const PROJECTIONS: readonly ProjectionInfo[] = [
  {
    id: 'mercator',
    name: 'Mercator',
    family: 'Cylindrical',
    preserves: 'Conformal — local angles and shapes',
    origin: 'Gerardus Mercator, 1569',
    goodFor: 'Navigation: a line of constant compass bearing (a rhumb line) is straight. Web maps use its spherical form, Web Mercator (EPSG:3857), because it keeps streets at right angles at every zoom.',
    watchOut: 'Area grows without limit towards the poles — Greenland looks the size of Africa, which is about 14 times larger. The poles themselves cannot be shown.',
    proj: (lon0) => `+proj=merc${lon0Arg(lon0)}${WGS84}`,
    code: 'EPSG:3395',
    d3: 'd3.geoMercator()',
    create: () => geoMercator(),
    defaultCentre: [0, 0],
  },
  {
    id: 'equirectangular',
    name: 'Equirectangular (Plate Carrée)',
    family: 'Cylindrical',
    preserves: 'Equidistant along meridians',
    origin: 'Attributed to Marinus of Tyre, about AD 100',
    goodFor: 'Raw data: x is simply longitude and y latitude, so global raster datasets and textures for 3D globes use it.',
    watchOut: 'Neither equal-area nor conformal; high latitudes are stretched east–west.',
    proj: (lon0) => `+proj=eqc${lon0Arg(lon0)}${WGS84}`,
    code: 'EPSG:4087',
    d3: 'd3.geoEquirectangular()',
    create: () => geoEquirectangular(),
    defaultCentre: [0, 0],
  },
  {
    id: 'gall-peters',
    name: 'Gall–Peters',
    family: 'Cylindrical',
    preserves: 'Equal-area',
    origin: 'James Gall, 1855; promoted by Arno Peters in the 1970s',
    goodFor: 'Showing true relative size with a rectangular frame, as a counterpoint to Mercator.',
    watchOut: 'Shapes are badly distorted: stretched vertically near the equator and squashed towards the poles.',
    proj: (lon0) => `+proj=cea +lat_ts=45${lon0Arg(lon0)}${WGS84}`,
    d3: 'd3.geoCylindricalEqualArea().parallel(45)',
    create: () => geoCylindricalEqualArea().parallel(45),
    defaultCentre: [0, 0],
  },
  {
    id: 'transverse-mercator',
    name: 'Transverse Mercator',
    family: 'Cylindrical',
    preserves: 'Conformal — local angles and shapes',
    origin: 'Johann Heinrich Lambert, 1772',
    goodFor: 'Narrow north–south regions. It is the basis of UTM, which uses sixty 6°-wide zones, each with its own central meridian.',
    watchOut: 'Distortion grows quickly away from the central meridian; a whole-world view is only a curiosity.',
    proj: (lon0, lat0) => `+proj=tmerc${lat0Arg(lat0)}${lon0Arg(lon0)} +k=1${WGS84}`,
    d3: 'd3.geoTransverseMercator()',
    create: () => geoTransverseMercator(),
    defaultCentre: [0, 0],
  },
  {
    id: 'equal-earth',
    name: 'Equal Earth',
    family: 'Pseudocylindrical',
    preserves: 'Equal-area',
    origin: 'Bojan Šavrič, Tom Patterson and Bernhard Jenny, 2018',
    goodFor: 'World thematic maps that compare quantities by area, with continents that still look familiar.',
    watchOut: 'Shapes near the poles and the map edges are sheared.',
    proj: (lon0) => `+proj=eqearth${lon0Arg(lon0)}${WGS84}`,
    code: 'EPSG:8857',
    d3: 'd3.geoEqualEarth()',
    create: () => geoEqualEarth(),
    defaultCentre: [0, 0],
  },
  {
    id: 'natural-earth',
    name: 'Natural Earth',
    family: 'Pseudocylindrical',
    preserves: 'Compromise — nothing exactly, everything moderately',
    origin: 'Tom Patterson, 2007',
    goodFor: 'General-purpose world maps that simply look right, with rounded corners suggesting a globe.',
    watchOut: 'Not equal-area, so not for comparing sizes or densities.',
    proj: (lon0) => `+proj=natearth${lon0Arg(lon0)}${WGS84}`,
    d3: 'd3.geoNaturalEarth1()',
    create: () => geoNaturalEarth1(),
    defaultCentre: [0, 0],
  },
  {
    id: 'robinson',
    name: 'Robinson',
    family: 'Pseudocylindrical',
    preserves: 'Compromise — nothing exactly, everything moderately',
    origin: 'Arthur H. Robinson, 1963; National Geographic’s world map 1988–1998',
    goodFor: 'Wall maps and atlases, where an overall balanced look matters more than any one measurement.',
    watchOut: 'Defined by a lookup table rather than a formula, and not equal-area.',
    proj: (lon0) => `+proj=robin${lon0Arg(lon0)}${WGS84}`,
    code: 'ESRI:54030',
    d3: 'd3.geoRobinson()',
    create: () => geoRobinson(),
    defaultCentre: [0, 0],
  },
  {
    id: 'mollweide',
    name: 'Mollweide',
    family: 'Pseudocylindrical',
    preserves: 'Equal-area',
    origin: 'Karl Mollweide, 1805',
    goodFor: 'Global distributions, and all-sky maps in astronomy such as the cosmic microwave background.',
    watchOut: 'Shapes near the edges of the ellipse are strongly distorted.',
    proj: (lon0) => `+proj=moll${lon0Arg(lon0)}${WGS84}`,
    code: 'ESRI:54009',
    d3: 'd3.geoMollweide()',
    create: () => geoMollweide(),
    defaultCentre: [0, 0],
  },
  {
    id: 'sinusoidal',
    name: 'Sinusoidal',
    family: 'Pseudocylindrical',
    preserves: 'Equal-area, and true scale along every parallel',
    origin: 'In use since the 16th century',
    goodFor: 'Regions near the equator or the central meridian; NASA’s MODIS land products use it.',
    watchOut: 'Severe shearing towards the left and right edges.',
    proj: (lon0) => `+proj=sinu${lon0Arg(lon0)}${WGS84}`,
    code: 'ESRI:54008',
    d3: 'd3.geoSinusoidal()',
    create: () => geoSinusoidal(),
    defaultCentre: [0, 0],
  },
  {
    id: 'goode',
    name: 'Goode homolosine (interrupted)',
    family: 'Pseudocylindrical',
    preserves: 'Equal-area',
    origin: 'J. Paul Goode, 1923',
    goodFor: 'Land-focused global maps: cutting the oceans keeps every continent close to its true shape and size.',
    watchOut: 'The oceans are split, so it is a poor choice for anything at sea.',
    proj: (lon0) => `+proj=igh${lon0Arg(lon0)}${WGS84}`,
    d3: 'd3.geoInterruptedHomolosine()',
    create: () => geoInterruptedHomolosine(),
    defaultCentre: [0, 0],
  },
  {
    id: 'winkel-tripel',
    name: 'Winkel Tripel',
    family: 'Compromise',
    preserves: 'Compromise — minimises area, distance and angle errors together',
    origin: 'Oswald Winkel, 1921; National Geographic’s world map since 1998',
    goodFor: 'Reference world maps; it scores among the lowest overall distortion of common world projections.',
    watchOut: 'Has no simple inverse formula, and meridians and parallels are curved.',
    proj: (lon0) => `+proj=wintri${lon0Arg(lon0)}${WGS84}`,
    code: 'ESRI:54042',
    d3: 'd3.geoWinkel3()',
    create: () => geoWinkel3(),
    defaultCentre: [0, 0],
  },
  {
    id: 'orthographic',
    name: 'Orthographic (globe)',
    family: 'Azimuthal',
    preserves: 'Perspective — the Earth as seen from infinitely far away',
    origin: 'Known since antiquity (Hipparchus)',
    goodFor: 'Showing the Earth as a globe; drag to spin it.',
    watchOut: 'Only one hemisphere is visible, and the edges are foreshortened to nothing.',
    proj: (lon0, lat0) => `+proj=ortho +lat_0=${round2(lat0)} +lon_0=${round2(lon0)}${WGS84}`,
    d3: 'd3.geoOrthographic()',
    create: () => geoOrthographic(),
    defaultCentre: [-20, 25],
  },
  {
    id: 'stereographic',
    name: 'Stereographic',
    family: 'Azimuthal',
    preserves: 'Conformal — local angles and shapes',
    origin: 'Known since antiquity (Hipparchus)',
    goodFor: 'Polar maps, and anywhere that circles must stay circles.',
    watchOut: 'Area grows quickly away from the centre; the opposite point is at infinity.',
    proj: (lon0, lat0) => `+proj=stere +lat_0=${round2(lat0)} +lon_0=${round2(lon0)}${WGS84}`,
    d3: 'd3.geoStereographic()',
    create: () => geoStereographic(),
    defaultCentre: [0, 90],
  },
  {
    id: 'azimuthal-equidistant',
    name: 'Azimuthal equidistant',
    family: 'Azimuthal',
    preserves: 'True distance and direction from the centre',
    origin: 'Ancient; the polar version is on the United Nations emblem',
    goodFor: 'Distances from one place — radio range rings, flight ranges from an airport.',
    watchOut: 'Only distances measured from the centre are true; the far side of the world is stretched into a ring.',
    proj: (lon0, lat0) => `+proj=aeqd +lat_0=${round2(lat0)} +lon_0=${round2(lon0)}${WGS84}`,
    d3: 'd3.geoAzimuthalEquidistant()',
    create: () => geoAzimuthalEquidistant(),
    defaultCentre: [0, 90],
  },
  {
    id: 'lambert-azimuthal',
    name: 'Lambert azimuthal equal-area',
    family: 'Azimuthal',
    preserves: 'Equal-area',
    origin: 'Johann Heinrich Lambert, 1772',
    goodFor: 'Continents and polar regions; the EU’s statistical grid uses it (EPSG:3035).',
    watchOut: 'Shapes distort with distance from the centre.',
    proj: (lon0, lat0) => `+proj=laea +lat_0=${round2(lat0)} +lon_0=${round2(lon0)}${WGS84}`,
    d3: 'd3.geoAzimuthalEqualArea()',
    create: () => geoAzimuthalEqualArea(),
    defaultCentre: [10, 50],
  },
  {
    id: 'gnomonic',
    name: 'Gnomonic',
    family: 'Azimuthal',
    preserves: 'Every great circle is a straight line',
    origin: 'Attributed to Thales, 6th century BC',
    goodFor: 'Planning shortest routes: draw a straight line, and it is the great-circle path.',
    watchOut: 'Less than a hemisphere can be shown, and distortion explodes towards the edge.',
    proj: (lon0, lat0) => `+proj=gnom +lat_0=${round2(lat0)} +lon_0=${round2(lon0)}${WGS84}`,
    d3: 'd3.geoGnomonic()',
    create: () => geoGnomonic(),
    defaultCentre: [-40, 45],
  },
  {
    id: 'lambert-conic',
    name: 'Lambert conformal conic',
    family: 'Conic',
    preserves: 'Conformal — local angles and shapes',
    origin: 'Johann Heinrich Lambert, 1772',
    goodFor: 'Mid-latitude regions wider than they are tall; aeronautical charts and many national grids.',
    watchOut: 'Only suited to a band of latitudes around its two standard parallels (here 30° and 60°).',
    proj: (lon0, lat0) => `+proj=lcc +lat_1=30 +lat_2=60 +lat_0=${round2(lat0)} +lon_0=${round2(lon0)}${WGS84}`,
    d3: 'd3.geoConicConformal().parallels([30, 60])',
    create: () => geoConicConformal().parallels([30, 60]),
    defaultCentre: [10, 45],
  },
  {
    id: 'albers',
    name: 'Albers equal-area conic',
    family: 'Conic',
    preserves: 'Equal-area',
    origin: 'Heinrich C. Albers, 1805',
    goodFor: 'Thematic maps of mid-latitude countries; the classic projection for maps of the contiguous United States.',
    watchOut: 'Shapes and scale drift away from the standard parallels (here 20° and 50°).',
    proj: (lon0, lat0) => `+proj=aea +lat_1=20 +lat_2=50 +lat_0=${round2(lat0)} +lon_0=${round2(lon0)}${WGS84}`,
    d3: 'd3.geoConicEqualArea().parallels([20, 50])',
    create: () => geoConicEqualArea().parallels([20, 50]),
    defaultCentre: [-96, 38],
  },
];

export const projectionById = (id: string): ProjectionInfo | undefined => PROJECTIONS.find((p) => p.id === id);

export const DEFAULT_PROJECTION_ID = 'equal-earth';

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

/** Width of the virtual drawing; the SVG scales to its container. */
export const MAP_WIDTH = 960;
const PADDING = 8;
const SPHERE: GeoPermissibleObjects = { type: 'Sphere' };

/** d3's own GeoJSON types, built from ours without a cast through `any`. */
type D3Geometry = Parameters<ReturnType<typeof geoPath>>[0];
type MultiPolygon = GeoJsonMultiPolygon;

/** World land as one spherical MultiPolygon, from the generated flat rings. */
export function landMultiPolygon(polygons: readonly (readonly (readonly number[])[])[]): MultiPolygon {
  const toRing = (flat: readonly number[]): [number, number][] => {
    const ring: [number, number][] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) ring.push([flat[i] ?? 0, flat[i + 1] ?? 0]);
    return ring;
  };
  return { type: 'MultiPolygon', coordinates: polygons.map((rings) => rings.map(toRing)) };
}

/** Small circles of equal size on the sphere, whose projected shapes show the distortion. */
export function tissotCircles(radius = 4): MultiPolygon {
  const coordinates: GeoJsonMultiPolygon['coordinates'] = [];
  for (let lat = -60; lat <= 60; lat += 30) {
    for (let lon = -150; lon <= 180; lon += 30) {
      const circle = geoCircle().center([lon, lat]).radius(radius).precision(10)();
      coordinates.push(circle.coordinates);
    }
  }
  return { type: 'MultiPolygon', coordinates };
}

const reverseRings = (rings: Position[][]): Position[][] => rings.map((ring) => ring.slice().reverse());

/**
 * GeoJSON (RFC 7946: exterior rings counter-clockwise) to d3-geo's spherical convention
 * (exterior clockwise). Without this, d3 reads every polygon as "the whole globe except this
 * shape" and floods the map.
 */
export function toD3Winding(geometry: Geometry): Geometry | null {
  const repaired = repairGeometry(geometry);
  if (!repaired) return null;
  const parts = flattenGeometry(repaired).map((part): Geometry => {
    if (part.type === 'Polygon') return { type: 'Polygon', coordinates: reverseRings(part.coordinates) };
    if (part.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: part.coordinates.map(reverseRings) };
    return part;
  });
  const [only] = parts;
  return parts.length === 1 && only ? only : { type: 'GeometryCollection', geometries: parts };
}

export interface MapLayers {
  land: boolean;
  graticule: boolean;
  tissot: boolean;
}

export interface RenderInput {
  projection: ProjectionInfo;
  /** Map centre [lon, lat] in degrees — the projection is rotated to put it in the middle. */
  centre: [number, number];
  layers: MapLayers;
  land: D3Geometry | null;
  overlay: FeatureCollection | null;
}

export interface RenderedMap {
  width: number;
  height: number;
  sphere: string;
  graticule: string;
  land: string;
  tissot: string;
  overlayArea: string;
  overlayLine: string;
  overlayPoint: string;
  /** The configured projection, for inverting the cursor position and measuring distortion. */
  projection: GeoProjection;
}

/** Rotates and fits `info`'s projection into a MAP_WIDTH-wide frame; returns it and the height. */
export function fitProjection(info: ProjectionInfo, centre: [number, number]): { projection: GeoProjection; height: number } {
  const projection = info.create().rotate([-centre[0], -centre[1]]).precision(0.3);
  const inner = MAP_WIDTH - 2 * PADDING;
  projection.fitWidth(inner, SPHERE);
  let [[x0, y0], [x1, y1]] = geoPath(projection).bounds(SPHERE);
  // A projection whose outline is taller than wide (or unbounded) is fitted into a square instead.
  if (!(y1 - y0 > 0) || y1 - y0 > inner || !Number.isFinite(y1 - y0)) {
    projection.fitSize([inner, inner], SPHERE);
    [[x0, y0], [x1, y1]] = geoPath(projection).bounds(SPHERE);
  }
  const [tx, ty] = projection.translate();
  const width = x1 - x0;
  projection.translate([tx + PADDING - x0 + (inner - width) / 2, ty + PADDING - y0]);
  return { projection, height: Math.round(y1 - y0 + 2 * PADDING) };
}

const pathOf = (path: ReturnType<typeof geoPath>, object: D3Geometry | GeoPermissibleObjects | null): string => (object ? (path(object as D3Geometry) ?? '') : '');

/** Renders every layer for one projection as SVG path data in MAP_WIDTH × height units. */
export function renderProjection({ projection: info, centre, layers, land, overlay }: RenderInput): RenderedMap {
  const { projection, height } = fitProjection(info, centre);
  const path = geoPath(projection);
  const points = geoPath(projection).pointRadius(4.5);

  let overlayArea = '';
  let overlayLine = '';
  let overlayPoint = '';
  for (const feature of overlay?.features ?? []) {
    if (!feature.geometry) continue;
    const wound = toD3Winding(feature.geometry);
    if (!wound) continue;
    for (const part of flattenGeometry(wound)) {
      if (part.type === 'Polygon' || part.type === 'MultiPolygon') overlayArea += pathOf(path, part as D3Geometry);
      else if (part.type === 'LineString' || part.type === 'MultiLineString') overlayLine += pathOf(path, part as D3Geometry);
      else overlayPoint += pathOf(points, part as D3Geometry);
    }
  }

  return {
    width: MAP_WIDTH,
    height,
    sphere: pathOf(path, SPHERE),
    graticule: layers.graticule ? pathOf(path, geoGraticule().step([15, 15])()) : '',
    land: layers.land ? pathOf(path, land) : '',
    tissot: layers.tissot ? pathOf(path, tissotCircles()) : '',
    overlayArea,
    overlayLine,
    overlayPoint,
    projection,
  };
}

// ---------------------------------------------------------------------------------------------
// Distortion
// ---------------------------------------------------------------------------------------------

export interface Distortion {
  /** Area on the map ÷ true area, relative to the projection's nominal scale (1 = equal-area). */
  areaScale: number;
  /** Largest angle error at this point, in degrees (0 = conformal). */
  maxAngle: number;
}

const RAD = Math.PI / 180;

/**
 * Local distortion of `projection` at (lon, lat), from a numerical Jacobian. d3 projections map
 * the unit sphere to `scale` pixels per radius, so dividing by the scale (and by cos φ for the
 * east–west column) gives Tissot's h and k; the singular values a ≥ b of that matrix give the
 * area scale a·b and the maximum angular deformation 2·asin((a − b) / (a + b)).
 */
export function distortionAt(projection: GeoProjection, lon: number, lat: number): Distortion | null {
  if (Math.abs(lat) > 89) return null;
  // d3 projects points on a hidden hemisphere (orthographic, gnomonic…) without clipping them;
  // such a point does not invert back to itself, so it is not on the visible map.
  const xy = projection([lon, lat]);
  const back = xy ? projection.invert?.(xy) : null;
  // 1e-3° (~100 m) tolerance: some inverses (Winkel Tripel) are iterative approximations.
  if (!back || Math.abs(back[1] - lat) > 1e-3 || Math.abs(((back[0] - lon + 540) % 360) - 180) > 1e-3) return null;
  const h = 1e-3; // degrees
  const at = (dLon: number, dLat: number) => projection([lon + dLon, lat + dLat]);
  const east = at(h, 0);
  const west = at(-h, 0);
  const north = at(0, h);
  const south = at(0, -h);
  if (!east || !west || !north || !south) return null;
  const scale = projection.scale();
  const step = 2 * h * RAD;
  const cosLat = Math.cos(lat * RAD);
  const ex = (east[0] - west[0]) / step / scale / cosLat;
  const ey = (east[1] - west[1]) / step / scale / cosLat;
  const nx = (north[0] - south[0]) / step / scale;
  const ny = (north[1] - south[1]) / step / scale;
  const det = Math.abs(ex * ny - ey * nx);
  const sumSq = ex * ex + ey * ey + nx * nx + ny * ny;
  const plus = Math.sqrt(Math.max(0, sumSq + 2 * det));
  const minus = Math.sqrt(Math.max(0, sumSq - 2 * det));
  if (!Number.isFinite(det) || plus === 0) return null;
  return { areaScale: det, maxAngle: (2 * Math.asin(Math.min(1, minus / plus))) / RAD };
}

/** The geographic point under virtual map coordinates (x, y), or null when off the map. */
export function invertPoint(projection: GeoProjection, x: number, y: number): [number, number] | null {
  const inverse = projection.invert?.([x, y]);
  if (!inverse || !Number.isFinite(inverse[0]) || !Number.isFinite(inverse[1])) return null;
  // Outside the projected sphere the inverse still returns something; reject points that do not
  // project back to where the cursor is.
  const back = projection(inverse);
  if (!back || Math.hypot(back[0] - x, back[1] - y) > 0.5) return null;
  return [inverse[0], inverse[1]];
}

// ---------------------------------------------------------------------------------------------
// Zoom. Zooming only narrows the SVG viewBox: the projection, and so the distortion readout,
// stays at its nominal scale.
// ---------------------------------------------------------------------------------------------

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 16;
export const ZOOM_STEP = 2;

/** A zoom level and the virtual map point shown at the middle of the panel. */
export interface PanelView {
  zoom: number;
  cx: number;
  cy: number;
}

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const fullView = (width: number, height: number): PanelView => ({ zoom: MIN_ZOOM, cx: width / 2, cy: height / 2 });

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Keeps the zoom in range and the visible window inside the map. */
export function clampView(view: PanelView, width: number, height: number): PanelView {
  const zoom = clamp(Number.isFinite(view.zoom) ? view.zoom : MIN_ZOOM, MIN_ZOOM, MAX_ZOOM);
  const halfW = width / zoom / 2;
  const halfH = height / zoom / 2;
  return { zoom, cx: clamp(view.cx, halfW, width - halfW), cy: clamp(view.cy, halfH, height - halfH) };
}

export function viewBoxOf(view: PanelView, width: number, height: number): ViewBox {
  const { zoom, cx, cy } = clampView(view, width, height);
  const w = width / zoom;
  const h = height / zoom;
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/** Zooms by `factor` about the middle of the current view. */
export const zoomPanel = (view: PanelView, factor: number, width: number, height: number): PanelView =>
  clampView({ ...view, zoom: view.zoom * factor }, width, height);

/** Moves the view by (dx, dy) virtual units. */
export const panPanel = (view: PanelView, dx: number, dy: number, width: number, height: number): PanelView =>
  clampView({ ...view, cx: view.cx + dx, cy: view.cy + dy }, width, height);

/** Virtual map coordinates under a client point, for an SVG drawn with preserveAspectRatio "meet". */
export function clientToVirtual(box: ViewBox, rect: { left: number; top: number; width: number; height: number }, clientX: number, clientY: number): [number, number] | null {
  if (rect.width === 0 || rect.height === 0) return null;
  const scale = Math.max(box.width / rect.width, box.height / rect.height);
  const offsetX = (rect.width - box.width / scale) / 2;
  const offsetY = (rect.height - box.height / scale) / 2;
  return [box.x + (clientX - rect.left - offsetX) * scale, box.y + (clientY - rect.top - offsetY) * scale];
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

/** Light-theme literal colours (CSS variables do not resolve in a downloaded file). */
export const PROJECTION_EXPORT_COLORS = {
  background: '#ffffff',
  ocean: '#f4f7fa',
  outline: '#c8cfdb',
  land: '#dfe4ec',
  graticule: '#d5dce5',
  tissot: '#0b6e80',
  overlay: '#0f151c',
  halo: '#ffffff',
} as const;

/** A self-contained SVG of a rendered map, for download or rasterising to PNG. */
export function exportProjectionSvg(map: RenderedMap, title: string): string {
  const c = PROJECTION_EXPORT_COLORS;
  const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${map.width}" height="${map.height}" viewBox="0 0 ${map.width} ${map.height}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect width="${map.width}" height="${map.height}" fill="${c.background}"/>`,
    `<path d="${map.sphere}" fill="${c.ocean}"/>`,
  ];
  if (map.graticule) parts.push(`<path d="${map.graticule}" fill="none" stroke="${c.graticule}" stroke-width="0.75"/>`);
  if (map.land) parts.push(`<path d="${map.land}" fill="${c.land}"/>`);
  if (map.tissot) parts.push(`<path d="${map.tissot}" fill="${c.tissot}" fill-opacity="0.3" stroke="${c.tissot}" stroke-width="0.75"/>`);
  if (map.overlayArea) parts.push(`<path d="${map.overlayArea}" fill="${c.overlay}" fill-opacity="0.15" stroke="${c.overlay}" stroke-width="1.5"/>`);
  if (map.overlayLine) parts.push(`<path d="${map.overlayLine}" fill="none" stroke="${c.overlay}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
  if (map.overlayPoint) parts.push(`<path d="${map.overlayPoint}" fill="${c.overlay}" stroke="${c.halo}" stroke-width="1.5"/>`);
  parts.push(`<path d="${map.sphere}" fill="none" stroke="${c.outline}" stroke-width="1"/>`, '</svg>');
  return parts.join('');
}

// ---------------------------------------------------------------------------------------------
// Snippets
// ---------------------------------------------------------------------------------------------

export function d3Snippet(info: ProjectionInfo, centre: [number, number]): string {
  const [lon, lat] = centre;
  const rotate = lon === 0 && lat === 0 ? '' : `\n  .rotate([${round2(-lon)}, ${round2(-lat)}])`;
  return `const projection = ${info.d3}${rotate}\n  .fitSize([width, height], { type: 'Sphere' });`;
}

/** The EPSG/ESRI code applies only to the standard Greenwich-centred version. */
export const codeFor = (info: ProjectionInfo, centre: [number, number]): string | undefined =>
  centre[0] === info.defaultCentre[0] && centre[1] === info.defaultCentre[1] && centre[0] === 0 && centre[1] === 0 ? info.code : undefined;
