import { NextLunarEclipse, SearchLunarEclipse, type LunarEclipseInfo } from 'astronomy-engine';
import { type Ground, type Grid, groundAt, skyAt, upcomingSolar } from './eclipse';
import type { LatLon } from './geoCoordinates';

/**
 * Lunar eclipses: when they happen, who has the Moon above the horizon for them, and how the Moon
 * crosses the Earth's shadow. Also the combined list of eclipses to come at one place. Pure: no DOM.
 */

const RAD = Math.PI / 180;
const MINUTE = 60_000;
const HOUR = 3_600_000;
const EARTH_KM = 6378.137;
const SUN_KM = 695_700;
const MOON_KM = 1737.4;
/** Refraction lifts the Moon about half a degree, so a little below the horizon still counts. */
const HORIZON = -0.01;

export type LunarKind = 'penumbral' | 'partial' | 'total';

export interface Span {
  start: number;
  end: number;
}

export interface LunarEclipse {
  /** The date of greatest eclipse, "2025-03-14". */
  id: string;
  /** Greatest eclipse, ms since 1970 UTC. */
  peak: number;
  kind: LunarKind;
  /** The fraction of the Moon's disc inside the dark central shadow at most, 0 to 1. */
  coverage: number;
  penumbral: Span;
  partial: Span | null;
  total: Span | null;
}

function fromInfo(info: LunarEclipseInfo): LunarEclipse {
  const peak = info.peak.date.getTime();
  const span = (halfMinutes: number): Span => ({ start: peak - halfMinutes * MINUTE, end: peak + halfMinutes * MINUTE });
  return {
    id: info.peak.date.toISOString().slice(0, 10),
    peak,
    kind: info.kind === 'total' ? 'total' : info.kind === 'partial' ? 'partial' : 'penumbral',
    coverage: info.obscuration,
    penumbral: span(info.sd_penum),
    partial: info.sd_partial > 0 ? span(info.sd_partial) : null,
    total: info.sd_total > 0 ? span(info.sd_total) : null,
  };
}

/** Every lunar eclipse whose greatest moment falls in the years given (inclusive). */
export function listLunarEclipses(fromYear: number, toYear: number): LunarEclipse[] {
  const out: LunarEclipse[] = [];
  let info = SearchLunarEclipse(new Date(Date.UTC(fromYear, 0, 1)));
  while (info.peak.date.getUTCFullYear() <= toYear) {
    out.push(fromInfo(info));
    info = NextLunarEclipse(info.peak);
  }
  return out;
}

type Vec = readonly [number, number, number];

const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec): number => Math.sqrt(dot(a, a));
const unit = (a: Vec): Vec => {
  const n = length(a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Sine of the Moon's height above the horizon at a spot. */
function heightSine(moon: Vec, ground: Ground): number {
  const to: Vec = [moon[0] - ground.position[0], moon[1] - ground.position[1], moon[2] - ground.position[2]];
  return dot(to, ground.up) / length(to);
}

/** The Moon's height in degrees at a place and time. */
export const moonAltitude = (ms: number, place: LatLon): number => Math.asin(heightSine(skyAt(ms).moon, groundAt(place))) / RAD;

const below = ([x, y, z]: Vec): LatLon => ({ lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD });

/** Where the Moon is straight overhead. */
export const sublunarPoint = (ms: number): LatLon => below(skyAt(ms).moon);

/** Where the Sun is straight overhead. */
export const subsolarPoint = (ms: number): LatLon => below(skyAt(ms).sun);

function gridOver(times: readonly number[], step: number): Grid {
  const columns = Math.round(360 / step) + 1;
  const rows = Math.round(180 / step) + 1;
  const moons = times.map((ms) => skyAt(ms).moon);
  const values: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const ground = groundAt({ lat: 90 - row * step, lon: column * step - 180 });
      values.push(moons.filter((moon) => heightSine(moon, ground) > HORIZON).length / moons.length);
    }
  }
  return { columns, rows, step, values };
}

