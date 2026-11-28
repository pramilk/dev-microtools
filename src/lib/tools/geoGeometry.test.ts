import { describe, it, expect } from 'vitest';
import {
  type FeatureCollection,
  type Geometry,
  EARTH_RADIUS_M,
  collectionBbox,
  countPositions,
  formatArea,
  formatLength,
  geometryArea,
  geometryBbox,
  geometryLength,
  haversineDistance,
  isCounterClockwise,
  isRingClosed,
  repairGeometry,
  ringArea,
  roundPositions,
  summarizeCollection,
  swapAxes,
  transformCollection,
} from './geoGeometry';

const square = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];

describe('bbox and counting', () => {
  it('computes the bbox of every geometry type, including nested collections', () => {
    const geometry: Geometry = {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', coordinates: [10, -5] },
        { type: 'MultiPolygon', coordinates: [[[[-20, 0], [0, 40], [5, 0], [-20, 0]]]] },
      ],
    };
    expect(geometryBbox(geometry)).toEqual([-20, -5, 10, 40]);
    expect(countPositions(geometry)).toBe(5);
  });

  it('returns null for a null geometry and an empty collection', () => {
    expect(geometryBbox(null)).toBeNull();
    expect(collectionBbox({ type: 'FeatureCollection', features: [] })).toBeNull();
    expect(countPositions(null)).toBe(0);
  });

  it('ignores non-finite values rather than producing a NaN bbox', () => {
    expect(geometryBbox({ type: 'MultiPoint', coordinates: [[NaN, 1], [2, 3]] })).toEqual([2, 3, 2, 3]);
  });
});

describe('rings', () => {
  it('detects closed rings and orientation', () => {
    expect(isRingClosed(square)).toBe(true);
    expect(isRingClosed(square.slice(0, -1))).toBe(false);
    expect(isCounterClockwise(square)).toBe(true);
    expect(isCounterClockwise(square.slice().reverse())).toBe(false);
  });
});

describe('geodesic measures', () => {
  it('one degree of longitude on the equator is 2πR/360', () => {
    expect(haversineDistance([0, 0], [1, 0])).toBeCloseTo((2 * Math.PI * EARTH_RADIUS_M) / 360, 3);
  });

  it('London to Paris is about 343.5 km', () => {
    expect(haversineDistance([-0.1278, 51.5074], [2.3522, 48.8566]) / 1000).toBeCloseTo(343.5, 0);
  });

  it('sums line length over LineString and MultiLineString, ignoring points and polygons', () => {
    const oneDegree = haversineDistance([0, 0], [1, 0]);
    const geometry: Geometry = {
      type: 'GeometryCollection',
      geometries: [
        { type: 'LineString', coordinates: [[0, 0], [1, 0], [2, 0]] },
        { type: 'MultiLineString', coordinates: [[[0, 0], [1, 0]]] },
        { type: 'Polygon', coordinates: [square] },
        { type: 'Point', coordinates: [0, 0] },
      ],
    };
    expect(geometryLength(geometry)).toBeCloseTo(3 * oneDegree, 3);
  });

  it('a 1°×1° cell at the equator has area R²·Δλ·(sin φ2 − sin φ1)', () => {
    const expected = EARTH_RADIUS_M ** 2 * (Math.PI / 180) * Math.sin(Math.PI / 180);
    expect(ringArea(square) / expected).toBeCloseTo(1, 4);
    // Orientation and closing point do not change the area.
    expect(ringArea(square.slice().reverse())).toBeCloseTo(ringArea(square), 0);
    expect(ringArea(square.slice(0, -1))).toBeCloseTo(ringArea(square), 0);
  });

  it('subtracts holes and sums multipolygons', () => {
    const outer = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
    const hole = [[0.5, 0.5], [0.5, 1.5], [1.5, 1.5], [1.5, 0.5], [0.5, 0.5]];
    const withHole = geometryArea({ type: 'Polygon', coordinates: [outer, hole] });
    expect(withHole).toBeCloseTo(ringArea(outer) - ringArea(hole), 0);
    expect(geometryArea({ type: 'MultiPolygon', coordinates: [[square], [square]] })).toBeCloseTo(2 * ringArea(square), 0);
  });

  it('degenerate inputs measure zero rather than NaN', () => {
    expect(ringArea([[0, 0], [1, 1]])).toBe(0);
    expect(geometryLength({ type: 'LineString', coordinates: [[0, 0]] })).toBe(0);
    expect(geometryArea(null)).toBe(0);
  });
});

