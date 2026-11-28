import { describe, it, expect } from 'vitest';
import {
  MAX_LATITUDE,
  WORLD_VIEW,
  clientToMap,
  collectionShapes,
  coordinateDecimals,
  exportMapSvg,
  featureMarkup,
  fitView,
  geometryShapes,
  graticulePath,
  graticuleStep,
  landPath,
  panView,
  project,
  unproject,
  withAspect,
  zoomView,
} from './geoMap';
import { readGeoJson } from './geoJson';
import { GEOJSON_EXAMPLE } from './geoExamples';
import { WORLD_LAND } from './data/worldLand110m';
import { cutRingAtAntimeridian } from './geoMap';

// Regression: the land polygons are spherical, so Russia, Fiji and Antarctica cross the
// antimeridian and drew as bands straight across the flat map. landPath now cuts them.
describe('cutRingAtAntimeridian', () => {
  const allPieces = () => WORLD_LAND.flatMap((polygon) => polygon.flatMap((ring) => cutRingAtAntimeridian(ring)));

  it('leaves a ring that does not cross ±180 as one piece', () => {
    expect(cutRingAtAntimeridian([0, 0, 1, 0, 1, 1, 0, 0])).toEqual([[[0, 0], [1, 0], [1, 1]]]);
  });

  it('splits a ring that crosses the antimeridian into one piece on each side', () => {
    const pieces = cutRingAtAntimeridian([170, 10, -170, 10, -170, 20, 170, 20, 170, 10]);
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) for (const [lon] of piece) expect(Math.abs(lon)).toBeLessThanOrEqual(180);
    expect(pieces.some((p) => p.some(([lon]) => lon === 180))).toBe(true);
    expect(pieces.some((p) => p.some(([lon]) => lon === -180))).toBe(true);
  });

  it('closes a ring around a pole along that pole', () => {
    const southPole = [-180, -70, -90, -75, 0, -70, 90, -75, 180, -70];
    const [piece] = cutRingAtAntimeridian(southPole);
    expect(piece?.some(([, lat]) => lat === -90)).toBe(true);
  });

  it('on the real data: no piece leaves −180…180 or jumps more than 180° (except along a pole)', () => {
    for (const piece of allPieces()) {
      piece.forEach(([lon, lat], i) => {
        expect(Math.abs(lon)).toBeLessThanOrEqual(180);
        const prev = piece[i - 1];
        const alongPole = Math.abs(lat) === 90 && Math.abs(prev?.[1] ?? 0) === 90;
        if (prev && !alongPole) expect(Math.abs(lon - prev[0])).toBeLessThanOrEqual(180);
      });
    }
  });

  it('on the real data: Russia reaches both +180 and −180, and Antarctica closes along the South Pole', () => {
    const pieces = allPieces();
    const touches = (edge: number) => pieces.some((p) => p.some(([lon, lat]) => lon === edge && lat > 60));
    expect(touches(180)).toBe(true);
    expect(touches(-180)).toBe(true);
    expect(pieces.some((p) => p.some(([, lat]) => lat === -90))).toBe(true);
  });
});

describe('Web Mercator projection', () => {
  it('maps the latitude limit to ±180 and the equator to 0', () => {
    expect(project(0, MAX_LATITUDE)[1]).toBeCloseTo(-180, 9);
    expect(project(0, -MAX_LATITUDE)[1]).toBeCloseTo(180, 9);
    const [x, y] = project(123, 0);
    expect(x).toBe(123);
    expect(y).toBeCloseTo(0, 12);
  });

  it('clamps the poles instead of returning Infinity', () => {
    expect(Number.isFinite(project(0, 90)[1])).toBe(true);
    expect(project(0, 90)[1]).toBeCloseTo(-180, 6);
  });

  it('unproject inverts project', () => {
    for (const [lon, lat] of [[-122.4, 37.8], [151.2, -33.9], [0, 0], [10, 80]] as const) {
      const [x, y] = project(lon, lat);
      const [lon2, lat2] = unproject(x, y);
      expect(lon2).toBeCloseTo(lon, 9);
      expect(lat2).toBeCloseTo(lat, 9);
    }
  });
});

