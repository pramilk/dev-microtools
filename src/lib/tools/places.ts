import { WORLD_CITIES } from './data/worldCities';
import { type LatLon, formatLatLon, parseLatLon } from './geoCoordinates';
import { sphericalDistance } from './geodesy';
import { type ToolResult, err, ok } from './result';

/**
 * "Where do you mean?" for the map tools: a city from the bundled list, or coordinates. Pure,
 * and offline by design — there is no geocoding service to call.
 */

export interface City extends LatLon {
  name: string;
  country: string;
  zone: string;
  /** "London, United Kingdom". */
  label: string;
}

export const CITIES: readonly City[] = WORLD_CITIES.map(([name, country, lat, lon, zone]) => ({
  name,
  country,
  lat,
  lon,
  zone,
  label: name === country ? name : `${name}, ${country}`,
}));

export interface Place extends LatLon {
  /** A city label, or the formatted coordinates. */
  name: string;
  /** The IANA zone when known (a listed city); null for bare coordinates. */
  zone: string | null;
}

/** Lower case without accents or apostrophes, so "sao paulo" finds "São Paulo". */
export const foldName = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ø/gi, 'o')
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const ALIASES: Record<string, string> = {
  'new york city': 'new york',
  nyc: 'new york',
  bombay: 'mumbai',
  bangalore: 'bengaluru',
  calcutta: 'kolkata',
  madras: 'chennai',
  peking: 'beijing',
  saigon: 'ho chi minh city',
  kiev: 'kyiv',
  'st petersburg': 'saint petersburg',
  'washington dc': 'washington',
};

export function findCity(query: string): City | null {
  const folded = foldName(query);
  if (folded === '') return null;
  const wanted = ALIASES[folded] ?? folded;
  return CITIES.find((c) => foldName(c.label) === wanted) ?? CITIES.find((c) => foldName(c.name) === wanted) ?? null;
}

/** A city name or "latitude, longitude" (any notation parseLatLon understands). */
/** Cities to offer for what has been typed: names starting with it first. Nothing typed offers them all. */
export function suggestCities(query: string): readonly City[] {
  const wanted = foldName(query);
  if (wanted === '') return CITIES;
  const starts: City[] = [];
  const contains: City[] = [];
  for (const city of CITIES) {
    const label = foldName(city.label);
    if (label.startsWith(wanted)) starts.push(city);
    else if (label.includes(wanted)) contains.push(city);
  }
  return [...starts, ...contains];
}

export function resolvePlace(text: string): ToolResult<Place> {
  const trimmed = text.trim();
  if (trimmed === '') return err('Enter a city or coordinates, for example "Madrid" or "40.42, -3.70".');
  const city = findCity(trimmed);
  if (city) return ok({ lat: city.lat, lon: city.lon, name: city.label, zone: city.zone });
  if (!/\d/.test(trimmed)) {
    return err(`"${trimmed}" is not in the built-in city list. Pick a nearby city from the suggestions, or enter coordinates such as "40.42, -3.70".`);
  }
  const parsed = parseLatLon(trimmed, 'latlon');
  if (!parsed.ok) return err(parsed.error);
  return ok({ ...parsed.value, name: formatLatLon(parsed.value, 4), zone: null });
}

export interface NearestCity {
  city: City;
  /** Metres, over a sphere. */
  distance: number;
}

export function nearestCity(point: LatLon): NearestCity | null {
  let best: NearestCity | null = null;
  for (const city of CITIES) {
    const distance = sphericalDistance(point, city);
    if (!best || distance < best.distance) best = { city, distance };
  }
  return best;
}

export interface ZoneGuess {
  zone: string;
  /** How it was chosen, for telling the user. */
  basis: 'city' | 'longitude';
}

/** Closer than this to a listed city, that city's zone is the best offline guess. */
const ZONE_CITY_RADIUS_M = 800_000;

/**
 * A time zone for bare coordinates. There are no zone boundaries on board, so: the zone of a
 * nearby listed city, otherwise the whole-hour offset that matches the longitude.
 */
export function guessZone(point: LatLon): ZoneGuess {
  const near = nearestCity(point);
  if (near && near.distance <= ZONE_CITY_RADIUS_M) return { zone: near.city.zone, basis: 'city' };
  const hours = Math.round(point.lon / 15);
  // The IANA "Etc/GMT" names have their signs reversed: Etc/GMT-3 is three hours ahead of UTC.
  const zone = hours === 0 ? 'UTC' : `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`;
  return { zone, basis: 'longitude' };
}
