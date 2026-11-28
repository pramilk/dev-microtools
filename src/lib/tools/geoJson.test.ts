import { describe, it, expect } from 'vitest';
import { readGeoJson, writeGeoJson } from './geoJson';
import { GEOJSON_EXAMPLE, GEO_EXAMPLES } from './geoExamples';
import { readGeoInput } from './geoReaders';
import type { FeatureCollection } from './geoGeometry';

const read = (value: unknown) => {
  const result = readGeoJson(typeof value === 'string' ? value : JSON.stringify(value));
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const codes = (value: unknown) => read(value).issues.map((i) => i.code);

const point = { type: 'Point', coordinates: [1, 2] };
const feature = (geometry: unknown = point, extra: Record<string, unknown> = {}) => ({ type: 'Feature', properties: {}, geometry, ...extra });

describe('readGeoJson — valid input', () => {
  it('reads the default example without findings', () => {
    const { collection, issues } = read(GEOJSON_EXAMPLE);
    expect(issues).toEqual([]);
    expect(collection.features.map((f) => f.geometry?.type)).toEqual(['Point', 'Point', 'LineString', 'Polygon']);
  });

  it('every gallery example is auto-detected as its format and is clean; only "Broken data" has findings', () => {
    const expectedFormat: Record<string, string> = {
      flight: 'geojson',
      pentagon: 'geojson',
      wonders: 'kml',
      capitals: 'csv',
      states: 'wkt',
      run: 'gpx',
      polyline: 'polyline',
      broken: 'geojson',
    };
    expect(GEO_EXAMPLES.map((e) => e.id).sort()).toEqual(Object.keys(expectedFormat).sort());
    for (const example of GEO_EXAMPLES) {
      const result = readGeoInput(example.text);
      if (!result.ok) throw new Error(`${example.id}: ${result.error}`);
      expect(result.value.format, example.id).toBe(expectedFormat[example.id]);
      expect(result.value.collection.features.length, example.id).toBeGreaterThan(0);
      if (example.id === 'broken') {
        expect(result.value.issues.map((i) => i.code)).toEqual(['missing-properties', 'swapped-axes', 'out-of-range', 'out-of-range', 'out-of-range', 'ring-not-closed']);
      } else {
        expect(result.value.issues, example.id).toEqual([]);
      }
    }
    const pentagon = read(GEO_EXAMPLES.find((e) => e.id === 'pentagon')?.text ?? '').collection.features[0]?.geometry;
    expect(pentagon?.type === 'Polygon' && pentagon.coordinates).toHaveLength(2);
  });

  it('accepts a bare geometry and a lone Feature, recording their paths', () => {
    expect(read(point).geometryPaths).toEqual(['geometry']);
    expect(read(feature()).geometryPaths).toEqual(['feature.geometry']);
    expect(read({ type: 'FeatureCollection', features: [feature()] }).geometryPaths).toEqual(['features[0].geometry']);
  });

  it('keeps null geometries, ids, altitude and foreign members', () => {
    const { collection, issues } = read({
      type: 'FeatureCollection',
      name: 'layer',
      features: [feature(null, { id: 7, style: { stroke: 'red' } }), feature({ type: 'Point', coordinates: [1, 2, 300] })],
    });
    expect(issues).toEqual([]);
    expect(collection.foreign).toEqual({ name: 'layer' });
    expect(collection.features[0]).toMatchObject({ id: 7, geometry: null, foreign: { style: { stroke: 'red' } } });
    expect(collection.features[1]?.geometry).toEqual({ type: 'Point', coordinates: [1, 2, 300] });
  });

  it('reads newline-delimited GeoJSON and RFC 8142 text sequences', () => {
    const lines = [feature(), feature({ type: 'Point', coordinates: [3, 4] })].map((f) => JSON.stringify(f));
    expect(read(lines.join('\n')).collection.features).toHaveLength(2);
    expect(read(lines.map((l) => `\x1e${l}`).join('\n')).collection.features).toHaveLength(2);
  });

  it('keeps Unicode property values intact', () => {
    const { collection } = read({ type: 'FeatureCollection', features: [feature(point, { properties: { name: 'São Paulo 🇧🇷', 名前: '東京' } })] });
    expect(collection.features[0]?.properties).toEqual({ name: 'São Paulo 🇧🇷', 名前: '東京' });
  });
});

describe('readGeoJson — findings', () => {
  it('fails clearly on empty, malformed or non-GeoJSON JSON', () => {
    const bad = readGeoJson('{"type": "FeatureCollection", "features": [');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/not valid JSON/);
    const notGeo = readGeoJson('{"type": "Topology", "objects": {}}');
    expect(!notGeo.ok && notGeo.error).toMatch(/"Topology" is not a GeoJSON type/);
    expect(readGeoJson('{"name": "x"}').ok).toBe(false);
    expect(readGeoJson('42').ok).toBe(false);
    expect(readGeoJson('{"type": "FeatureCollection"}').ok).toBe(false);
  });

  it('suggests the right case for a mis-cased type', () => {
    const issue = read(feature({ type: 'point', coordinates: [1, 2] })).issues[0];
    expect(issue?.code).toBe('unknown-type');
    expect(issue?.message).toMatch(/did you mean "Point"/);
  });

  it('reports badly shaped or non-numeric coordinates, explaining the expected nesting', () => {
    const shape = read(feature({ type: 'Polygon', coordinates: [[0, 0], [1, 1]] })).issues[0];
    expect(shape?.code).toBe('bad-coordinates');
    expect(shape?.message).toMatch(/array of rings/);
    expect(codes(feature({ type: 'Point', coordinates: ['1', '2'] }))).toEqual(['bad-coordinates']);
    expect(codes(feature({ type: 'Point' }))).toEqual(['bad-coordinates']);
    expect(codes(feature({ type: 'Point', coordinates: [1] }))).toEqual(['bad-coordinates']);
  });

  it('treats empty coordinate arrays as a null geometry with a warning', () => {
    const { collection, issues } = read(feature({ type: 'LineString', coordinates: [] }));
    expect(collection.features[0]?.geometry).toBeNull();
    expect(issues[0]?.severity).toBe('warning');
  });

  it('reports missing geometry / properties, bad ids, crs and a top-level array', () => {
    expect(codes({ type: 'Feature', properties: {} })).toEqual(['missing-geometry']);
    expect(codes({ type: 'Feature', geometry: point })).toEqual(['missing-properties']);
    expect(codes(feature(point, { properties: [1] }))).toEqual(['missing-properties']);
    expect(codes(feature(point, { id: { a: 1 } }))).toEqual(['bad-id']);
    expect(codes({ type: 'FeatureCollection', crs: { type: 'name' }, features: [] })).toEqual(['crs-member']);
    expect(codes([feature(), point])).toEqual(['top-level-array']);
    expect(codes({ type: 'FeatureCollection', features: [point] })).toEqual(['not-geojson']);
  });

  it('checks a declared bbox against the geometry', () => {
    expect(codes(feature(point, { bbox: [0, 0, 5, 5] }))).toEqual([]);
    expect(codes(feature(point, { bbox: [5, 5, 6, 6] }))).toEqual(['bbox-mismatch']);
    expect(codes(feature(point, { bbox: [0, 0, 5] }))).toEqual(['bbox-mismatch']);
  });

  it('warns about nested GeometryCollections but still reads them', () => {
    const nested = { type: 'GeometryCollection', geometries: [{ type: 'GeometryCollection', geometries: [point] }] };
    const { collection, issues } = read(feature(nested));
    expect(issues.map((i) => i.code)).toEqual(['nested-collection']);
    expect(collection.features[0]?.geometry?.type).toBe('GeometryCollection');
  });
});

