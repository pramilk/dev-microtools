import { type ToolResult, err, ok } from './result';

/**
 * Reading and writing human-entered coordinates: decimal degrees ("51.5072, -0.1276"),
 * degrees-minutes-seconds ("51°30′26″N 0°7′39″W"), degrees and decimal minutes
 * ("N 51 30.43 W 0 7.65"), with or without hemisphere letters, in either order. Used by the
 * distance calculator and the coordinate converter. Pure, no DOM.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

/** Order of two bare numbers when nothing else (hemisphere letters) says which is which. */
export type AxisOrder = 'latlon' | 'lonlat';

type Axis = 'lat' | 'lon';

interface Component {
  value: number;
  axis: Axis | null;
}

/** Folds the many quote, prime and degree look-alikes people paste into ° ' ". */
function normalise(text: string): string {
  return text
    .replace(/[º˚∘]/g, '°')
    .replace(/[′’‘`´]/g, "'")
    .replace(/[″”“]/g, '"')
    .replace(/''/g, '"')
    .replace(/[−–—]/g, '-')
    .trim();
}

const NUMBER = /\d+(?:\.\d+)?|\.\d+/g;

/** One axis: optional sign or hemisphere letter, then degrees [minutes [seconds]]. */
function parseComponent(raw: string): ToolResult<Component> {
  const text = raw.trim();
  if (text === '') return err('A coordinate is missing.');
  const letters = text.toUpperCase().match(/[NSEW]/g) ?? [];
  const unique = [...new Set(letters)];
  if (unique.length > 1) return err(`"${raw.trim()}" has more than one hemisphere letter.`);
  const stray = text.replace(/[NSEWnsew]/g, '').match(/[^\d\s.°'"dDmM:+-]/);
  if (stray) return err(`"${raw.trim()}" contains "${stray[0]}", which is not part of a coordinate.`);
  const hemisphere = unique[0];
  const negative = /^\s*[NSEWnsew]?\s*-/.test(text);
  const numbers = (text.match(NUMBER) ?? []).map(Number);
  if (numbers.length === 0) return err(`"${raw.trim()}" has no number in it.`);
  if (numbers.length > 3) return err(`"${raw.trim()}" has more than degrees, minutes and seconds.`);
  const [deg = 0, min = 0, sec = 0] = numbers;
  if (numbers.length > 1 && !Number.isInteger(deg)) return err(`"${raw.trim()}" has decimal degrees followed by minutes; use one or the other.`);
  if (numbers.length > 2 && !Number.isInteger(min)) return err(`"${raw.trim()}" has decimal minutes followed by seconds; use one or the other.`);
  if (min >= 60 || sec >= 60) return err(`"${raw.trim()}" has minutes or seconds of 60 or more.`);
  let value = deg + min / 60 + sec / 3600;
  if (negative) value = -value;
  if (hemisphere === 'S' || hemisphere === 'W') {
    if (negative) return err(`"${raw.trim()}" has both a minus sign and ${hemisphere}; use one.`);
    value = -value;
  }
  const axis: Axis | null = hemisphere === 'N' || hemisphere === 'S' ? 'lat' : hemisphere === 'E' || hemisphere === 'W' ? 'lon' : null;
  return ok({ value, axis });
}

/** Splits "a, b" into its two axes, by separator, hemisphere letters, or by counting numbers. */
function splitPair(text: string): ToolResult<[string, string]> {
  const separated = text.split(/\s*[,;\t/|]\s*/).filter((part) => part !== '');
  if (separated.length === 2) return ok([separated[0] ?? '', separated[1] ?? '']);
  if (separated.length > 2) return err('Expected two coordinates but found more than two parts separated by commas.');

  // "N51 30 W0 7" — hemisphere letters open each part …
  if (/^[NSEWnsew]/.test(text)) {
    const leading = /^([NSEWnsew][^NSEWnsew]*?\d[^NSEWnsew]*?)\s+([NSEWnsew]\s*[-+\d.].*)$/.exec(text);
    if (leading) return ok([leading[1] ?? '', leading[2] ?? '']);
  }
  // … or "51°30'N 0°7'W" — they close each part.
  const trailing = /^([^NSEWnsew]*?\d[^NSEWnsew]*[NSEWnsew])\s+(.+)$/.exec(text);
  if (trailing && /\d/.test(trailing[2] ?? '')) return ok([trailing[1] ?? '', trailing[2] ?? '']);

  // Bare numbers: 2 (decimal degrees), 4 (deg min ×2) or 6 (deg min sec ×2), split in half.
  const tokens = text.split(/\s+/);
  if (tokens.length % 2 === 0 && tokens.length <= 6) {
    const half = tokens.length / 2;
    return ok([tokens.slice(0, half).join(' '), tokens.slice(half).join(' ')]);
  }
  return err('Could not tell where latitude ends and longitude begins; separate them with a comma.');
}

/**
 * Parses one coordinate pair. Hemisphere letters decide which value is latitude; without them
 * `order` does. Out-of-range values are reported with a hint, since they almost always mean
 * the two numbers are the other way round.
 */
export function parseLatLon(input: string, order: AxisOrder = 'latlon'): ToolResult<LatLon> {
  const text = normalise(input);
  if (text === '') return err('Enter a coordinate pair, for example 51.5072, -0.1276.');
  const split = splitPair(text);
  if (!split.ok) return split;
  const first = parseComponent(split.value[0]);
  if (!first.ok) return first;
  const second = parseComponent(split.value[1]);
  if (!second.ok) return second;

  let a = first.value;
  let b = second.value;
  if (a.axis && b.axis && a.axis === b.axis) return err(`Both values are marked as ${a.axis === 'lat' ? 'latitude (N/S)' : 'longitude (E/W)'}.`);
  const firstAxis: Axis = a.axis ?? (b.axis ? (b.axis === 'lat' ? 'lon' : 'lat') : order === 'latlon' ? 'lat' : 'lon');
  if (firstAxis === 'lon') [a, b] = [b, a];
  const lat = a.value;
  const lon = b.value;
  const lettered = first.value.axis !== null || second.value.axis !== null;
  if (Math.abs(lat) > 90) {
    const hint = !lettered && Math.abs(lon) <= 90 ? ' The numbers may be in the other order (longitude first).' : '';
    return err(`Latitude ${round(lat)} is outside −90 to 90.${hint}`);
  }
  if (Math.abs(lon) > 180) return err(`Longitude ${round(lon)} is outside −180 to 180.`);
  return ok({ lat, lon });
}

const round = (n: number, digits = 6): string => String(Math.round(n * 10 ** digits) / 10 ** digits);

export interface ParsedPoint extends LatLon {
  /** Text label given on the line, or '' when there was none. */
  label: string;
  /** 1-based line number in the input. */
  line: number;
}

export interface LineError {
  line: number;
  message: string;
}

export interface ParsedPoints {
  points: ParsedPoint[];
  errors: LineError[];
}

/**
 * Reads one point per line. A line may carry a label before a colon ("Heathrow: 51.47, -0.45")
 * or after a # ("51.47, -0.45 # Heathrow"). Blank lines and lines that are only a # comment
 * are skipped.
 */
export interface LabelledLine {
  /** The coordinate text with any label removed. */
  body: string;
  label: string;
  /** True when the line had a # comment (a comment-only line is not an error). */
  commented: boolean;
}

/**
 * Separates a label from a line of coordinates: "Name: 51.5, -0.1" or "51.5, -0.1 # Name".
 * A leading label must not start with a digit, sign or hemisphere-letter-and-digit, and its
 * colon must be followed by a space or the end — DMS written as 51:30:26 is not a label.
 */
export function splitLabel(raw: string): LabelledLine {
  let body = raw;
  let label = '';
  const hash = body.indexOf('#');
  if (hash >= 0) {
    label = body.slice(hash + 1).trim();
    body = body.slice(0, hash);
  }
  const named = /^\s*([^:\d\s+\-.][^:]*?):(?:\s+(.*))?$/.exec(body);
  if (named && !/^[NSEWnsew]\s*[\d.]/.test(named[1] ?? '')) {
    label = label || (named[1] ?? '').trim();
    body = named[2] ?? '';
  }
  return { body, label, commented: hash >= 0 };
}

export function parsePointLines(text: string, order: AxisOrder = 'latlon'): ParsedPoints {
  const points: ParsedPoint[] = [];
  const errors: LineError[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const { body, label, commented } = splitLabel(raw);
    if (body.trim() === '') {
      if (label !== '' && !commented) errors.push({ line, message: `"${raw.trim()}" has a name but no coordinates.` });
      return;
    }
    const parsed = parseLatLon(body, order);
    if (parsed.ok) points.push({ ...parsed.value, label, line });
    else errors.push({ line, message: parsed.error });
  });
  return { points, errors };
}

/** 51.4778 → 51°28′40.1″N. */
export function formatDms(value: number, axis: Axis, secondDecimals = 1): string {
  const hemisphere = axis === 'lat' ? (value < 0 ? 'S' : 'N') : value < 0 ? 'W' : 'E';
  const factor = 10 ** secondDecimals;
  // Round once, in seconds, so 59.96″ carries into the minutes instead of printing as 60.0″.
  const totalSeconds = Math.round(Math.abs(value) * 3600 * factor) / factor;
  const deg = Math.floor(totalSeconds / 3600);
  const min = Math.floor((totalSeconds - deg * 3600) / 60);
  const sec = totalSeconds - deg * 3600 - min * 60;
  return `${deg}°${String(min).padStart(2, '0')}′${sec.toFixed(secondDecimals).padStart(secondDecimals > 0 ? 3 + secondDecimals : 2, '0')}″${hemisphere}`;
}

/** 51.4778 → 51°28.668′N (degrees and decimal minutes, as on GPS units and charts). */
export function formatDdm(value: number, axis: Axis, minuteDecimals = 3): string {
  const hemisphere = axis === 'lat' ? (value < 0 ? 'S' : 'N') : value < 0 ? 'W' : 'E';
  const factor = 10 ** minuteDecimals;
  const totalMinutes = Math.round(Math.abs(value) * 60 * factor) / factor;
  const deg = Math.floor(totalMinutes / 60);
  const min = totalMinutes - deg * 60;
  return `${deg}°${min.toFixed(minuteDecimals).padStart(3 + minuteDecimals, '0')}′${hemisphere}`;
}

export const formatLatLonDms = ({ lat, lon }: LatLon): string => `${formatDms(lat, 'lat')} ${formatDms(lon, 'lon')}`;

/** Decimal degrees as "lat, lon", rounded to `decimals` (6 ≈ 0.1 m). */
export const formatLatLon = ({ lat, lon }: LatLon, decimals = 6): string => `${lat.toFixed(decimals)}, ${lon.toFixed(decimals)}`;

const COMPASS_16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** A bearing in degrees as one of the 16 compass points. */
export function compassPoint(bearing: number): string {
  const normalised = ((bearing % 360) + 360) % 360;
  return COMPASS_16[Math.round(normalised / 22.5) % 16] ?? 'N';
}

/** Normalises any angle to 0 ≤ bearing < 360. */
export const normaliseBearing = (bearing: number): number => {
  const b = ((bearing % 360) + 360) % 360;
  return b >= 360 ? 0 : b;
};
