import { describe, it, expect } from 'vitest';
import { landOf } from './antipode';
import { WORLD_COUNTRIES } from './data/worldCountries110m';
import { centralPath, coverageGrid, listEclipses } from './eclipse';
import { MAP_H, MAP_W, ZONES, drawCentralPath, exportEclipseSvg, formatSeconds, longDate, mapXY, renderBase, zonePaths } from './eclipseMap';

const [april] = listEclipses(2024, 2024);
if (!april) throw new Error('no eclipse');
const base = renderBase(landOf(WORLD_COUNTRIES));

describe('eclipse drawings', () => {
  it('maps the corners', () => {
    expect(mapXY({ lat: 90, lon: -180 })).toEqual([0, 0]);
    expect(mapXY({ lat: -90, lon: 180 })).toEqual([MAP_W, MAP_H]);
  });

  it('draws one path per zone and the central path', () => {
    const zones = zonePaths(coverageGrid(april, 4));
    expect(zones).toHaveLength(ZONES.length);
    expect(zones[0]?.startsWith('M')).toBe(true);
    expect(zones.join('')).not.toContain('NaN');
    const drawn = drawCentralPath(centralPath(april, 6));
    expect(drawn.line.startsWith('M')).toBe(true);
    expect(drawn.band).toContain('Z');
    expect(drawn.band).not.toContain('NaN');
    expect(drawCentralPath([])).toEqual({ band: '', line: '' });
  });

  it('breaks the line where the path leaves one side of the map', () => {
    const at = (lon: number) => ({ ms: 0, centre: { lat: 0, lon }, north: { lat: 1, lon }, south: { lat: -1, lon }, width: 100 });
    const drawn = drawCentralPath([at(178), at(-178)]);
    expect(drawn.line.match(/M/g)).toHaveLength(2);
    expect(drawn.band).toBe('');
  });

  it('formats and exports', () => {
    expect(formatSeconds(268_000)).toBe('4 min 28 s');
    expect(formatSeconds(42_400)).toBe('42 s');
    expect(longDate(april.peak)).toBe('8 April 2024');
    const svg = exportEclipseSvg({ base, zones: ['M0 0Z'], path: { band: '', line: '' }, greatest: april.greatest, place: null, caption: 'Total <2024>' });
    expect(svg).toContain('Total &lt;2024&gt;');
    expect(svg).not.toContain('var(');
  });
});
