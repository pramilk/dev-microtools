import { describe, it, expect } from 'vitest';
import { geoArea, geoPath } from 'd3-geo';
import {
  DEFAULT_PROJECTION_ID,
  MAP_WIDTH,
  PROJECTIONS,
  codeFor,
  d3Snippet,
  distortionAt,
  exportProjectionSvg,
  fitProjection,
  invertPoint,
  landMultiPolygon,
  projectionById,
  renderProjection,
  tissotCircles,
  toD3Winding,
} from './mapProjections';
import { WORLD_LAND } from './data/worldLand110m';
import { GEOJSON_EXAMPLE } from './geoExamples';
import { readGeoJson } from './geoJson';

const land = landMultiPolygon(WORLD_LAND);
const allLayers = { land: true, graticule: true, tissot: true };
const byId = (id: string) => {
  const info = projectionById(id);
  if (!info) throw new Error(`no projection ${id}`);
  return info;
};

describe('catalogue', () => {
  it('has unique ids, complete descriptions and a valid default', () => {
    expect(new Set(PROJECTIONS.map((p) => p.id)).size).toBe(PROJECTIONS.length);
    expect(projectionById(DEFAULT_PROJECTION_ID)).toBeDefined();
    for (const p of PROJECTIONS) {
      for (const text of [p.name, p.preserves, p.origin, p.goodFor, p.watchOut, p.d3]) expect(text.length).toBeGreaterThan(3);
      expect(p.proj(0, 0)).toMatch(/^\+proj=\w+/);
    }
  });
});

describe('the land data', () => {
  it('is wound the way d3-geo expects: every polygon is smaller than a hemisphere', () => {
    // A reversed ring would read as "the whole globe except this island" — area close to 4π.
    if (land.type !== 'MultiPolygon') throw new Error('expected a MultiPolygon');
    for (const coordinates of land.coordinates) expect(geoArea({ type: 'Polygon', coordinates })).toBeLessThan(2 * Math.PI);
    // Land is about 29% of the Earth's surface.
    expect(geoArea(land) / (4 * Math.PI)).toBeCloseTo(0.29, 1);
  });
});

describe('renderProjection', () => {
  for (const info of PROJECTIONS) {
    it(`${info.name}: draws every layer, fits the frame, and the land never floods the map`, () => {
      const map = renderProjection({ projection: info, centre: info.defaultCentre, layers: allLayers, land, overlay: null });
      expect(map.width).toBe(MAP_WIDTH);
      expect(map.height).toBeGreaterThan(200);
      expect(map.height).toBeLessThanOrEqual(MAP_WIDTH);
      for (const layer of [map.sphere, map.graticule, map.land, map.tissot]) expect(layer).toMatch(/^M/);
      const path = geoPath(map.projection);
      const sphereArea = path.area({ type: 'Sphere' });
      expect(path.area(land) / sphereArea).toBeLessThan(0.8);
      const [[x0, y0], [x1, y1]] = path.bounds({ type: 'Sphere' });
      expect(x0).toBeGreaterThanOrEqual(0);
      expect(y0).toBeGreaterThanOrEqual(0);
      expect(x1).toBeLessThanOrEqual(MAP_WIDTH + 0.5);
      expect(y1).toBeLessThanOrEqual(map.height + 0.5);
    });
  }

  it('leaves switched-off layers empty', () => {
    const map = renderProjection({ projection: byId('robinson'), centre: [0, 0], layers: { land: false, graticule: false, tissot: false }, land, overlay: null });
    expect([map.land, map.graticule, map.tissot]).toEqual(['', '', '']);
    expect(map.sphere).not.toBe('');
  });

  it('draws user data as areas, lines and points, without flooding the globe', () => {
    const read = readGeoJson(GEOJSON_EXAMPLE);
    if (!read.ok) throw new Error(read.error);
    const map = renderProjection({ projection: byId('equal-earth'), centre: [0, 0], layers: allLayers, land, overlay: read.value.collection });
    expect(map.overlayArea).toMatch(/^M/);
    expect(map.overlayLine).toMatch(/^M/);
    expect(map.overlayPoint).toMatch(/^M/);
    // The Bermuda Triangle is about 0.2% of the Earth; a reversed ring would be about 99.8%.
    const path = geoPath(map.projection);
    const triangle = read.value.collection.features[3]?.geometry;
    const wound = triangle ? toD3Winding(triangle) : null;
    if (!wound) throw new Error('expected the triangle');
    expect(path.area(wound as Parameters<typeof path.area>[0]) / path.area({ type: 'Sphere' })).toBeLessThan(0.01);
  });

  it('rotating the centre moves the map', () => {
    const a = renderProjection({ projection: byId('orthographic'), centre: [0, 0], layers: allLayers, land, overlay: null });
    const b = renderProjection({ projection: byId('orthographic'), centre: [120, -30], layers: allLayers, land, overlay: null });
    expect(a.land).not.toBe(b.land);
  });
});

describe('toD3Winding', () => {
  it('turns an RFC 7946 (counter-clockwise) polygon into a small d3 polygon, and repairs it first', () => {
    const open = { type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] };
    const wound = toD3Winding(open);
    if (wound?.type !== 'Polygon') throw new Error('expected a polygon');
    expect(wound.coordinates[0]).toHaveLength(5);
    expect(geoArea(wound as Parameters<typeof geoArea>[0])).toBeLessThan(0.001);
  });

  it('drops what cannot be drawn and leaves points and lines alone', () => {
    expect(toD3Winding({ type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] })).toBeNull();
    expect(toD3Winding({ type: 'Point', coordinates: [1, 2] })).toEqual({ type: 'Point', coordinates: [1, 2] });
  });
});

