import { describe, it, expect } from 'vitest';
import { countryAt, nearestLand } from './antipode';
import { WORLD_COUNTRIES } from './data/worldCountries110m';
import { CITIES, findCity, foldName, guessZone, nearestCity, resolvePlace, suggestCities } from './places';
import { isValidTimeZone } from './timeZone';

describe('the city list', () => {
  it('has valid zones and unique labels', () => {
    expect(CITIES.filter((c) => !isValidTimeZone(c.zone))).toEqual([]);
    expect(new Set(CITIES.map((c) => c.label)).size).toBe(CITIES.length);
  });

  // Catches a swapped sign or digit: every city must be on, or next to, land in the outlines.
  it('puts every city on or near land', () => {
    const adrift = CITIES.filter((c) => countryAt(c, WORLD_COUNTRIES) === null && (nearestLand(c, WORLD_COUNTRIES)?.distance ?? Infinity) > 200_000);
    expect(adrift.map((c) => c.label)).toEqual([]);
  });
});

describe('findCity', () => {
  it('matches names, labels, accents and old names', () => {
    expect(findCity('london')?.zone).toBe('Europe/London');
    expect(findCity('London, United Kingdom')?.name).toBe('London');
    expect(findCity('  sao   paulo ')?.name).toBe('São Paulo');
    expect(findCity('tromso')?.name).toBe('Tromsø');
    expect(findCity('xian')?.name).toBe('Xi’an');
    expect(findCity('Bombay')?.name).toBe('Mumbai');
    expect(findCity('Singapore')?.label).toBe('Singapore');
    expect(findCity('Atlantis')).toBeNull();
    expect(findCity('')).toBeNull();
    expect(foldName('Bogotá')).toBe('bogota');
  });
});

describe('resolvePlace', () => {
  it('resolves cities and coordinates', () => {
    const city = resolvePlace('Madrid');
    expect(city.ok && city.value).toMatchObject({ name: 'Madrid, Spain', zone: 'Europe/Madrid' });
    const coords = resolvePlace('40.42, -3.70');
    expect(coords.ok && coords.value).toMatchObject({ lat: 40.42, lon: -3.7, zone: null });
    const dms = resolvePlace('51°30′26″N 0°7′39″W');
    expect(dms.ok && dms.value.lat).toBeCloseTo(51.5072, 3);
  });

  it('explains bad input', () => {
    expect(resolvePlace('')).toMatchObject({ ok: false });
    expect(resolvePlace('Atlantis')).toMatchObject({ ok: false, error: expect.stringContaining('not in the built-in city list') });
    expect(resolvePlace('95, 10')).toMatchObject({ ok: false });
    expect(resolvePlace('x'.repeat(100_000))).toMatchObject({ ok: false });
    expect(resolvePlace('東京')).toMatchObject({ ok: false });
  });
});

describe('nearestCity', () => {
  it('finds the closest listed city', () => {
    expect(nearestCity({ lat: -37.7, lon: 175.2 })?.city.name).toBe('Hamilton');
    expect(nearestCity({ lat: 51.5, lon: -0.1 })?.distance).toBeLessThan(5000);
  });
});

describe('guessZone', () => {
  it('borrows a nearby city, else uses the longitude', () => {
    expect(guessZone({ lat: 35, lon: 139 })).toEqual({ zone: 'Asia/Tokyo', basis: 'city' });
    expect(guessZone({ lat: -40, lon: -120 })).toEqual({ zone: 'Etc/GMT+8', basis: 'longitude' });
    expect(guessZone({ lat: -50, lon: 75 })).toEqual({ zone: 'Etc/GMT-5', basis: 'longitude' });
    expect(guessZone({ lat: -60, lon: 2 })).toEqual({ zone: 'UTC', basis: 'longitude' });
    for (const lon of [-180, -97, 97, 180]) expect(isValidTimeZone(guessZone({ lat: -89, lon }).zone)).toBe(true);
  });
});

describe('suggestCities', () => {
  it('offers every city when nothing is typed', () => {
    expect(suggestCities('  ')).toHaveLength(CITIES.length);
  });

  it('puts names that start with the text first, ignoring accents and case', () => {
    expect(suggestCities('TROMSO')[0]?.name).toBe('Tromsø');
    expect(suggestCities('lon')[0]?.name).toMatch(/^Lon/);
    expect(suggestCities('united kingdom').map((c) => c.name)).toContain('London');
  });

  it('offers nothing for coordinates, nonsense or very long text', () => {
    expect(suggestCities('51.5, -0.1')).toHaveLength(0);
    expect(suggestCities('🌍')).toHaveLength(0);
    expect(suggestCities('x'.repeat(100_000))).toHaveLength(0);
  });
});
