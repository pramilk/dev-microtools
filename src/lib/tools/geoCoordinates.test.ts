import { describe, it, expect } from 'vitest';
import { compassPoint, formatDdm, formatDms, formatLatLon, formatLatLonDms, normaliseBearing, parseLatLon, parsePointLines } from './geoCoordinates';

const parsed = (text: string, order: 'latlon' | 'lonlat' = 'latlon') => {
  const result = parseLatLon(text, order);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('parseLatLon', () => {
  it('reads decimal degrees in several separators, latitude first by default', () => {
    for (const text of ['51.5072, -0.1276', '51.5072,-0.1276', '51.5072 -0.1276', '51.5072;-0.1276', '51.5072\t-0.1276', '  51.5072 , -0.1276  ']) {
      expect(parsed(text)).toEqual({ lat: 51.5072, lon: -0.1276 });
    }
  });

  it('reads longitude first when told to', () => {
    expect(parsed('-0.1276, 51.5072', 'lonlat')).toEqual({ lat: 51.5072, lon: -0.1276 });
  });

  it('reads degrees, minutes and seconds with hemisphere letters, in either order', () => {
    const london = parsed('51°30′26″N 0°7′39″W');
    expect(london.lat).toBeCloseTo(51.507222, 6);
    expect(london.lon).toBeCloseTo(-0.1275, 6);
    expect(parsed('0°7′39″W 51°30′26″N')).toEqual(london);
    expect(parsed(`51°30'26"N, 0°7'39"W`)).toEqual(london);
    expect(parsed("51 30 26 N 0 7 39 W")).toEqual(london);
    // Typographic and keyboard look-alikes.
    expect(parsed('51º30’26”N 0º7’39”W')).toEqual(london);
    expect(parsed("51°30'26''N 0°7'39''W")).toEqual(london);
  });

  it('reads leading hemisphere letters and degrees with decimal minutes (GPS style)', () => {
    const p = parsed('N 51 30.433 W 0 7.65');
    expect(p.lat).toBeCloseTo(51.507217, 6);
    expect(p.lon).toBeCloseTo(-0.1275, 6);
    expect(parsed('S33 52.0 E151 12.5').lat).toBeCloseTo(-33.866667, 6);
  });

  it('reads bare numbers as degrees + minutes (4 numbers) or d m s (6 numbers)', () => {
    expect(parsed('51 30 0 7').lon).toBeCloseTo(0.116667, 6);
    expect(parsed('51 30 26 0 7 39').lat).toBeCloseTo(51.507222, 6);
  });

  it('uses the hemisphere letter on one value to decide the other', () => {
    expect(parsed('151.2093 E, -33.8688')).toEqual({ lat: -33.8688, lon: 151.2093 });
  });

  it('explains out-of-range values and suggests the other order', () => {
    const swapped = parseLatLon('151.2093, -33.8688');
    expect(swapped.ok).toBe(false);
    if (!swapped.ok) expect(swapped.error).toMatch(/Latitude 151.2093 is outside −90 to 90\. The numbers may be in the other order/);
    const lon = parseLatLon('10, 200');
    expect(!lon.ok && lon.error).toMatch(/Longitude 200 is outside/);
  });

  it('rejects malformed input with a specific message', () => {
    const cases: [string, RegExp][] = [
      ['', /Enter a coordinate pair/],
      ['51.5', /latitude ends/],
      ['51.5, -0.1, 3', /more than two parts/],
      ['51.5N, 0.1N', /Both values are marked as latitude/],
      ['51°75′N 0°7′W', /60 or more/],
      ['51.5°30′N 0°7′W', /decimal degrees followed by minutes/],
      ['abc, def', /contains "a"|no number/],
      ['-51.5S, 0.1', /both a minus sign and S/],
      ['51.5, 0.1x', /contains "x"/],
    ];
    for (const [text, message] of cases) {
      const result = parseLatLon(text);
      expect(result.ok, text).toBe(false);
      if (!result.ok) expect(result.error, text).toMatch(message);
    }
  });

  it('accepts the extremes and Unicode minus signs', () => {
    expect(parsed('90, 180')).toEqual({ lat: 90, lon: 180 });
    expect(parsed('−90, −180')).toEqual({ lat: -90, lon: -180 });
  });
});

describe('parsePointLines', () => {
  it('reads one point per line with optional labels, skipping blanks and comments', () => {
    const { points, errors } = parsePointLines(['# a route', 'Heathrow: 51.4700, -0.4543', '', '40.6413, -73.7781 # JFK', '51°28′N 0°27′W'].join('\n'));
    expect(errors).toEqual([]);
    expect(points.map((p) => [p.label, p.line])).toEqual([
      ['Heathrow', 2],
      ['JFK', 4],
      ['', 5],
    ]);
    expect(points[0]).toMatchObject({ lat: 51.47, lon: -0.4543 });
  });

  it('does not mistake colon-separated DMS for a label', () => {
    const { points, errors } = parsePointLines('N 51:28:40 W 0:27:15');
    expect(errors).toEqual([]);
    expect(points[0]?.lat).toBeCloseTo(51.477778, 6);
  });

  it('reports each bad line by number and keeps the good ones', () => {
    const { points, errors } = parsePointLines('51.5, -0.1\nnot a point\n200, 10\nOnly a name:');
    expect(points).toHaveLength(1);
    expect(errors.map((e) => e.line)).toEqual([2, 3, 4]);
    expect(errors[2]?.message).toMatch(/name but no coordinates/);
  });

  it('handles a large input', () => {
    const text = Array.from({ length: 5000 }, (_, i) => `${(i % 180) - 89.5}, ${(i % 360) - 179.5}`).join('\n');
    const { points, errors } = parsePointLines(text);
    expect(errors).toEqual([]);
    expect(points).toHaveLength(5000);
  });
});

describe('formatting', () => {
  it('formats DMS, carrying 59.96″ into the minutes', () => {
    expect(formatDms(51.477811, 'lat')).toBe('51°28′40.1″N');
    expect(formatDms(-0.001475, 'lon')).toBe('0°00′05.3″W');
    expect(formatDms(10.999999, 'lat')).toBe('11°00′00.0″N');
    expect(formatDms(-33.8688, 'lat', 0)).toBe('33°52′08″S');
    expect(formatLatLonDms({ lat: 40.6413, lon: -73.7781 })).toBe('40°38′28.7″N 73°46′41.2″W');
  });

  it('formats degrees and decimal minutes and decimal pairs', () => {
    expect(formatDdm(51.477811, 'lat')).toBe('51°28.669′N');
    expect(formatDdm(-0.5, 'lon')).toBe('0°30.000′W');
    expect(formatLatLon({ lat: 1.23456789, lon: -2 }, 4)).toBe('1.2346, -2.0000');
  });

  it('round-trips DMS output back through the parser', () => {
    const point = { lat: -37.9510334, lon: 144.4248679 };
    const back = parsed(formatLatLonDms(point));
    expect(back.lat).toBeCloseTo(point.lat, 4);
    expect(back.lon).toBeCloseTo(point.lon, 4);
  });

  it('names compass points and normalises bearings', () => {
    expect(compassPoint(0)).toBe('N');
    expect(compassPoint(11.24)).toBe('N');
    expect(compassPoint(11.26)).toBe('NNE');
    expect(compassPoint(292.5)).toBe('WNW');
    expect(compassPoint(-45)).toBe('NW');
    expect(compassPoint(359)).toBe('N');
    expect(normaliseBearing(-90)).toBe(270);
    expect(normaliseBearing(720)).toBe(0);
  });
});
