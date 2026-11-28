import type { LatLon } from './geoCoordinates';
import { wrapLongitude } from './geodesy';
import type { DayBounds, SunAngle } from './solar';

/**
 * Where the Moon is and how much of it is lit, from the largest terms of the lunar theory in
 * Meeus, "Astronomical Algorithms". Good to a few tenths of a degree, so rise and set times to
 * within a few minutes. Pure arithmetic: no network, no tables.
 */

const RAD = Math.PI / 180;
const MINUTE = 60_000;
const DAY = 86_400_000;
const EARTH_RADIUS_KM = 6378.14;

export interface Moon {
  /** The point with the Moon straight overhead. */
  sublunar: LatLon;
  /** Centre to centre, km. */
  distance: number;
  /** Fraction of the face lit, 0 to 1. */
  illumination: number;
  /** Degrees the Moon is ahead of the Sun: 0 new, 90 first quarter, 180 full, 270 last quarter. */
  phaseAngle: number;
}

const mod = (v: number, n: number): number => ((v % n) + n) % n;

export function moonAt(ms: number): Moon {
  const d = ms / DAY + 2440587.5 - 2451545;
  const meanLongitude = 218.316 + 13.176396 * d;
  const D = (297.85 + 12.190749 * d) * RAD;
  const sun = (357.529 + 0.98560028 * d) * RAD;
  const M = (134.963 + 13.064993 * d) * RAD;
  const F = (93.272 + 13.22935 * d) * RAD;
  const longitude =
    meanLongitude +
    6.289 * Math.sin(M) +
    1.274 * Math.sin(2 * D - M) +
    0.658 * Math.sin(2 * D) +
    0.214 * Math.sin(2 * M) -
    0.186 * Math.sin(sun) -
    0.114 * Math.sin(2 * F) +
    0.059 * Math.sin(2 * D - 2 * M) +
    0.057 * Math.sin(2 * D - sun - M) +
    0.053 * Math.sin(2 * D + M) +
    0.046 * Math.sin(2 * D - sun) -
    0.041 * Math.sin(sun - M) -
    0.035 * Math.sin(D) -
    0.031 * Math.sin(sun + M);
  const latitude =
    5.128 * Math.sin(F) +
    0.281 * Math.sin(M + F) +
    0.278 * Math.sin(M - F) +
    0.173 * Math.sin(2 * D - F) +
    0.055 * Math.sin(2 * D + F - M) +
    0.046 * Math.sin(2 * D - F - M) +
    0.033 * Math.sin(2 * D + F);
  const distance = 385001 - 20905 * Math.cos(M) - 3699 * Math.cos(2 * D - M) - 2956 * Math.cos(2 * D) - 570 * Math.cos(2 * M);

  const l = longitude * RAD;
  const b = latitude * RAD;
  const obliquity = (23.4393 - 3.563e-7 * d) * RAD;
  const declination = Math.asin(Math.sin(b) * Math.cos(obliquity) + Math.cos(b) * Math.sin(obliquity) * Math.sin(l));
  const ascension = Math.atan2(Math.sin(l) * Math.cos(obliquity) - Math.tan(b) * Math.sin(obliquity), Math.cos(l)) / RAD;
  const siderealTime = 280.46061837 + 360.98564736629 * d;

  // The Sun's ecliptic longitude, from its mean elements (enough for a phase).
  const sunLongitude = 280.459 + 0.98564736 * d + 1.915 * Math.sin(sun) + 0.02 * Math.sin(2 * sun);
  const phaseAngle = mod(longitude - sunLongitude, 360);
  const illumination = (1 - Math.cos(b) * Math.cos(phaseAngle * RAD)) / 2;

  return { sublunar: { lat: declination / RAD, lon: wrapLongitude(mod(ascension - siderealTime, 360)) }, distance, illumination, phaseAngle };
}

/** Elevation and compass bearing of the Moon from a place (geocentric, like the rise threshold). */
export function moonAngle(ms: number, { lat, lon }: LatLon): SunAngle {
  const { sublunar } = moonAt(ms);
  const h = (lon - sublunar.lon) * RAD;
  const phi = lat * RAD;
  const delta = sublunar.lat * RAD;
  const sine = Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h);
  const azimuth = Math.atan2(-Math.sin(h) * Math.cos(delta), Math.cos(phi) * Math.sin(delta) - Math.sin(phi) * Math.cos(delta) * Math.cos(h)) / RAD;
  return { elevation: Math.asin(Math.max(-1, Math.min(1, sine))) / RAD, azimuth: mod(azimuth, 360) };
}

/** How far above (+) or below the rise/set threshold the Moon is: parallax and refraction allowed for. */
function aboveHorizon(ms: number, place: LatLon): number {
  const parallax = Math.asin(EARTH_RADIUS_KM / moonAt(ms).distance) / RAD;
  return moonAngle(ms, place).elevation - (0.7275 * parallax - 0.5667);
}

export interface MoonDay {
  rise: number | null;
  set: number | null;
  state: 'normal' | 'up-all-day' | 'down-all-day';
}

/** Moonrise and moonset within one local day. About one day a month has no rise, or no set. */
export function moonDay({ start, end }: DayBounds, place: LatLon): MoonDay {
  const step = 10 * MINUTE;
  let rise: number | null = null;
  let set: number | null = null;
  let previousMs = start;
  let previous = aboveHorizon(start, place);
  const first = previous;
  for (let ms = Math.min(end, start + step); previousMs < end; ms = Math.min(end, ms + step)) {
    const value = aboveHorizon(ms, place);
    if (value >= 0 !== previous >= 0) {
      let lo = previousMs;
      let hi = ms;
      while (hi - lo > 1000) {
        const mid = (lo + hi) / 2;
        if (aboveHorizon(mid, place) >= 0 === previous >= 0) lo = mid;
        else hi = mid;
      }
      if (value >= 0) rise ??= hi;
      else set = hi;
    }
    previous = value;
    previousMs = ms;
  }
  const crosses = rise !== null || set !== null;
  return { rise, set, state: crosses ? 'normal' : first >= 0 ? 'up-all-day' : 'down-all-day' };
}

export function phaseName(phaseAngle: number): string {
  const a = mod(phaseAngle, 360);
  if (a < 6 || a > 354) return 'New moon';
  if (a < 84) return 'Waxing crescent';
  if (a <= 96) return 'First quarter';
  if (a < 174) return 'Waxing gibbous';
  if (a <= 186) return 'Full moon';
  if (a < 264) return 'Waning gibbous';
  if (a <= 276) return 'Last quarter';
  return 'Waning crescent';
}

/**
 * The lit part of a Moon drawn at (x, y) with radius r, as seen from the northern hemisphere:
 * lit on the right while waxing. Empty at new moon.
 */
export function moonLitPath(x: number, y: number, r: number, { illumination, phaseAngle }: Pick<Moon, 'illumination' | 'phaseAngle'>): string {
  if (illumination < 0.005) return '';
  const waxing = mod(phaseAngle, 360) < 180;
  const gibbous = illumination > 0.5;
  const terminator = r * Math.abs(1 - 2 * illumination);
  const limb = waxing ? 1 : 0;
  const inner = gibbous === waxing ? 1 : 0;
  const f = (v: number) => Number(v.toFixed(2));
  return `M${f(x)} ${f(y - r)}A${r} ${r} 0 0 ${limb} ${f(x)} ${f(y + r)}A${f(terminator)} ${r} 0 0 ${inner} ${f(x)} ${f(y - r)}Z`;
}
