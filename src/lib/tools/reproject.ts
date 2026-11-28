import proj4, { type Converter } from 'proj4';
import { type Crs, type CrsKind, type CrsUnit, findCrs, inArea } from './crsCatalog';
import { type AxisOrder, type LatLon, type LineError, parseLatLon, splitLabel } from './geoCoordinates';
import { type ToolResult, err, messageFrom, ok } from './result';

/**
 * The Coordinate Converter's logic: transforming coordinate lists and GeoJSON files between
 * coordinate reference systems with proj4. Kept in its own module so the island can load it
 * (and proj4 with it) on demand. Pure, no DOM.
 */

/** A CRS ready to use: one from the catalogue, or a pasted PROJ string / WKT. */
export interface CrsSpec {
  label: string;
  def: string;
  kind: CrsKind;
  unit: CrsUnit | 'foot';
  /** "EPSG:27700", or null for a custom definition. */
  code: string | null;
  bounds: Crs['bounds'] | null;
}

export const specOf = (crs: Crs): CrsSpec => ({ label: `${crs.code} — ${crs.name}`, def: crs.def, kind: crs.kind, unit: crs.unit, code: crs.code, bounds: crs.bounds });

const WGS84_DEF = '+proj=longlat +datum=WGS84 +no_defs';

/** Reads a pasted definition: a PROJ string, WKT, or a code from the catalogue. */
export function customSpec(text: string): ToolResult<CrsSpec> {
  const def = text.trim();
  if (def === '') return err('Paste a PROJ string (starting with +proj=) or a WKT definition.');
  const known = findCrs(def);
  if (known) return ok(specOf(known));
  if (/^(EPSG|ESRI):\s*\d+$/i.test(def)) {
    return err(`${def.toUpperCase()} is not in the built-in list, and this tool never fetches definitions from the internet. Copy its PROJ string or WKT from epsg.io (or from your GIS) and paste that instead.`);
  }
  const isProj = /^\+proj=|^\+init=|\+proj=/.test(def);
  const isWkt = /^(PROJCS|GEOGCS|GEOCCS|PROJCRS|GEOGCRS|GEODCRS|GEOCCRS|BOUNDCRS|COMPOUNDCRS)\s*\[/i.test(def);
  if (!isProj && !isWkt) return err('That does not look like a PROJ string (+proj=…) or WKT (PROJCS[…], GEOGCS[…]).');
  try {
    // proj4 validates the definition while building the converter.
    proj4(def, WGS84_DEF);
  } catch (error) {
    return err(`proj4 could not read that definition: ${messageFrom(error, 'unknown error')}.`);
  }
  const kind: CrsKind = isProj
    ? /\+proj=(longlat|latlong|lonlat|latlon)\b/.test(def)
      ? 'geographic'
      : /\+proj=geocent\b/.test(def)
        ? 'geocentric'
        : 'projected'
    : /^(GEOGCS|GEOGCRS)/i.test(def) || (/^GEODCRS/i.test(def) && !/CS\[\s*Cartesian/i.test(def))
      ? 'geographic'
      : /^(GEOCCS|GEOCCRS)/i.test(def) || /^GEODCRS/i.test(def)
        ? 'geocentric'
        : 'projected';
  const unit: CrsSpec['unit'] =
    kind === 'geographic'
      ? 'degree'
      : /\+units=us-ft|US survey foot|Foot_US|foot_survey_us/i.test(def)
        ? 'us-foot'
        : /\+units=ft\b|UNIT\["(foot|international foot)"/i.test(def)
          ? 'foot'
          : 'metre';
  return ok({ label: 'Custom definition', def, kind, unit, code: null, bounds: null });
}

type Transform = (xy: [number, number]) => [number, number] | null;

/** A function from `from` to `to` coordinates; null for a point that cannot be converted. */
export function makeTransform(from: CrsSpec, to: CrsSpec): ToolResult<Transform> {
  let converter: Converter;
  try {
    converter = proj4(from.def, to.def);
  } catch (error) {
    return err(`These two systems cannot be converted between: ${messageFrom(error, 'proj4 failed')}.`);
  }
  return ok((xy) => {
    try {
      const out = converter.forward([xy[0], xy[1]]);
      const [x, y] = out;
      if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return [x, y];
    } catch {
      // proj4 throws for points a projection cannot represent (e.g. beyond a pole); that is the
      // "null" answer here, reported per line by the callers.
      return null;
    }
  });
}

/** Geocentric systems are 3-D, so they get their own transform keeping all three values. */
function makeTransform3(from: CrsSpec, to: CrsSpec): ToolResult<(xyz: number[]) => number[] | null> {
  let converter: Converter;
  try {
    converter = proj4(from.def, to.def);
  } catch (error) {
    return err(`These two systems cannot be converted between: ${messageFrom(error, 'proj4 failed')}.`);
  }
  return ok((xyz) => {
    try {
      const input = from.kind === 'geocentric' || to.kind === 'geocentric' ? [xyz[0] ?? 0, xyz[1] ?? 0, xyz[2] ?? 0] : [xyz[0] ?? 0, xyz[1] ?? 0];
      const out: number[] = converter.forward(input);
      if (!out.slice(0, to.kind === 'geocentric' ? 3 : 2).every((v) => Number.isFinite(v))) return null;
      return to.kind === 'geocentric' ? out.slice(0, 3) : out.slice(0, 2);
    } catch {
      return null;
    }
  });
}

const WGS84_SPEC: CrsSpec = { label: 'WGS 84', def: WGS84_DEF, kind: 'geographic', unit: 'degree', code: 'EPSG:4326', bounds: [-180, -90, 180, 90] };

export const defaultDecimals = (spec: CrsSpec): number => (spec.kind === 'geographic' ? 7 : 3);

const fixed = (n: number, decimals: number): string => {
  const s = n.toFixed(decimals);
  return s === `-${(0).toFixed(decimals)}` ? s.slice(1) : s;
};

export interface ConvertedRow {
  /** 1-based input line. */
  line: number;
  label: string;
  /** Values as written in the source system, in its natural order (x/lon first). */
  input: number[];
  /** Values in the target system (x/lon first). */
  output: number[];
  /** The point in WGS 84, for the map and the MGRS column; null if it could not be found. */
  wgs84: LatLon | null;
  /** The output line as text, in the chosen axis order and precision. */
  text: string;
  warning: string | null;
}

export interface ConvertOptions {
  /** Axis order for geographic input and output written as bare numbers. */
  order: AxisOrder;
  /** Decimal places for the output, or null for the target's default. */
  decimals: number | null;
}

export interface ConvertResult {
  rows: ConvertedRow[];
  errors: LineError[];
  /** The output, one converted line per readable input line. */
  text: string;
}

/** Reads the numbers of one line in a projected or geocentric system. */
function parseNumbers(body: string, count: 2 | 3): ToolResult<number[]> {
  const parts = body.trim().split(/\s*[,;\t]\s*|\s+/).filter((p) => p !== '');
  const numbers = parts.map(Number);
  if (numbers.some((n) => !Number.isFinite(n))) {
    const bad = parts.find((p) => !Number.isFinite(Number(p)));
    return err(`"${bad ?? body.trim()}" is not a number. Projected coordinates are plain numbers such as 530000, 180000.`);
  }
  if (count === 3 && numbers.length !== 3) return err(`Expected three numbers (X, Y, Z) but found ${numbers.length}.`);
  if (count === 2 && (numbers.length < 2 || numbers.length > 3)) return err(`Expected two numbers (easting, northing) but found ${numbers.length}.`);
  return ok(numbers);
}

function formatOutput(values: number[], to: CrsSpec, options: ConvertOptions): string {
  const decimals = options.decimals ?? defaultDecimals(to);
  if (to.kind === 'geographic') {
    const [lon = 0, lat = 0] = values;
    return options.order === 'latlon' ? `${fixed(lat, decimals)}, ${fixed(lon, decimals)}` : `${fixed(lon, decimals)}, ${fixed(lat, decimals)}`;
  }
  return values.map((v) => fixed(v, decimals)).join(', ');
}

/** Converts a list of coordinates, one per line, keeping labels and reporting bad lines. */
export function convertLines(text: string, from: CrsSpec, to: CrsSpec, options: ConvertOptions): ToolResult<ConvertResult> {
  const transform = makeTransform3(from, to);
  if (!transform.ok) return transform;
  const toWgs = makeTransform3(from, WGS84_SPEC);
  if (!toWgs.ok) return toWgs;

  const rows: ConvertedRow[] = [];
  const errors: LineError[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const { body, label, commented } = splitLabel(raw);
    if (body.trim() === '') {
      if (label !== '' && !commented) errors.push({ line, message: `"${raw.trim()}" has a name but no coordinates.` });
      return;
    }
    let input: number[];
    if (from.kind === 'geographic') {
      const parsed = parseLatLon(body, options.order);
      if (!parsed.ok) {
        errors.push({ line, message: parsed.error });
        return;
      }
      input = [parsed.value.lon, parsed.value.lat];
    } else {
      const parsed = parseNumbers(body, from.kind === 'geocentric' ? 3 : 2);
      if (!parsed.ok) {
        errors.push({ line, message: parsed.error });
        return;
      }
      input = parsed.value;
    }
    const output = transform.value(input);
    if (!output) {
      errors.push({ line, message: `${body.trim()} could not be converted; it is outside the area ${to.code ?? 'the target system'} can represent.` });
      return;
    }
    const wgs = toWgs.value(input);
    const wgs84 = wgs ? { lon: wgs[0] ?? 0, lat: wgs[1] ?? 0 } : null;
    let warning: string | null = null;
    if (wgs84 && from.bounds && from.code && !inArea(from.bounds, wgs84.lon, wgs84.lat)) {
      warning = `This point is outside the area ${from.code} is defined for — check the source system.`;
    } else if (wgs84 && to.bounds && to.code && !inArea(to.bounds, wgs84.lon, wgs84.lat)) {
      warning = `This point is outside the area ${to.code} is meant for, so the result is heavily distorted.`;
    }
    const written = formatOutput(output, to, options);
    rows.push({ line, label, input, output, wgs84, text: label ? `${label}: ${written}` : written, warning });
  });
  return ok({ rows, errors, text: rows.map((r) => r.text).join('\n') });
}

// ---------------------------------------------------------------------------------------------
// GeoJSON
// ---------------------------------------------------------------------------------------------

export interface GeoJsonConversion {
  text: string;
  /** The same data in WGS 84, for drawing on the map. */
  wgs84Text: string;
  positions: number;
  failed: number;
  /** The `crs` the input declared, e.g. "urn:ogc:def:crs:EPSG::27700", or null. */
  declared: string | null;
  notes: string[];
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const isObject = (v: Json | undefined): v is { [key: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Applies `fn` to every position under a `coordinates` member; counts positions and failures. */
function mapGeoJson(node: Json, fn: (position: number[]) => number[] | null, counts: { positions: number; failed: number }): Json {
  const mapCoordinates = (value: Json): Json => {
    if (Array.isArray(value) && value.length >= 2 && value.every((v) => typeof v === 'number')) {
      counts.positions += 1;
      const position = value as number[];
      const out = fn(position);
      if (!out) {
        counts.failed += 1;
        return value;
      }
      return [...out, ...position.slice(out.length)];
    }
    return Array.isArray(value) ? value.map(mapCoordinates) : value;
  };
  if (Array.isArray(node)) return node.map((child) => mapGeoJson(child, fn, counts));
  if (!isObject(node)) return node;
  const out: { [key: string]: Json } = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'coordinates') out[key] = mapCoordinates(value);
    else if (key === 'features' || key === 'geometry' || key === 'geometries') out[key] = mapGeoJson(value, fn, counts);
    else if (key === 'bbox') continue;
    else out[key] = value;
  }
  return out;
}

/** JSON with two-space indentation, but each position kept on one line. */
export function stringifyCompact(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/\[\s*((?:-?\d[\d.eE+-]*\s*,\s*)*-?\d[\d.eE+-]*)\s*\]/g, (_match, inner: string) => `[${inner.split(/\s*,\s*/).join(', ')}]`);
}

const roundTo = (decimals: number) => (n: number): number => Number(n.toFixed(decimals));

/** Reprojects every coordinate of a GeoJSON document. GeoJSON positions are always x/lon first. */
export function convertGeoJson(text: string, from: CrsSpec, to: CrsSpec, decimals: number | null): ToolResult<GeoJsonConversion> {
  let parsed: Json;
  try {
    parsed = JSON.parse(text) as Json;
  } catch (error) {
    return err(`This is not valid JSON: ${messageFrom(error, 'parse error')}.`);
  }
  if (!isObject(parsed) && !Array.isArray(parsed)) return err('Expected a GeoJSON object (a FeatureCollection, Feature or geometry).');
  if (from.kind === 'geocentric' || to.kind === 'geocentric') return err('GeoJSON holds 2-D map coordinates; choose a geographic or projected system (not geocentric X Y Z).');
  const transform = makeTransform(from, to);
  if (!transform.ok) return transform;
  const toWgs = makeTransform(from, WGS84_SPEC);
  if (!toWgs.ok) return toWgs;

  const round = roundTo(decimals ?? defaultDecimals(to));
  const counts = { positions: 0, failed: 0 };
  const converted = mapGeoJson(
    parsed,
    (p) => {
      const out = transform.value([p[0] ?? 0, p[1] ?? 0]);
      return out ? [round(out[0]), round(out[1])] : null;
    },
    counts
  );
  const wgs84 = mapGeoJson(
    parsed,
    (p) => {
      const out = toWgs.value([p[0] ?? 0, p[1] ?? 0]);
      return out ? [out[0], out[1]] : null;
    },
    { positions: 0, failed: 0 }
  );
  if (counts.positions === 0) return err('No coordinates were found. Expected GeoJSON with "coordinates" arrays.');

  const declared = isObject(parsed) && isObject(parsed['crs']) && isObject(parsed['crs']['properties']) && typeof parsed['crs']['properties']['name'] === 'string' ? parsed['crs']['properties']['name'] : null;
  const notes: string[] = [];
  let output = converted;
  if (isObject(output)) {
    const rest: { [key: string]: Json } = {};
    for (const [key, value] of Object.entries(output)) if (key !== 'crs') rest[key] = value;
    const isWgs84 = to.code === 'EPSG:4326';
    output = isWgs84 || !to.code ? rest : { ...rest, crs: { type: 'name', properties: { name: `urn:ogc:def:crs:${to.code.replace(':', '::')}` } } };
    if (!isWgs84) {
      notes.push(
        to.code
          ? `Standard GeoJSON (RFC 7946) is always WGS 84 longitude/latitude. The output records its system in an old-style "crs" member, which QGIS, GDAL and PostGIS read but web map libraries ignore.`
          : 'Standard GeoJSON (RFC 7946) is always WGS 84 longitude/latitude; this output is in another system, so web map libraries will misplace it.'
      );
    }
  }
  if (text.includes('"bbox"')) notes.push('Any "bbox" members were removed, since their values were in the old system.');
  if (counts.failed > 0) notes.push(`${counts.failed.toLocaleString('en-US')} positions could not be converted and were left unchanged.`);
  return ok({ text: stringifyCompact(output), wgs84Text: JSON.stringify(wgs84), positions: counts.positions, failed: counts.failed, declared, notes });
}

/** MGRS grid reference (1 m precision) for a WGS 84 point, or null outside 80°S–84°N. */
export function mgrsOf({ lat, lon }: LatLon): string | null {
  if (lat < -80 || lat > 84) return null;
  try {
    // 5 digits (1 m) is the library default.
    return proj4.mgrs.forward([lon, lat]);
  } catch {
    // mgrs throws for points it cannot grid; "no MGRS" is the answer.
    return null;
  }
}
