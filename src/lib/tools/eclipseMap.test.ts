import { describe, it, expect } from 'vitest';
import { landOf } from './antipode';
import { WORLD_COUNTRIES } from './data/worldCountries110m';
import { centralPath, coverageGrid, listEclipses } from './eclipse';
import { ECLIPSE_PROJECTIONS, MAP_W, ZONES, drawCentralPath, exportEclipseSvg, formatSeconds, longDate, mapPoint, mapXY, renderBase, zonePaths } from './eclipseMap';
import { projectionById } from './mapProjections';

const [april] = listEclipses(2024, 2024);
if (!april) throw new Error('no eclipse');
const land = landOf(WORLD_COUNTRIES);
const on = (id: string) => {
  const info = projectionById(id);
  if (!info) throw new Error(id);
  return renderBase(info, land, april.greatest ?? undefined);
};
const base = on('natural-earth');

describe('eclipse drawings', () => {
  it('places points, and hides those on the far side of a globe', () => {
    const [x = 0, y = 0] = mapXY(base, { lat: 0, lon: 0 }) ?? [];
    expect(x).toBeCloseTo(MAP_W / 2, 0);
    expect(y).toBeCloseTo(base.height / 2, 0);
    expect(mapPoint(base, 0, 0)).toBeNull();
    expect(mapXY(on('orthographic'), { lat: -25, lon: 76 })).toBeNull();
  });

  it('draws the zones and central path in every projection', () => {
    const coverage = coverageGrid(april, 4);
    const central = centralPath(april, 6);
    for (const { id } of ECLIPSE_PROJECTIONS) {
      const view = on(id);
      const zones = zonePaths(coverage, view);
      const drawn = drawCentralPath(view, central);
      expect(zones, id).toHaveLength(ZONES.length);
      expect(zones[0]?.startsWith('M'), id).toBe(true);
      expect(`${zones.join('')}${drawn.line}${drawn.band}`, id).not.toMatch(/NaN|Infinity/);
    }
    expect(drawCentralPath(base, [])).toEqual({ band: '', line: '' });
    expect(drawCentralPath(base, central).band).toContain('Z');
  }, 30_000);

  it('breaks the line where the path leaves one side of the map', () => {
    const at = (lon: number) => ({ ms: 0, centre: { lat: 0, lon }, north: { lat: 1, lon }, south: { lat: -1, lon }, width: 100 });
    const drawn = drawCentralPath(base, [at(178), at(-178)]);
    expect(drawn.line.match(/M/g)).toHaveLength(2);
    expect(drawn.band).toBe('');
  });

  it('formats and exports', () => {
    expect(formatSeconds(268_000)).toBe('4 min 28 s');
    expect(formatSeconds(42_400)).toBe('42 s');
    expect(longDate(april.peak)).toBe('8 April 2024');
    const svg = exportEclipseSvg({ sun: { lat: 10, lon: 20 }, moon: { lat: 11, lon: 21 }, moonLit: false, base, zones: ['M0 0Z'], path: { band: '', line: '' }, greatest: april.greatest, place: null, caption: 'Total <2024>' });
    expect(svg).toContain('Total &lt;2024&gt;');
    expect(svg).not.toContain('var(');
  });
});
