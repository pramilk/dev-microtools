import {
  Body,
  GeoVector,
  NextGlobalSolarEclipse,
  NextLocalSolarEclipse,
  Observer,
  RotateVector,
  Rotation_EQJ_EQD,
  SearchGlobalSolarEclipse,
  SearchLocalSolarEclipse,
  SiderealTime,
  MakeTime,
  type LocalSolarEclipseInfo,
} from 'astronomy-engine';
import type { LatLon } from './geoCoordinates';
import { wrapLongitude } from './geodesy';

/**
 * Solar eclipses: when they happen, where the Moon's shadow falls and what is seen from a place.
 * The Sun and Moon positions come from astronomy-engine (about an arcminute); the shadow geometry
 * on the WGS 84 ellipsoid is done here. Pure: no DOM.
 */

const RAD = Math.PI / 180;
const AU_KM = 149_597_870.7;
const SUN_RADIUS_KM = 695_700;
const MOON_RADIUS_KM = 1737.4;
const A = 6378.137;
const B = 6356.752314245;
const E2 = 1 - (B * B) / (A * A);
const MINUTE = 60_000;
const HOUR = 3_600_000;
/** The penumbra is on the Earth for no longer than this either side of greatest eclipse. */
const HALF_WINDOW = 3.5 * HOUR;

type Vec = [number, number, number];

export type EclipseKind = 'partial' | 'annular' | 'total';

export interface Eclipse {
  /** The date of greatest eclipse, "2024-04-08". */
  id: string;
  /** Greatest eclipse, ms since 1970 UTC. */
  peak: number;
  kind: EclipseKind;
  /** Where the shadow axis meets the ground at greatest eclipse; null for a partial eclipse. */
  greatest: LatLon | null;
}

const kindOf = (kind: string): EclipseKind => (kind === 'total' ? 'total' : kind === 'annular' ? 'annular' : 'partial');

