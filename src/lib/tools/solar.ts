import type { LatLon } from './geoCoordinates';
import { wrapLongitude } from './geodesy';
import { instantForWallTime } from './timeZone';

/**
 * Where the Sun is, from the NOAA solar calculator's equations (after Meeus, "Astronomical
 * Algorithms"). Good to about a minute for sunrise and sunset between 1900 and 2100 away from
 * the poles. Pure arithmetic: no network and no tables.
 */

const RAD = Math.PI / 180;
const MINUTE = 60_000;
const DAY = 86_400_000;

export interface SunPosition {
  /** Degrees. */
  declination: number;
  /** Minutes by which a sundial is ahead of a clock keeping mean solar time. */
  equationOfTime: number;
}

export function sunPosition(ms: number): SunPosition {
  const t = (ms / DAY + 2440587.5 - 2451545) / 36525;
  const meanLong = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const anomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const centre =
    Math.sin(anomaly * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * anomaly * RAD) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * anomaly * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const apparentLong = meanLong + centre - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(omega * RAD);
  const declination = Math.asin(Math.sin(obliquity * RAD) * Math.sin(apparentLong * RAD)) / RAD;
  const y = Math.tan((obliquity / 2) * RAD) ** 2;
  const equationOfTime =
    (4 / RAD) *
    (y * Math.sin(2 * meanLong * RAD) -
      2 * eccentricity * Math.sin(anomaly * RAD) +
      4 * eccentricity * y * Math.sin(anomaly * RAD) * Math.cos(2 * meanLong * RAD) -
      0.5 * y * y * Math.sin(4 * meanLong * RAD) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * anomaly * RAD));
  return { declination, equationOfTime };
}

/** The point with the Sun straight overhead. */
export function subsolarPoint(ms: number): LatLon {
  const { declination, equationOfTime } = sunPosition(ms);
  const utcMinutes = (((ms % DAY) + DAY) % DAY) / MINUTE;
  return { lat: declination, lon: wrapLongitude(-(utcMinutes + equationOfTime - 720) / 4) };
}

export interface SunAngle {
  /** Degrees above the horizon (geometric, without refraction). */
  elevation: number;
  /** Compass bearing to the Sun, degrees clockwise from north. */
  azimuth: number;
}

export function sunAngle(ms: number, { lat, lon }: LatLon): SunAngle {
  const sun = subsolarPoint(ms);
  const h = (lon - sun.lon) * RAD;
  const phi = lat * RAD;
  const delta = sun.lat * RAD;
  const sine = Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h);
  const azimuth = Math.atan2(-Math.sin(h) * Math.cos(delta), Math.cos(phi) * Math.sin(delta) - Math.sin(phi) * Math.cos(delta) * Math.cos(h)) / RAD;
  return { elevation: Math.asin(Math.max(-1, Math.min(1, sine))) / RAD, azimuth: (azimuth + 360) % 360 };
}

/** The Sun's upper limb touches the horizon, allowing for refraction. */
export const SUNRISE_ELEVATION = -0.833;

export type Phase = 'Daylight' | 'Civil twilight' | 'Nautical twilight' | 'Astronomical twilight' | 'Night';

export function phaseOf(elevation: number): Phase {
  if (elevation >= SUNRISE_ELEVATION) return 'Daylight';
  if (elevation >= -6) return 'Civil twilight';
  if (elevation >= -12) return 'Nautical twilight';
  if (elevation >= -18) return 'Astronomical twilight';
  return 'Night';
}

export interface DayBounds {
  start: number;
  end: number;
}

/**
 * The instants at which a calendar date ("2026-06-21") starts and ends in a zone — 23 or 25
 * hours apart on a clock-change day. Null for a date that is not real.
 */