describe('writeGeoJson', () => {
  const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', id: 'a', properties: { name: 'x' }, geometry: { type: 'LineString', coordinates: [[1, 2], [3, 4]] } }],
  };

  it('pretty-prints with each coordinate array on one line', () => {
    const text = writeGeoJson(collection);
    expect(text).toContain('"coordinates": [[1,2],[3,4]]');
    expect(text.split('\n').length).toBeLessThan(20);
    expect(JSON.parse(text)).toEqual({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: 'a', properties: { name: 'x' }, geometry: { type: 'LineString', coordinates: [[1, 2], [3, 4]] } }],
    });
  });

  it('minifies with indent 0 and round-trips through the reader', () => {
    const text = writeGeoJson(collection, 0);
    expect(text).not.toContain('\n');
    expect(read(text).collection.features[0]?.geometry).toEqual(collection.features[0]?.geometry);
  });

  it('writes foreign members back out and keeps null properties', () => {
    const text = writeGeoJson({ type: 'FeatureCollection', foreign: { name: 'layer' }, features: [{ type: 'Feature', properties: null, geometry: null, foreign: { title: 't' } }] });
    expect(JSON.parse(text)).toEqual({ type: 'FeatureCollection', name: 'layer', features: [{ type: 'Feature', title: 't', properties: null, geometry: null }] });
  });
});