/** Every solar eclipse whose greatest moment falls in the years given (inclusive). */
export function listEclipses(fromYear: number, toYear: number): Eclipse[] {
  const out: Eclipse[] = [];
  let info = SearchGlobalSolarEclipse(new Date(Date.UTC(fromYear, 0, 1)));
  while (info.peak.date.getUTCFullYear() <= toYear) {
    const { latitude, longitude } = info;
    out.push({
      id: info.peak.date.toISOString().slice(0, 10),
      peak: info.peak.date.getTime(),
      kind: kindOf(info.kind),
      greatest: latitude === undefined || longitude === undefined ? null : { lat: latitude, lon: longitude },
    });
    info = NextGlobalSolarEclipse(info.peak);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Vectors, Earth-fixed, in km
// ---------------------------------------------------------------------------------------------

export interface SkyState {
  sun: Vec;
  moon: Vec;
}

function earthFixed(body: Body, ms: number): Vec {
  const time = MakeTime(new Date(ms));
  const v = RotateVector(Rotation_EQJ_EQD(time), GeoVector(body, time, true));
  const turn = SiderealTime(time) * 15 * RAD;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  return [(v.x * c + v.y * s) * AU_KM, (v.y * c - v.x * s) * AU_KM, v.z * AU_KM];
}

export const skyAt = (ms: number): SkyState => ({ sun: earthFixed(Body.Sun, ms), moon: earthFixed(Body.Moon, ms) });

export interface Ground {
  position: Vec;
  up: Vec;
}

export function groundAt({ lat, lon }: LatLon): Ground {
  const phi = lat * RAD;
  const lambda = lon * RAD;
  const up: Vec = [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
  const n = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  return { position: [n * up[0], n * up[1], n * (1 - E2) * up[2]], up };
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec): number => Math.sqrt(dot(a, a));

export interface Sighting {
  /** Angular radii and the separation of centres, radians. */
  sunRadius: number;
  moonRadius: number;
  separation: number;
  /** Sine of the Sun's height above the horizon. */
  sunUp: number;
}

export function sighting(sky: SkyState, ground: Ground): Sighting {
  const s = sub(sky.sun, ground.position);
  const m = sub(sky.moon, ground.position);
  const ds = length(s);
  const dm = length(m);
  const cos = Math.max(-1, Math.min(1, dot(s, m) / (ds * dm)));
  return { sunRadius: Math.asin(SUN_RADIUS_KM / ds), moonRadius: Math.asin(MOON_RADIUS_KM / dm), separation: Math.acos(cos), sunUp: dot(s, ground.up) / ds };
}

/** The fraction of the Sun's disc hidden by the Moon, 0 to 1. */
export function obscuration({ sunRadius: r, moonRadius: R, separation: d }: Sighting): number {
  if (d >= r + R) return 0;
  if (d <= Math.abs(R - r)) return R >= r ? 1 : (R * R) / (r * r);
  const a = r * r * Math.acos((d * d + r * r - R * R) / (2 * d * r));
  const b = R * R * Math.acos((d * d + R * R - r * r) / (2 * d * R));
  const c = 0.5 * Math.sqrt((-d + r + R) * (d + r - R) * (d - r + R) * (d + r + R));
  return (a + b - c) / (Math.PI * r * r);
}

/** Positive inside the central path: the Moon wholly on the Sun, or wholly covering it. */
const centrality = (s: Sighting): number => Math.abs(s.moonRadius - s.sunRadius) - s.separation;

// ---------------------------------------------------------------------------------------------
// Coverage of the whole Earth
// ---------------------------------------------------------------------------------------------

export interface Grid {
  columns: number;
  rows: number;
  /** Degrees between samples. Row 0 is at 90° north, column 0 at 180° west. */
  step: number;
  /** Greatest obscuration seen with the Sun up, 0 to 1, row by row. */
  values: number[];
}

function emptyGrid(step: number): Grid {
  const columns = Math.round(360 / step) + 1;
  const rows = Math.round(180 / step) + 1;
  return { columns, rows, step, values: new Array<number>(columns * rows).fill(0) };
}

function addSky(grid: Grid, grounds: readonly Ground[], sky: SkyState): void {
  grounds.forEach((ground, i) => {
    const s = sighting(sky, ground);
    // A little below the horizon still counts: refraction shows the Sun slightly early.
    if (s.sunUp < -0.01) return;
    const covered = obscuration(s);
    if (covered > (grid.values[i] ?? 0)) grid.values[i] = covered;
  });
}

function groundsOf(grid: Grid): Ground[] {
  const out: Ground[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) out.push(groundAt({ lat: 90 - row * grid.step, lon: column * grid.step - 180 }));
  }
  return out;
}

/** The most of the Sun each part of the world sees covered during the whole eclipse. */
export function coverageGrid(eclipse: Pick<Eclipse, 'peak'>, step = 2): Grid {
  const grid = emptyGrid(step);
  const grounds = groundsOf(grid);
  for (let ms = eclipse.peak - HALF_WINDOW; ms <= eclipse.peak + HALF_WINDOW; ms += 6 * MINUTE) addSky(grid, grounds, skyAt(ms));
  return grid;
}

/** The shadow as it lies at one instant. */
export function instantGrid(ms: number, step = 2): Grid {
  const grid = emptyGrid(step);
  addSky(grid, groundsOf(grid), skyAt(ms));
  return grid;
}

// ---------------------------------------------------------------------------------------------
// The central path
// ---------------------------------------------------------------------------------------------

/** Where the line from the Sun through the Moon first meets the ellipsoid, or null if it misses. */
export function axisPoint({ sun, moon }: SkyState): LatLon | null {
  const stretch = A / B;
  const o: Vec = [moon[0], moon[1], moon[2] * stretch];
  const along = sub(moon, sun);
  const raw: Vec = [along[0], along[1], along[2] * stretch];
  const n = length(raw);
  const d: Vec = [raw[0] / n, raw[1] / n, raw[2] / n];
  const half = dot(o, d);
  const disc = half * half - (dot(o, o) - A * A);
  if (disc < 0) return null;
  const t = -half - Math.sqrt(disc);
  if (t < 0) return null;
  const x = o[0] + t * d[0];
  const y = o[1] + t * d[1];
  const z = (o[2] + t * d[2]) / stretch;
  return { lat: Math.atan2(z, (1 - E2) * Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD };
}

export interface PathPoint {
  ms: number;
  centre: LatLon;
  /** The edges of the path of totality or annularity. */
  north: LatLon;
  south: LatLon;
  /** Across the path, km. */
  width: number;
}

const KM_PER_DEGREE = 111.195;

const offset = ({ lat, lon }: LatLon, bearing: number, km: number): LatLon => {
  const dLat = (km * Math.cos(bearing)) / KM_PER_DEGREE;
  const dLon = (km * Math.sin(bearing)) / (KM_PER_DEGREE * Math.max(0.05, Math.cos(lat * RAD)));
  return { lat: Math.max(-90, Math.min(90, lat + dLat)), lon: wrapLongitude(lon + dLon) };
};

/** Centre line and edges of the total or annular path, a point every `stepMinutes`. */
export function centralPath(eclipse: Pick<Eclipse, 'peak'>, stepMinutes = 3): PathPoint[] {
  const centres: { ms: number; centre: LatLon }[] = [];
  for (let ms = eclipse.peak - HALF_WINDOW; ms <= eclipse.peak + HALF_WINDOW; ms += stepMinutes * MINUTE) {
    const centre = axisPoint(skyAt(ms));
    if (centre) centres.push({ ms, centre });
  }
  // The shadow's motion, sampled finely around each point, for testing whether a spot is reached.
  return centres.map(({ ms, centre }, i) => {
    const before = centres[Math.max(0, i - 1)]?.centre ?? centre;
    const after = centres[Math.min(centres.length - 1, i + 1)]?.centre ?? centre;
    const heading = Math.atan2(wrapLongitude(after.lon - before.lon) * Math.cos(centre.lat * RAD), after.lat - before.lat);
    const skies = [-6, -4, -2, -1, 0, 1, 2, 4, 6].map((m) => skyAt(ms + m * MINUTE));
    const reached = (point: LatLon) => {
      const ground = groundAt(point);
      return skies.some((sky) => centrality(sighting(sky, ground)) > 0);
    };
    const edge = (side: number): number => {
      let lo = 0;
      let hi = 1000;
      for (let k = 0; k < 12; k += 1) {
        const mid = (lo + hi) / 2;
        if (reached(offset(centre, side, mid))) lo = mid;
        else hi = mid;
      }
      return lo;
    };
    const left = heading - Math.PI / 2;
    const right = heading + Math.PI / 2;
    const a = edge(left);
    const b = edge(right);
    const first = offset(centre, left, a);
    const second = offset(centre, right, b);
    const [north, south] = first.lat >= second.lat ? [first, second] : [second, first];
    return { ms, centre, north, south, width: a + b };
  });
}

// ---------------------------------------------------------------------------------------------
// From one place
// ---------------------------------------------------------------------------------------------

export interface Contact {
  ms: number;
  /** The Sun's height then, degrees; negative means it happens below the horizon. */
  altitude: number;
}

export interface LocalEclipse {
  kind: EclipseKind;
  /** Fraction of the Sun's area covered at maximum. */
  obscuration: number;
  start: Contact;
  /** Start of totality or annularity, if the place is in the central path. */
  centralStart: Contact | null;
  max: Contact;
  centralEnd: Contact | null;
  end: Contact;
}

const contact = (e: { time: { date: Date }; altitude: number }): Contact => ({ ms: e.time.date.getTime(), altitude: e.altitude });

function fromInfo(info: LocalSolarEclipseInfo): LocalEclipse {
  return {
    kind: kindOf(info.kind),
    obscuration: info.obscuration,
    start: contact(info.partial_begin),
    centralStart: info.total_begin ? contact(info.total_begin) : null,
    max: contact(info.peak),
    centralEnd: info.total_end ? contact(info.total_end) : null,
    end: contact(info.partial_end),
  };
}

const observerAt = ({ lat, lon }: LatLon): Observer => new Observer(lat, lon, 0);

/** What a place sees of one eclipse, or null when it sees nothing of it. */
export function localEclipse(eclipse: Pick<Eclipse, 'peak'>, place: LatLon): LocalEclipse | null {
  const info = SearchLocalSolarEclipse(new Date(eclipse.peak - 48 * HOUR), observerAt(place));
  if (Math.abs(info.peak.time.date.getTime() - eclipse.peak) > 12 * HOUR) return null;
  const local = fromInfo(info);
  return local.start.altitude > 0 || local.max.altitude > 0 || local.end.altitude > 0 ? local : null;
}

/** The next solar eclipses a place sees any of with the Sun up, up to the end of `untilYear`. */
export function upcomingSolar(place: LatLon, afterMs: number, count: number, untilYear: number): LocalEclipse[] {
  const observer = observerAt(place);
  const out: LocalEclipse[] = [];
  // Starting a few hours back keeps an eclipse that is still in progress.
  let info = SearchLocalSolarEclipse(new Date(afterMs - 6 * HOUR), observer);
  while (out.length < count && info.peak.time.date.getUTCFullYear() <= untilYear) {
    const local = fromInfo(info);
    const visible = local.start.altitude > 0 || local.max.altitude > 0 || local.end.altitude > 0;
    if (visible && local.end.ms > afterMs) out.push(local);
    info = NextLocalSolarEclipse(info.peak.time, observer);
  }
  return out;
}

/** The next time a place sees totality (or annularity), searching up to `limit` of its eclipses. */
export function nextCentral(place: LatLon, afterMs: number, kind: 'total' | 'annular' = 'total', limit = 1500): LocalEclipse | null {
  const observer = observerAt(place);
  let info = SearchLocalSolarEclipse(new Date(afterMs), observer);
  for (let i = 0; i < limit; i += 1) {
    if (info.kind === kind && info.peak.altitude > 0) return fromInfo(info);
    info = NextLocalSolarEclipse(info.peak.time, observer);
  }
  return null;
}

export interface DiscView {
  /** The Moon's centre relative to the Sun's, in Sun radii: right and up as you face the Sun. */
  x: number;
  y: number;
  /** The Moon's radius in Sun radii. */
  radius: number;
}

/** How the two discs look from a place at an instant. */
export function discView(ms: number, place: LatLon): DiscView {
  const sky = skyAt(ms);
  const ground = groundAt(place);
  const s = sub(sky.sun, ground.position);
  const m = sub(sky.moon, ground.position);
  const sunDir: Vec = [s[0] / length(s), s[1] / length(s), s[2] / length(s)];
  const moonDir: Vec = [m[0] / length(m), m[1] / length(m), m[2] / length(m)];
  // "Right" is horizontal, 90° clockwise of the Sun's bearing; "up" completes the frame.
  const u = ground.up;
  const cross: Vec = [sunDir[1] * u[2] - sunDir[2] * u[1], sunDir[2] * u[0] - sunDir[0] * u[2], sunDir[0] * u[1] - sunDir[1] * u[0]];
  const n = length(cross) || 1;
  const right: Vec = [cross[0] / n, cross[1] / n, cross[2] / n];
  const up: Vec = [right[1] * sunDir[2] - right[2] * sunDir[1], right[2] * sunDir[0] - right[0] * sunDir[2], right[0] * sunDir[1] - right[1] * sunDir[0]];
  const seen = sighting(sky, ground);
  const offsetVec = sub(moonDir, sunDir);
  return { x: dot(offsetVec, right) / seen.sunRadius, y: dot(offsetVec, up) / seen.sunRadius, radius: seen.moonRadius / seen.sunRadius };
}