const samples = ({ start, end }: Span, count: number): number[] => Array.from({ length: count + 1 }, (_, i) => start + ((end - start) * i) / count);

/** For each part of the world, the share of the eclipse (0 to 1) for which the Moon is up. */
export const visibilityGrid = (eclipse: Pick<LunarEclipse, 'penumbral'>, step = 2): Grid => gridOver(samples(eclipse.penumbral, 24), step);

/** Where the Moon is up at one instant: 1 or 0. */
export const moonUpGrid = (ms: number, step = 2): Grid => gridOver([ms], step);

export interface MoonContact {
  label: string;
  ms: number;
  /** The Moon's height then, degrees. */
  altitude: number;
}

export interface LocalLunarEclipse {
  /** How much of the eclipse happens with the Moon above the horizon. */
  seen: 'whole' | 'part';
  /** The deepest stage that happens with the Moon up. */
  deepest: LunarKind;
  contacts: MoonContact[];
}

/** What a place sees of one lunar eclipse, or null when the Moon is down throughout. */
export function localLunarEclipse(eclipse: LunarEclipse, place: LatLon): LocalLunarEclipse | null {
  const ground = groundAt(place);
  const upDuring = (span: Span | null): boolean[] =>
    span ? samples(span, Math.max(2, Math.ceil((span.end - span.start) / (5 * MINUTE)))).map((ms) => heightSine(skyAt(ms).moon, ground) > HORIZON) : [];
  const whole = upDuring(eclipse.penumbral);
  if (!whole.some(Boolean)) return null;
  const deepest: LunarKind = upDuring(eclipse.total).some(Boolean) ? 'total' : upDuring(eclipse.partial).some(Boolean) ? 'partial' : 'penumbral';
  const at = (label: string, ms: number): MoonContact => ({ label, ms, altitude: moonAltitude(ms, place) });
  const contacts = [
    at('Penumbral eclipse starts', eclipse.penumbral.start),
    ...(eclipse.partial ? [at('Partial eclipse starts', eclipse.partial.start)] : []),
    ...(eclipse.total ? [at('Totality starts', eclipse.total.start)] : []),
    at('Maximum', eclipse.peak),
    ...(eclipse.total ? [at('Totality ends', eclipse.total.end)] : []),
    ...(eclipse.partial ? [at('Partial eclipse ends', eclipse.partial.end)] : []),
    at('Penumbral eclipse ends', eclipse.penumbral.end),
  ];
  return { seen: whole.every(Boolean) ? 'whole' : 'part', deepest, contacts };
}

export interface ShadowView {
  /** The Moon's centre from the shadow's centre, in Moon radii: right and up, with north up. */
  x: number;
  y: number;
  /** Radii of the dark and faint parts of the Earth's shadow, in Moon radii. */
  umbra: number;
  penumbra: number;
}

/** The Moon against the Earth's shadow at an instant. */
export function shadowView(ms: number): ShadowView {
  const { sun, moon } = skyAt(ms);
  const centre = unit([-sun[0], -sun[1], -sun[2]]);
  const direction = unit(moon);
  const east = unit(cross([0, 0, 1], centre));
  const north = cross(centre, east);
  const offset: Vec = [direction[0] - centre[0], direction[1] - centre[1], direction[2] - centre[2]];
  const moonRadius = Math.asin(MOON_KM / length(moon));
  // The Earth's atmosphere makes its shadow about 1% larger than geometry alone.
  const moonParallax = 1.01 * Math.asin(EARTH_KM / length(moon));
  const sunParallax = Math.asin(EARTH_KM / length(sun));
  const sunRadius = Math.asin(SUN_KM / length(sun));
  return {
    // East is to the left when looking at the sky.
    x: -dot(offset, east) / moonRadius,
    y: dot(offset, north) / moonRadius,
    umbra: (moonParallax + sunParallax - sunRadius) / moonRadius,
    penumbra: (moonParallax + sunParallax + sunRadius) / moonRadius,
  };
}