describe('views', () => {
  it('fits a bbox with padding at the requested aspect', () => {
    const view = fitView([-10, -10, 10, 10], 2);
    expect(view.width / view.height).toBeCloseTo(2, 9);
    const [x1, y1] = project(-10, 10);
    const [x2, y2] = project(10, -10);
    expect(view.x).toBeLessThan(x1);
    expect(view.y).toBeLessThan(y1);
    expect(view.x + view.width).toBeGreaterThan(x2);
    expect(view.y + view.height).toBeGreaterThan(y2);
  });

  it('gives a single point a small finite window, and no data the whole world', () => {
    const point = fitView([5, 5, 5, 5], 1);
    expect(point.width).toBeGreaterThan(0);
    expect(point.width).toBeLessThan(1);
    // No data: the inhabited world, not the full Mercator square.
    const world = fitView(null, 1.5);
    expect(world.width).toBeCloseTo(360, 6);
    expect(world.height).toBeLessThan(WORLD_VIEW.height);
  });

  it('withAspect keeps the centre and grows only the short side', () => {
    const view = withAspect({ x: 0, y: 0, width: 10, height: 10 }, 2);
    expect(view).toEqual({ x: -5, y: 0, width: 20, height: 10 });
    expect(withAspect({ x: 0, y: 0, width: 10, height: 10 }, NaN).width / 10).toBeCloseTo(1.6, 9);
  });

  it('zooms about an anchor, which stays put', () => {
    const view = { x: 0, y: 0, width: 100, height: 50 };
    const zoomed = zoomView(view, 2, [25, 25]);
    expect(zoomed).toEqual({ x: 12.5, y: 12.5, width: 50, height: 25 });
    // The anchor's fractional position within the view is unchanged.
    expect((25 - zoomed.x) / zoomed.width).toBeCloseTo((25 - view.x) / view.width, 9);
  });

  it('clamps zoom at both ends', () => {
    expect(zoomView(WORLD_VIEW, 1e-6).width).toBe(720);
    expect(zoomView({ x: 0, y: 0, width: 1e-6, height: 1e-6 }, 100).width).toBe(1e-6);
  });

  it('pans by projected units', () => {
    expect(panView({ x: 1, y: 2, width: 3, height: 4 }, 10, -1)).toEqual({ x: 11, y: 1, width: 3, height: 4 });
  });

  it('maps client coordinates through a letterboxed (meet) viewBox', () => {
    // A 2:1 view in a square 200px box: drawn 200×100, centred with 50px bars above and below.
    const view = { x: 0, y: 0, width: 20, height: 10 };
    const rect = { left: 10, top: 20, width: 200, height: 200 };
    expect(clientToMap(rect, view, 10, 70)).toEqual([0, 0]);
    expect(clientToMap(rect, view, 210, 170)).toEqual([20, 10]);
    expect(clientToMap(rect, view, 110, 120)).toEqual([10, 5]);
  });
});

describe('paths', () => {
  it('builds area, line and dot paths per feature', () => {
    const shapes = geometryShapes(
      {
        type: 'GeometryCollection',
        geometries: [
          { type: 'Point', coordinates: [0, 0] },
          { type: 'LineString', coordinates: [[0, 0], [10, 0]] },
          { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
        ],
      },
      3,
      2
    );
    expect(shapes.index).toBe(3);
    expect(shapes.point).toBe('M0 0h0');
    expect(shapes.line).toBe('M0 0L10 0');
    expect(shapes.area).toMatch(/^M0 0L1 0L1 -1\d*\.?\d*L0 0Z$/);
  });

  it('skips null geometries but keeps each feature’s original index', () => {
    const shapes = collectionShapes(
      {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: null, geometry: null },
          { type: 'Feature', properties: null, geometry: { type: 'Point', coordinates: [1, 1] } },
        ],
      },
      2
    );
    expect(shapes.map((s) => s.index)).toEqual([1]);
  });

  it('feature markup tags each path, draws areas under lines under points, and contains no property text', () => {
    const read = readGeoJson(GEOJSON_EXAMPLE);
    if (!read.ok) throw new Error(read.error);
    const markup = featureMarkup(collectionShapes(read.value.collection, 4));
    expect(markup.indexOf('geo-area')).toBeLessThan(markup.indexOf('geo-line'));
    expect(markup.indexOf('geo-line')).toBeLessThan(markup.indexOf('geo-point'));
    expect(markup).toContain('data-feature="3"');
    expect(markup).not.toContain('Heathrow');
  });

  it('chooses more decimals for smaller extents', () => {
    expect(coordinateDecimals([-180, -80, 180, 80])).toBeLessThan(coordinateDecimals([-122.42, 37.77, -122.41, 37.78]));
    expect(coordinateDecimals(null)).toBe(3);
  });

  it('turns flat land rings into one closed path', () => {
    expect(landPath([[[0, 0, 1, 0, 1, 1, 0, 0]]])).toMatch(/^M0 0L1 0L1 -1\.?\d*Z$/);
  });
});

describe('graticule', () => {
  it('picks a step giving at least four lines', () => {
    expect(graticuleStep(360)).toBe(90);
    expect(graticuleStep(40)).toBe(10);
    expect(graticuleStep(0.3)).toBe(0.05);
  });

  it('draws lines only within the visible area', () => {
    const d = graticulePath(fitView([0, 0, 1, 1], 1));
    expect(d).toMatch(/^M/);
    expect(d).not.toContain('M90 ');
    expect(graticulePath(WORLD_VIEW).match(/V/g)?.length).toBe(5); // -180, -90, 0, 90, 180
  });
});

describe('exportMapSvg', () => {
  it('produces a standalone SVG with literal colours and map-unit stroke widths', () => {
    const read = readGeoJson(GEOJSON_EXAMPLE);
    if (!read.ok) throw new Error(read.error);
    const shapes = collectionShapes(read.value.collection, 4);
    const svg = exportMapSvg({ view: fitView([-81, 18, -64, 33], 1.6), shapes, width: 800, height: 500, land: 'M0 0L1 1Z' });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"')).toBe(true);
    expect(svg).not.toContain('var(');
    expect(svg).not.toContain('vector-effect');
    expect(svg).toContain('fill="#e2e6ee"');
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(new DOMParser().parseFromString(svg, 'image/svg+xml').getElementsByTagName('parsererror')).toHaveLength(0);
  });
});