describe('transforms', () => {
  it('swapAxes swaps the first two values and keeps altitude', () => {
    expect(swapAxes({ type: 'Point', coordinates: [51.5, -0.12, 30] })).toEqual({ type: 'Point', coordinates: [-0.12, 51.5, 30] });
  });

  it('roundPositions rounds every value without mutating the input', () => {
    const input: Geometry = { type: 'LineString', coordinates: [[1.23456789, 2.98765432], [3, 4]] };
    expect(roundPositions(input, 3)).toEqual({ type: 'LineString', coordinates: [[1.235, 2.988], [3, 4]] });
    expect(input.coordinates[0]).toEqual([1.23456789, 2.98765432]);
  });

  it('repairGeometry closes rings, removes duplicates and fixes winding', () => {
    const clockwiseOpen = [[0, 0], [0, 1], [0, 1], [1, 1], [1, 0]];
    const repaired = repairGeometry({ type: 'Polygon', coordinates: [clockwiseOpen] });
    expect(repaired?.type).toBe('Polygon');
    if (repaired?.type !== 'Polygon') return;
    const [ring = []] = repaired.coordinates;
    expect(isRingClosed(ring)).toBe(true);
    expect(isCounterClockwise(ring)).toBe(true);
    expect(ring).toHaveLength(5);
  });

  it('repairGeometry makes holes clockwise', () => {
    const outer = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
    const ccwHole = [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]];
    const repaired = repairGeometry({ type: 'Polygon', coordinates: [outer, ccwHole] });
    if (repaired?.type !== 'Polygon') throw new Error('expected a polygon');
    expect(isCounterClockwise(repaired.coordinates[1] ?? [])).toBe(false);
  });

  it('repairGeometry drops what cannot be repaired', () => {
    expect(repairGeometry({ type: 'Polygon', coordinates: [[[0, 0], [1, 1], [0, 0]]] })).toBeNull();
    expect(repairGeometry({ type: 'LineString', coordinates: [[0, 0], [0, 0]] })).toBeNull();
    const multi = repairGeometry({ type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 1]]], [square]] });
    expect(multi?.type === 'MultiPolygon' && multi.coordinates.length).toBe(1);
  });

  it('transformCollection applies swap, then repair, then rounding', () => {
    const collection: FeatureCollection = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { a: 1 }, geometry: { type: 'Point', coordinates: [51.123456, -0.987654] } }],
    };
    const out = transformCollection(collection, { swap: true, repair: true, decimals: 2 });
    expect(out.features[0]?.geometry).toEqual({ type: 'Point', coordinates: [-0.99, 51.12] });
    expect(out.features[0]?.properties).toEqual({ a: 1 });
    expect(transformCollection(collection, { swap: false, repair: false, decimals: null })).toBe(collection);
  });
});

describe('summary and formatting', () => {
  it('summarises types, positions, null geometries and measures', () => {
    const summary = summarizeCollection({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: null, geometry: { type: 'Point', coordinates: [0, 0] } },
        { type: 'Feature', properties: null, geometry: { type: 'Polygon', coordinates: [square] } },
        { type: 'Feature', properties: null, geometry: null },
      ],
    });
    expect(summary).toMatchObject({ featureCount: 3, nullGeometryCount: 1, positionCount: 6, typeCounts: { Point: 1, Polygon: 1 }, bbox: [0, 0, 1, 1] });
    expect(summary.totalArea).toBeGreaterThan(1e10);
  });

  it('formats lengths and areas in sensible units', () => {
    expect(formatLength(850)).toBe('850 m');
    expect(formatLength(1234.5)).toBe('1.23 km');
    expect(formatLength(343_560)).toBe('344 km');
    expect(formatArea(120)).toBe('120 m²');
    expect(formatArea(52_000)).toBe('5.2 ha');
    expect(formatArea(1_234_567_890)).toBe('1,235 km²');
  });
});
