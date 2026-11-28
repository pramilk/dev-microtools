import { geoCircle, geoGraticule, geoPath } from 'd3-geo';
import type { GeoProjection } from 'd3-geo';
import type { MultiPolygon } from 'geojson';
import { antipodeOf } from './antipode';
import type { LatLon } from './geoCoordinates';
import { wrapLongitude } from './geodesy';
import { MAP_WIDTH, type ProjectionInfo, fitProjection, invertPoint } from './mapProjections';
import { moonAt, moonLitPath } from './moon';
import { type DayBounds, type SunAngle, subsolarPoint, sunAngle } from './solar';
import { formatOffset, offsetMinutesAt, wallTimeAt } from './timeZone';

/**
 * Drawings for the Day & Night Map: the world with its night side, the Sun's height through a
 * day, and its path across the sky. Pure: path strings and numbers.
 */

export const SUN_MAP_WIDTH = MAP_WIDTH;

export const DEFAULT_SUN_PROJECTION = 'mercator';

export interface SunMapBase {
  info: ProjectionInfo;
  projection: GeoProjection;
  height: number;
  /** The outline of the whole globe in this projection: the sea. */
  sphere: string;
  land: string;
  graticule: string;
  equator: string;
  /** Where to write "Equator", or null when that spot is not on the map. */
  equatorLabel: [number, number] | null;
}

/** Where a point is drawn, or null when this projection cuts it off (the far side of a globe). */
export function sunMapXY(base: Pick<SunMapBase, 'projection'>, { lat, lon }: LatLon): [number, number] | null {
  if (!geoPath(base.projection)({ type: 'Point', coordinates: [lon, lat] })) return null;
  return base.projection([lon, lat]);
}

export function sunMapPoint(base: Pick<SunMapBase, 'projection'>, x: number, y: number): LatLon | null {
  const point = invertPoint(base.projection, x, y);
  return point ? { lon: point[0], lat: point[1] } : null;
}

/**
 * The fixed layers for one projection. A globe (azimuthal) view is centred on `centre`; flat
 * maps stay centred on Greenwich.
 */
export function renderSunMapBase(info: ProjectionInfo, land: MultiPolygon, centre: LatLon = { lat: 0, lon: 0 }): SunMapBase {
  const { projection, height } = fitProjection(info, info.family === 'Azimuthal' ? [centre.lon, centre.lat] : [0, 0]);
  const path = geoPath(projection);
  const equator = path({ type: 'LineString', coordinates: Array.from({ length: 361 }, (_, i) => [i - 180, 0]) }) ?? '';
  const middle = info.family === 'Azimuthal' ? centre.lon : 0;
  const spot = sunMapXY({ projection }, { lat: 0, lon: wrapLongitude(middle + (info.family === 'Azimuthal' ? -60 : -176)) });
  return {
    info,
    projection,
    height,
    sphere: path({ type: 'Sphere' }) ?? '',
    land: path(land) ?? '',
    graticule: path(geoGraticule().step([30, 30])()) ?? '',
    equator,
    equatorLabel: spot,
  };
}

/**
 * Night as nested shades: everywhere the Sun is below the horizon, then darker inside each
 * twilight limit (6°, 12°, 18° below). Each is a circle around the point opposite the Sun.
 */
export function nightShades(ms: number, base: Pick<SunMapBase, 'projection'>): string[] {
  const dark = antipodeOf(subsolarPoint(ms));
  const path = geoPath(base.projection);
  return [90, 84, 78, 72].map((radius) => path(geoCircle().center([dark.lon, dark.lat]).radius(radius).precision(1)()) ?? '');
}

export interface SunSample extends SunAngle {
  ms: number;
}

export function sunSeries({ start, end }: DayBounds, point: LatLon, stepMinutes = 10): SunSample[] {
  const step = Math.max(1, stepMinutes) * 60_000;
  const out: SunSample[] = [];
  for (let ms = start; ; ms = Math.min(end, ms + step)) {
    out.push({ ms, ...sunAngle(ms, point) });
    if (ms >= end) break;
  }
  return out;
}

export const CHART = { width: 640, height: 260, left: 40, right: 12, top: 10, bottom: 24 } as const;

export const chartX = (ms: number, { start, end }: DayBounds): number => CHART.left + ((ms - start) / (end - start)) * (CHART.width - CHART.left - CHART.right);
export const chartY = (elevation: number): number => CHART.top + ((90 - elevation) / 180) * (CHART.height - CHART.top - CHART.bottom);

export const elevationPath = (samples: readonly SunSample[], bounds: DayBounds): string =>
  samples.map((s, i) => `${i === 0 ? 'M' : 'L'}${chartX(s.ms, bounds).toFixed(1)} ${chartY(s.elevation).toFixed(1)}`).join('');

export const SKY_SIZE = 260;
export const SKY_RADIUS = 108;

/** Looking up: the zenith is the centre, the horizon the rim, north at the top, east at the right. */
export function skyXY({ azimuth, elevation }: SunAngle): [number, number] {
  const r = ((90 - Math.max(0, elevation)) / 90) * SKY_RADIUS;
  const a = (azimuth * Math.PI) / 180;
  return [SKY_SIZE / 2 + r * Math.sin(a), SKY_SIZE / 2 - r * Math.cos(a)];
}

