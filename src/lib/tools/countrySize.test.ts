import { describe, it, expect } from 'vitest';
import { geoCentroid } from 'd3-geo';
import { countryInfo } from './countryCodes';
import { WORLD_COUNTRIES } from './data/worldCountries110m';
import { projectionById } from './mapProjections';
import { SIZE_PRESETS, compareAreas, exportSizeSvg, formatArea, formatAreaMi, formatScale, homeOf, moveGeometry, pointAt, renderSizeMap, shapeGeometry, trueAreaKm2 } from './countrySize';

const shape = (id: string) => {
  const s = WORLD_COUNTRIES.find((c) => c.id === id);
  if (!s) throw new Error(`no ${id}`);
  return s;
};
const projection = (id: string) => {
  const p = projectionById(id);
  if (!p) throw new Error(`no ${id}`);
  return p;
};

describe('moving a country on the sphere', () => {
  it('keeps its true area and puts its centroid where asked', () => {
    const greenland = shape('304');
    const home = shapeGeometry(greenland);
    const moved = moveGeometry(home, homeOf(greenland), [20, 0]);
    expect(trueAreaKm2(moved)).toBeCloseTo(trueAreaKm2(home), 0);
    const [lon, lat] = geoCentroid(moved);
    expect(lon).toBeCloseTo(20, 4);
    expect(lat).toBeCloseTo(0, 4);
  });

  it('measures true areas close to the official figures (1:110m outlines)', () => {
    // Greenland 2.17 M km², DR Congo 2.34 M km², Russia 17.1 M km² (land and inland water).
    expect(trueAreaKm2(shapeGeometry(shape('304')))).toBeGreaterThan(1.9e6);
    expect(trueAreaKm2(shapeGeometry(shape('304')))).toBeLessThan(2.4e6);
    expect(trueAreaKm2(shapeGeometry(shape('180')))).toBeGreaterThan(2.1e6);
    expect(trueAreaKm2(shapeGeometry(shape('180')))).toBeLessThan(2.6e6);
    expect(trueAreaKm2(shapeGeometry(shape('643')))).toBeGreaterThan(15.5e6);
    expect(trueAreaKm2(shapeGeometry(shape('643')))).toBeLessThan(18.5e6);
  });
});

describe('renderSizeMap', () => {
  it('on Mercator, Greenland at home is drawn many times too big, and about true size at the equator', () => {
    const map = renderSizeMap(projection('mercator'), WORLD_COUNTRIES, [{ id: '304', centre: [20, 0] }]);
    const layer = map.layers[0];
    expect(layer?.moved).toBe(true);
    expect(layer?.name).toBe('Greenland');
    expect(layer?.scaleAtHome).toBeGreaterThan(8);
    expect(layer?.scaleHere).toBeGreaterThan(0.95);
    expect(layer?.scaleHere).toBeLessThan(1.15);
    expect(layer?.d).toMatch(/^M/);
    expect(layer?.homeD).toMatch(/^M/);
    expect(map.countries.length).toBeGreaterThan(170);
    expect(map.countries.find((c) => c.id === '250')?.name).toBe('France');
  });

  it('on an equal-area projection the drawn size never changes', () => {
    const map = renderSizeMap(projection('equal-earth'), WORLD_COUNTRIES, [{ id: '304', centre: [20, 0] }]);
    expect(map.layers[0]?.scaleHere).toBeCloseTo(1, 2);
    expect(map.layers[0]?.scaleAtHome).toBeCloseTo(1, 2);
  });

  it('leaves an unmoved country alone, and skips unknown ids', () => {
    const greenland = shape('304');
    const map = renderSizeMap(projection('mercator'), WORLD_COUNTRIES, [
      { id: '304', centre: homeOf(greenland) },
      { id: 'atlantis', centre: [0, 0] },
    ]);
    expect(map.layers).toHaveLength(1);
    expect(map.layers[0]?.moved).toBe(false);
    expect(map.layers[0]?.homeD).toBe('');
  });

  it('inverts map points and rejects points off the map', () => {
    const map = renderSizeMap(projection('orthographic'), WORLD_COUNTRIES, []);
    const centre = map.projection([-20, 25]);
    if (!centre) throw new Error('centre not drawn');
    const back = pointAt(map.projection, centre[0], centre[1]);
    expect(back?.[0]).toBeCloseTo(-20, 6);
    expect(back?.[1]).toBeCloseTo(25, 6);
    expect(pointAt(map.projection, 1, 1)).toBeNull();
  });

  it('every preset names real countries and a real projection', () => {
    for (const preset of SIZE_PRESETS) {
      expect(projectionById(preset.projection), preset.id).toBeDefined();
      for (const item of preset.items) {
        expect(countryInfo(item.id), `${preset.id} ${item.id}`).toBeDefined();
        expect(WORLD_COUNTRIES.some((c) => c.id === item.id)).toBe(true);
      }
    }
  });
});

describe('exportSizeSvg', () => {
  it('writes a standalone SVG with literal colours, every country and the placed ones named', () => {
    const map = renderSizeMap(projection('mercator'), WORLD_COUNTRIES, [{ id: '304', centre: [20, 0] }]);
    const svg = exportSizeSvg(map, 'Greenland <moved> & compared');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('<title>Greenland &lt;moved&gt; &amp; compared</title>');
    expect(svg).toContain('<title>Greenland</title>');
    expect(svg).toContain('stroke-dasharray');
    expect(svg).not.toContain('var(--');
  });
});

describe('formatting', () => {
  it('formats areas, scales and comparisons', () => {
    expect(formatArea(2_166_086.4)).toBe('2,166,086 km²');
    expect(formatAreaMi(2_589.988110336)).toBe('1,000 sq mi');
    expect(formatScale(14.6)).toBe('×15');
    expect(formatScale(4.23)).toBe('×4.2');
    expect(formatScale(0.951)).toBe('×0.95');
    expect(compareAreas({ name: 'A', trueArea: 300 }, { name: 'B', trueArea: 100 })).toBe('A is 3.0 times the size of B.');
    expect(compareAreas({ name: 'A', trueArea: 100 }, { name: 'B', trueArea: 1200 })).toBe('A is 12 times smaller than B.');
    expect(compareAreas({ name: 'A', trueArea: 100 }, { name: 'B', trueArea: 102 })).toBe('A and B are about the same size.');
  });
});
