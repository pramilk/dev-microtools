import { describe, it, expect } from 'vitest';
import type { FeatureCollection, Geometry } from './geoGeometry';
import { countBySeverity, validateCollection } from './geoValidate';

const collectionOf = (...geometries: Geometry[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: geometries.map((geometry) => ({ type: 'Feature', properties: null, geometry })),
});

const codes = (collection: FeatureCollection) => validateCollection(collection).map((issue) => issue.code);

const ccwSquare = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];

describe('validateCollection', () => {
  it('a valid collection has no findings', () => {
    expect(validateCollection(collectionOf({ type: 'Point', coordinates: [-80.19, 25.76] }, { type: 'Polygon', coordinates: [ccwSquare] }))).toEqual([]);
  });

  it('flags out-of-range positions once per geometry, with a count and the first offender', () => {
    const issues = validateCollection(collectionOf({ type: 'MultiPoint', coordinates: [[0, 0], [200, 10], [300, 10]] }));
    const range = issues.find((i) => i.code === 'out-of-range');
    expect(range?.message).toMatch(/2 positions/);
    expect(range?.message).toContain('[200, 10]');
    expect(range?.path).toBe('features[0].geometry');
  });

  it('diagnoses [lat, lon] order when swapping would fix every out-of-range position', () => {
    // Sydney written as [lat, lon]: the longitude 151 lands in the latitude slot.
    const issues = validateCollection(collectionOf({ type: 'Point', coordinates: [-33.87, 151.21] }));
    expect(issues[0]?.code).toBe('swapped-axes');
    expect(issues[0]?.path).toBe('');
  });

  it('diagnoses projected (metre) coordinates instead of suggesting a swap', () => {
    const issues = validateCollection(collectionOf({ type: 'Point', coordinates: [-8_926_000, 2_970_000] }));
    expect(issues[0]?.code).toBe('projected-coordinates');
    expect(issues.map((i) => i.code)).not.toContain('swapped-axes');
  });

  it('flags unclosed rings, short rings and short lines as errors', () => {
    expect(codes(collectionOf({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }))).toContain('ring-not-closed');
    expect(codes(collectionOf({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 0]]] }))).toContain('too-few-positions');
    expect(codes(collectionOf({ type: 'LineString', coordinates: [[0, 0]] }))).toContain('too-few-positions');
  });

  it('an open ring with three corners is repairable, not "too short"', () => {
    const found = codes(collectionOf({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1]]] }));
    expect(found).toContain('ring-not-closed');
    expect(found).not.toContain('too-few-positions');
  });

  it('warns about clockwise exteriors and counter-clockwise holes', () => {
    const cwExterior = ccwSquare.slice().reverse();
    const issues = validateCollection(collectionOf({ type: 'Polygon', coordinates: [cwExterior] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'winding', severity: 'warning' });

    const outer = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
    const hole = [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]];
    expect(validateCollection(collectionOf({ type: 'Polygon', coordinates: [outer, hole] }))[0]?.message).toMatch(/ring 1/);
  });

  it('labels multipolygon rings by polygon and ring', () => {
    const issues = validateCollection(collectionOf({ type: 'MultiPolygon', coordinates: [[ccwSquare], [ccwSquare.slice().reverse()]] }));
    expect(issues[0]?.message).toMatch(/polygon 1, ring 0/);
  });

  it('warns about antimeridian jumps and positions with more than three values', () => {
    expect(codes(collectionOf({ type: 'LineString', coordinates: [[179, 0], [-179, 0]] }))).toEqual(['antimeridian']);
    expect(codes(collectionOf({ type: 'Point', coordinates: [1, 2, 3, 4] }))).toEqual(['extra-dimensions']);
  });

  it('checks every part of a GeometryCollection and skips null geometries', () => {
    const collection: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: null, geometry: null },
        { type: 'Feature', properties: null, geometry: { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [0, 0] }, { type: 'Point', coordinates: [0, 95] }] } },
      ],
    };
    const issues = validateCollection(collection);
    expect(issues.find((i) => i.code === 'out-of-range')?.path).toBe('features[1].geometry part 1');
  });

  it('uses the caller’s path names', () => {
    const issues = validateCollection(collectionOf({ type: 'Point', coordinates: [0, 95] }), (i) => `row ${i + 2}`);
    expect(issues.some((i) => i.path === 'row 2')).toBe(true);
  });

  it('stays aggregated for a very large input', () => {
    const coordinates = Array.from({ length: 50_000 }, (_, i) => [200 + (i % 10), 0]);
    const issues = validateCollection(collectionOf({ type: 'MultiPoint', coordinates }));
    expect(issues.length).toBeLessThanOrEqual(2);
    expect(issues.find((i) => i.code === 'out-of-range')?.message).toMatch(/50,000 positions/);
  });

  it('countBySeverity tallies errors and warnings', () => {
    const issues = validateCollection(collectionOf({ type: 'Point', coordinates: [0, 95] }, { type: 'Polygon', coordinates: [ccwSquare.slice().reverse()] }));
    // The out-of-range point, plus the dataset-level "probably [lat, lon]" diagnosis, plus the winding warning.
    expect(countBySeverity(issues)).toEqual({ error: 2, warning: 1 });
  });
});