/** The part of the day's path with the Sun above the horizon. */
export function skyPath(samples: readonly SunSample[]): string {
  let d = '';
  let drawing = false;
  for (const s of samples) {
    if (s.elevation < 0) {
      drawing = false;
      continue;
    }
    const [x, y] = skyXY(s);
    d += `${drawing ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    drawing = true;
  }
  return d;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** "05:43" in the zone, rounded to the nearest minute; "—" when there is no such event. */
export function clockTime(ms: number | null, zone: string): string {
  if (ms === null) return '—';
  const wall = wallTimeAt(Math.round(ms / 60_000) * 60_000, zone);
  return `${pad(wall.hour)}:${pad(wall.minute)}`;
}

export function dateIn(ms: number, zone: string): string {
  const wall = wallTimeAt(ms, zone);
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`;
}

/** "Paris time" for Europe/Paris; "local time" where the zone name has no place in it. */
export function zoneName(zone: string): string {
  if (zone === 'UTC' || zone.startsWith('Etc/')) return 'local time';
  return `${(zone.split('/').pop() ?? zone).replace(/_/g, ' ')} time`;
}

/** "15:40 Paris time (UTC+1)": the zone's own clock first, its offset in brackets. */
export const zonedTime = (ms: number, zone: string): string => `${clockTime(ms, zone)} ${zoneName(zone)} (${formatOffset(offsetMinutesAt(ms, zone))})`;

export const formatDuration = (minutes: number): string => `${Math.floor(minutes / 60)} h ${pad(minutes % 60)} min`;

export const SUN_DISC_RADIUS = 9;
export const SUN_GLOW_RADIUS = 30;

/** The Sun's rays around (x, y): twelve short strokes, alternately long and short. */
export function sunRays(x: number, y: number): string {
  let d = '';
  for (let i = 0; i < 12; i += 1) {
    const angle = (i * Math.PI) / 6;
    const outer = i % 2 === 0 ? 20 : 17;
    const at = (r: number) => `${(x + r * Math.cos(angle)).toFixed(1)} ${(y + r * Math.sin(angle)).toFixed(1)}`;
    d += `M${at(SUN_DISC_RADIUS + 3)}L${at(outer)}`;
  }
  return d;
}

/** Colour stops of the glow and disc, shared by the on-screen map and the downloaded one. */
export const SUN_COLORS = { core: '#fff6b0', disc: '#ffc21a', edge: '#f08c00' } as const;

export const sunMarkup = (x: number, y: number): string => {
  const at = `cx="${x.toFixed(1)}" cy="${y.toFixed(1)}"`;
  return (
    `<defs><radialGradient id="glow"><stop offset="0.25" stop-color="${SUN_COLORS.disc}" stop-opacity="0.75"/><stop offset="1" stop-color="${SUN_COLORS.disc}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="disc"><stop offset="0" stop-color="${SUN_COLORS.core}"/><stop offset="1" stop-color="${SUN_COLORS.disc}"/></radialGradient></defs>` +
    `<circle ${at} r="${SUN_GLOW_RADIUS}" fill="url(#glow)"/>` +
    `<path d="${sunRays(x, y)}" stroke="${SUN_COLORS.edge}" stroke-width="2.5" stroke-linecap="round"/>` +
    `<circle ${at} r="${SUN_DISC_RADIUS}" fill="url(#disc)" stroke="${SUN_COLORS.edge}" stroke-width="1.5"/>`
  );
};

export const MOON_RADIUS = 11;
export const MOON_COLORS = { lit: '#f4f1de', dark: '#4a5270', edge: '#ffffff' } as const;

const moonMarkup = (x: number, y: number, ms: number): string =>
  `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${MOON_RADIUS}" fill="${MOON_COLORS.dark}" stroke="${MOON_COLORS.edge}" stroke-width="1.2"/>` +
  `<path d="${moonLitPath(x, y, MOON_RADIUS, moonAt(ms))}" fill="${MOON_COLORS.lit}"/>`;

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The day/night map with the Sun, Moon and chosen place, as a standalone SVG. */
export function exportSunMapSvg(base: SunMapBase, ms: number, place: LatLon, caption: string): string {
  const spot = sunMapXY(base, place);
  const sun = sunMapXY(base, subsolarPoint(ms));
  const moon = sunMapXY(base, moonAt(ms).sublunar);
  const height = base.height;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SUN_MAP_WIDTH}" height="${height}" viewBox="0 0 ${SUN_MAP_WIDTH} ${height}" font-family="system-ui, sans-serif">`,
    `<title>${xml(caption)}</title>`,
    `<rect width="${SUN_MAP_WIDTH}" height="${height}" fill="#ffffff"/>`,
    `<path d="${base.sphere}" fill="#bfdcf0"/>`,
    `<path d="${base.graticule}" fill="none" stroke="#ffffff" stroke-opacity="0.6"/>`,
    `<path d="${base.land}" fill="#a9c795"/>`,
    ...nightShades(ms, base).map((d) => `<path d="${d}" fill="#0b1a33" fill-opacity="0.24"/>`),
    `<path d="${base.equator}" fill="none" stroke="#c0392b" stroke-width="1.2" stroke-dasharray="8 5"/>`,
    base.equatorLabel
      ? `<text x="${base.equatorLabel[0].toFixed(1)}" y="${(base.equatorLabel[1] - 5).toFixed(1)}" font-size="12" fill="#0f151c" stroke="#ffffff" stroke-width="3" paint-order="stroke">Equator</text>`
      : '',
    sun ? sunMarkup(sun[0], sun[1]) : '',
    moon ? moonMarkup(moon[0], moon[1], ms) : '',
    spot ? `<circle cx="${spot[0].toFixed(1)}" cy="${spot[1].toFixed(1)}" r="6" fill="#b3261e" stroke="#ffffff" stroke-width="2"/>` : '',
    `<text x="12" y="${height - 12}" font-size="14" fill="#0f151c" stroke="#ffffff" stroke-width="3" paint-order="stroke">${xml(caption)}</text>`,
    '</svg>',
  ].join('');
}