export function dayBounds(date: string, zone: string): DayBounds | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (y < 1000 || utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) return null;
  const midnight = (day: Date): number => {
    const wall = { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate(), hour: 0, minute: 0, second: 0 };
    // A few zones skip midnight itself when clocks go forward.
    return instantForWallTime(wall, zone) ?? instantForWallTime({ ...wall, hour: 1 }, zone) ?? day.getTime();
  };
  return { start: midnight(utc), end: midnight(new Date(utc.getTime() + DAY)) };
}

export interface Crossing {
  /** First time the Sun climbs through the threshold in the day, or null. */
  up: number | null;
  /** Last time it sinks through it, or null. */
  down: number | null;
}

export interface SunDay {
  sunrise: number | null;
  sunset: number | null;
  civil: Crossing;
  nautical: Crossing;
  astronomical: Crossing;
  /** When the Sun crosses the meridian, or null if that falls outside the day. */
  noon: number | null;
  noonElevation: number | null;
  /** Minutes with the Sun above the horizon. */
  daylightMinutes: number;
  state: 'normal' | 'up-all-day' | 'down-all-day';
}

const STEP = 5 * MINUTE;

/** Narrows a sign change of `f` between a and b to the nearest second. */
function bisect(f: (ms: number) => number, a: number, b: number): number {
  let lo = a;
  let hi = b;
  const rising = f(a) < 0;
  while (hi - lo > 1000) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0 === rising) lo = mid;
    else hi = mid;
  }
  return Math.round(hi / 1000) * 1000;
}

/**
 * Everything the Sun does in one day at a place. Found by sampling and bisecting rather than by
 * the hour-angle formula, so polar day and night, clock changes and events either side of
 * midnight all come out right.
 */
export function sunDay({ start, end }: DayBounds, point: LatLon): SunDay {
  const hourAngle = (ms: number) => wrapLongitude(point.lon - subsolarPoint(ms).lon);
  const samples: { ms: number; elevation: number; hourAngle: number }[] = [];
  for (let ms = start; ; ms = Math.min(end, ms + STEP)) {
    samples.push({ ms, elevation: sunAngle(ms, point).elevation, hourAngle: hourAngle(ms) });
    if (ms >= end) break;
  }

  const crossing = (threshold: number): Crossing & { above: number } => {
    const f = (ms: number) => sunAngle(ms, point).elevation - threshold;
    let up: number | null = null;
    let down: number | null = null;
    let above = 0;
    for (let i = 1; i < samples.length; i += 1) {
      const a = samples[i - 1];
      const b = samples[i];
      if (!a || !b) continue;
      const before = a.elevation >= threshold;
      const after = b.elevation >= threshold;
      if (before && after) above += b.ms - a.ms;
      if (before === after) continue;
      const at = bisect(f, a.ms, b.ms);
      if (after) {
        up ??= at;
        above += b.ms - at;
      } else {
        down = at;
        above += at - a.ms;
      }
    }
    return { up, down, above };
  };

  let noon: number | null = null;
  for (let i = 1; i < samples.length; i += 1) {
    const a = samples[i - 1];
    const b = samples[i];
    // The hour angle goes from negative to positive as the Sun crosses the meridian.
    if (a && b && a.hourAngle < 0 && b.hourAngle >= 0) {
      noon = bisect(hourAngle, a.ms, b.ms);
      break;
    }
  }

  const horizon = crossing(SUNRISE_ELEVATION);
  const crosses = horizon.up !== null || horizon.down !== null;
  const pick = (c: Crossing): Crossing => ({ up: c.up, down: c.down });
  return {
    sunrise: horizon.up,
    sunset: horizon.down,
    civil: pick(crossing(-6)),
    nautical: pick(crossing(-12)),
    astronomical: pick(crossing(-18)),
    noon,
    noonElevation: noon === null ? null : sunAngle(noon, point).elevation,
    daylightMinutes: Math.round(horizon.above / MINUTE),
    state: crosses ? 'normal' : (samples[0]?.elevation ?? 0) >= SUNRISE_ELEVATION ? 'up-all-day' : 'down-all-day',
  };
}