/** The next total lunar eclipse with the Moon up during totality, up to the end of `untilYear`. */
export function nextTotalLunar(place: LatLon, afterMs: number, untilYear: number): LunarEclipse | null {
  let info = SearchLunarEclipse(new Date(afterMs));
  while (info.peak.date.getUTCFullYear() <= untilYear) {
    const eclipse = fromInfo(info);
    if (eclipse.kind === 'total' && localLunarEclipse(eclipse, place)?.deepest === 'total') return eclipse;
    info = NextLunarEclipse(info.peak);
  }
  return null;
}

export interface PlaceEclipse {
  type: 'solar' | 'lunar';
  /** Greatest eclipse as seen from the place (solar) or for everyone (lunar). */
  ms: number;
  /** What the place sees, which can be less than the eclipse offers elsewhere. */
  kind: 'total' | 'annular' | 'partial' | 'penumbral';
  detail: string;
}

export interface PlaceHistory {
  /** The most recent ones that are over, oldest first. */
  past: PlaceEclipse[];
  /** Those in progress or to come, soonest first. */
  next: PlaceEclipse[];
}

/** How far back to look; a place sees far more eclipses than are listed in this many years. */
const LOOK_BACK_YEARS = 20;

function solarAt(place: LatLon, afterMs: number, count: number, untilYear: number): (PlaceEclipse & { end: number })[] {
  return upcomingSolar(place, afterMs, count, untilYear).map((local) => ({
    type: 'solar',
    ms: local.max.ms,
    end: local.end.ms,
    kind: local.kind,
    detail: `${Math.round(local.obscuration * 100)}% of the Sun covered${local.max.altitude > 0 ? '' : ', maximum below the horizon'}`,
  }));
}

function lunarAt(place: LatLon, afterMs: number, count: number, untilYear: number): (PlaceEclipse & { end: number })[] {
  const out: (PlaceEclipse & { end: number })[] = [];
  let info = SearchLunarEclipse(new Date(afterMs - 6 * HOUR));
  while (out.length < count && info.peak.date.getUTCFullYear() <= untilYear) {
    const eclipse = fromInfo(info);
    const local = eclipse.penumbral.end > afterMs ? localLunarEclipse(eclipse, place) : null;
    if (local) {
      const visible = local.seen === 'whole' ? 'Whole eclipse visible' : 'Part of it visible';
      const detail = local.deepest === 'penumbral' ? `${visible}; only a faint shading` : visible;
      out.push({ type: 'lunar', ms: eclipse.peak, end: eclipse.penumbral.end, kind: local.deepest, detail });
    }
    info = NextLunarEclipse(info.peak);
  }
  return out;
}

/** The solar and lunar eclipses seen from a place around a moment, within the years given. */
export function eclipsesAt(
  place: LatLon,
  nowMs: number,
  { past, next, fromYear, untilYear }: { past: number; next: number; fromYear: number; untilYear: number }
): PlaceHistory {
  const since = Math.max(Date.UTC(fromYear, 0, 1), nowMs - LOOK_BACK_YEARS * 365 * 24 * HOUR);
  const thisYear = Math.min(untilYear, new Date(nowMs).getUTCFullYear());
  const strip = ({ type, ms, kind, detail }: PlaceEclipse & { end: number }): PlaceEclipse => ({ type, ms, kind, detail });
  const byDate = (a: PlaceEclipse, b: PlaceEclipse) => a.ms - b.ms;
  const over = [...solarAt(place, since, 200, thisYear), ...lunarAt(place, since, 200, thisYear)].filter((e) => e.end <= nowMs).sort(byDate);
  const coming = [...solarAt(place, nowMs, next, untilYear), ...lunarAt(place, nowMs, next, untilYear)].filter((e) => e.end > nowMs).sort(byDate);
  return { past: past > 0 ? over.slice(-past).map(strip) : [], next: coming.slice(0, next).map(strip) };
}
