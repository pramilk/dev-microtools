import { describe, it, expect } from 'vitest';
import { computeRoute, featuresBbox, formatBearing, formatDistance, isDistanceUnit, routeFeatures, routeSummary } from './distanceRoute';
import { parsePointLines } from './geoCoordinates';

const points = (text: string) => parsePointLines(text).points;

describe('computeRoute', () => {
  it('measures each leg on the ellipsoid and totals them', () => {
    const route = computeRoute(points('London: 51.4700, -0.4543\nNew York: 40.6413, -73.7781\nLos Angeles: 33.9416, -118.4085'));
    expect(route.legs).toHaveLength(2);
    expect(route.legs.every((leg) => leg.ellipsoidal)).toBe(true);
    // LHR–JFK is about 5 555 km; JFK–LAX about 3 983 km.
    expect(route.legs[0]?.distance).toBeGreaterThan(5_550_000);
    expect(route.legs[0]?.distance).toBeLessThan(5_560_000);
    expect(route.legs[1]?.distance).toBeGreaterThan(3_975_000);
    expect(route.legs[1]?.distance).toBeLessThan(3_990_000);
    expect(route.total).toBeCloseTo((route.legs[0]?.distance ?? 0) + (route.legs[1]?.distance ?? 0), 6);
    // Heading west-north-west out of London, arriving heading south-west.
    expect(route.legs[0]?.initialBearing).toBeGreaterThan(285);
    expect(route.legs[0]?.initialBearing).toBeLessThan(290);
    expect(route.rhumbTotal).toBeGreaterThan(route.total);
  });

  it('falls back to the sphere for antipodal points and says so', () => {
    const route = computeRoute(points('0, 0\n0, 180'));
    expect(route.legs[0]?.ellipsoidal).toBe(false);
    expect(route.legs[0]?.distance).toBeCloseTo(Math.PI * 6_371_008.8, 0);
  });

  it('has no legs for fewer than two points', () => {
    expect(computeRoute(points('51.5, -0.1')).legs).toEqual([]);
    expect(computeRoute([]).total).toBe(0);
  });
});

describe('formatting', () => {
  it('formats distances in each unit with sensible precision', () => {
    expect(formatDistance(5_555_123, 'km')).toBe('5,555.1 km');
    expect(formatDistance(5_555_123, 'mi')).toBe('3,451.8 mi');
    expect(formatDistance(1852, 'nmi')).toBe('1.000 nmi');
    expect(formatDistance(42.123, 'm')).toBe('42.12 m');
    expect(formatDistance(123_456.7, 'km')).toBe('123.46 km');
  });

  it('formats bearings with a compass point, and undefined ones as a dash', () => {
    expect(formatBearing(288.31)).toBe('288.31° (WNW)');
    expect(formatBearing(Number.NaN)).toBe('—');
  });

  it('validates unit ids', () => {
    expect(isDistanceUnit('nmi')).toBe(true);
    expect(isDistanceUnit('furlong')).toBe(false);
    expect(isDistanceUnit(3)).toBe(false);
  });

  it('summarises a route as copyable text, by label or coordinates', () => {
    const route = computeRoute(points('A: 0, 0\n0, 1\nC: 1, 1'));
    const text = routeSummary(route, 'km');
    expect(text.split('\n')).toHaveLength(3);
    expect(text).toMatch(/^1\. A → 0\.00000, 1\.00000: 111\.32 km, initial bearing 90\.00° \(E\)/);
    // 111.32 km along the equator plus 110.57 km up a meridian (degrees of latitude are shorter).
    expect(text).toMatch(/Total: 221\.89 km$/);
  });
});

describe('routeFeatures', () => {
  it('draws great circles, optional rhumb lines and the stops, split at the antimeridian', () => {
    const pts = points('Tokyo: 35.55, 139.78\nSan Francisco: 37.62, -122.38');
    const route = computeRoute(pts);
    const withRhumb = routeFeatures(pts, route, true);
    expect(withRhumb.features.map((f) => f.properties?.['kind'])).toEqual(['great-circle', 'rhumb', 'point', 'point']);
    const gc = withRhumb.features[0]?.geometry;
    expect(gc?.type === 'MultiLineString' && gc.coordinates.length).toBe(2);
    // The great circle bows north towards the Aleutians; the rhumb stays between the endpoints.
    const maxLat = (i: number) => {
      const g = withRhumb.features[i]?.geometry;
      return g?.type === 'MultiLineString' ? Math.max(...g.coordinates.flat().map((p) => p[1] ?? 0)) : 0;
    };
    expect(maxLat(0)).toBeGreaterThan(45);
    expect(maxLat(1)).toBeLessThanOrEqual(37.62 + 1e-9);
    for (const f of withRhumb.features) {
      const g = f.geometry;
      if (g?.type === 'MultiLineString') for (const p of g.coordinates.flat()) expect(Math.abs(p[0] ?? 0)).toBeLessThanOrEqual(180);
    }
    expect(routeFeatures(pts, route, false).features).toHaveLength(3);
  });

  it('frames everything drawn', () => {
    const pts = points('0, 0\n10, 20');
    const box = featuresBbox(routeFeatures(pts, computeRoute(pts), false));
    expect(box?.[0]).toBeCloseTo(0, 9);
    expect(box?.[2]).toBeCloseTo(20, 9);
    expect(featuresBbox({ type: 'FeatureCollection', features: [] })).toBeNull();
  });
});