describe('tissotCircles', () => {
  it('makes 60 equal small circles', () => {
    const circles = tissotCircles(4);
    if (circles.type !== 'MultiPolygon') throw new Error('expected a MultiPolygon');
    expect(circles.coordinates).toHaveLength(60);
    const areas = circles.coordinates.map((coordinates) => geoArea({ type: 'Polygon', coordinates }));
    expect(Math.max(...areas) / Math.min(...areas)).toBeCloseTo(1, 6);
  });
});

describe('distortionAt', () => {
  const fitted = (id: string, centre: [number, number] = [0, 0]) => fitProjection(byId(id), centre).projection;

  it('Mercator: conformal, with area scale 1/cos²φ (×4 at 60°)', () => {
    const d = distortionAt(fitted('mercator'), 30, 60);
    expect(d?.areaScale).toBeCloseTo(4, 3);
    expect(d?.maxAngle).toBeCloseTo(0, 3);
    expect(distortionAt(fitted('mercator'), 0, 0)?.areaScale).toBeCloseTo(1, 4);
  });

  for (const id of ['equal-earth', 'mollweide', 'gall-peters', 'albers', 'lambert-azimuthal', 'sinusoidal']) {
    it(`${id}: equal-area everywhere, though angles are not kept`, () => {
      const projection = fitted(id);
      for (const [lon, lat] of [[20, 10], [-60, 45], [100, -35]] as const) {
        expect(distortionAt(projection, lon, lat)?.areaScale).toBeCloseTo(1, 3);
      }
      // Away from any standard parallel (Albers is distortion-free along 20° and 50°).
      expect(distortionAt(projection, 60, 75)?.maxAngle ?? 0).toBeGreaterThan(1);
    });
  }

  for (const id of ['stereographic', 'lambert-conic', 'transverse-mercator']) {
    it(`${id}: conformal, so no angular distortion`, () => {
      expect(distortionAt(fitted(id, [10, 20]), 25, 35)?.maxAngle).toBeCloseTo(0, 2);
    });
  }

  it('Orthographic: true at the centre, foreshortened towards the edge', () => {
    const projection = fitted('orthographic', [0, 0]);
    expect(distortionAt(projection, 0, 0)?.areaScale).toBeCloseTo(1, 4);
    expect(distortionAt(projection, 60, 0)?.areaScale).toBeCloseTo(0.5, 3); // cos 60°
  });

  for (const info of PROJECTIONS) {
    it(`${info.name}: gives a reading near its own centre`, () => {
      const [lon, lat] = info.defaultCentre;
      const safeLat = Math.max(-80, Math.min(80, lat));
      const d = distortionAt(fitProjection(info, info.defaultCentre).projection, lon + 1, safeLat);
      expect(d).not.toBeNull();
      expect(d?.areaScale).toBeGreaterThan(0);
    });
  }

  it('returns null at the poles and off the map', () => {
    expect(distortionAt(fitted('mercator'), 0, 89.5)).toBeNull();
    expect(distortionAt(fitted('orthographic'), 170, 0)).toBeNull();
  });
});

describe('invertPoint', () => {
  it('round-trips a point on the map and rejects one outside the globe', () => {
    const { projection } = fitProjection(byId('orthographic'), [0, 0]);
    const xy = projection([10, 20]);
    if (!xy) throw new Error('should project');
    const back = invertPoint(projection, xy[0], xy[1]);
    expect(back?.[0]).toBeCloseTo(10, 6);
    expect(back?.[1]).toBeCloseTo(20, 6);
    expect(invertPoint(projection, 1, 1)).toBeNull();
  });
});

describe('exportProjectionSvg', () => {
  it('is a standalone, well-formed SVG with literal colours and an escaped title', () => {
    const map = renderProjection({ projection: byId('robinson'), centre: [0, 0], layers: allLayers, land, overlay: null });
    const svg = exportProjectionSvg(map, 'Robinson <world> & more');
    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${map.height}"`)).toBe(true);
    expect(svg).toContain('<title>Robinson &lt;world&gt; &amp; more</title>');
    expect(svg).not.toContain('var(');
    expect(new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagName('parsererror')).toHaveLength(0);
  });
});

describe('snippets', () => {
  it('writes PROJ strings with the centre where the projection uses one', () => {
    expect(byId('mercator').proj(0, 0)).toBe('+proj=merc +datum=WGS84 +units=m +no_defs');
    expect(byId('robinson').proj(150, 0)).toBe('+proj=robin +lon_0=150 +datum=WGS84 +units=m +no_defs');
    expect(byId('orthographic').proj(-20, 25)).toBe('+proj=ortho +lat_0=25 +lon_0=-20 +datum=WGS84 +units=m +no_defs');
  });

  it('gives an EPSG/ESRI code only for the standard Greenwich-centred version', () => {
    expect(codeFor(byId('equal-earth'), [0, 0])).toBe('EPSG:8857');
    expect(codeFor(byId('equal-earth'), [150, 0])).toBeUndefined();
    expect(codeFor(byId('gall-peters'), [0, 0])).toBeUndefined();
  });

  it('writes a d3 snippet with the rotation when centred elsewhere', () => {
    expect(d3Snippet(byId('robinson'), [0, 0])).toBe("const projection = d3.geoRobinson()\n  .fitSize([width, height], { type: 'Sphere' });");
    expect(d3Snippet(byId('orthographic'), [-20, 25])).toContain('.rotate([20, -25])');
  });
});
