import { describe, it, expect } from 'vitest';
import type { FeatureCollection, Geometry } from './geoGeometry';
import { encodePolyline, geometryToWkt, writeCsv, writeGeoOutput, writeGpx, writeKml, writePolyline, writeWkt, GEO_OUTPUT_FORMAT_IDS } from './geoWriters';
import { decodePolyline, readCsv, readGeoInput, readGpx, readKml, readWkt } from './geoReaders';
import { readGeoJson } from './geoJson';
import { GEO_EXAMPLES } from './geoExamples';

const fc = (...features: { geometry: Geometry | null; properties?: Record<string, unknown> | null }[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: features.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: f.properties ?? null })),
});

const square = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
const hole = [[0.2, 0.2], [0.2, 0.4], [0.4, 0.4], [0.2, 0.2]];

const geometriesOf = (result: { ok: boolean } & ({ ok: true; value: { collection: FeatureCollection } } | { ok: false; error: string })) => {
  if (!result.ok) throw new Error(result.error);
  return result.value.collection.features.map((f) => f.geometry);
};

describe('WKT', () => {
  it('writes every geometry type in standard WKT', () => {
    expect(geometryToWkt({ type: 'Point', coordinates: [30, 10] })).toBe('POINT (30 10)');
    expect(geometryToWkt({ type: 'Point', coordinates: [1, 2, 3] })).toBe('POINT Z (1 2 3)');
    expect(geometryToWkt({ type: 'MultiPoint', coordinates: [[1, 2], [3, 4]] })).toBe('MULTIPOINT ((1 2), (3 4))');
    expect(geometryToWkt({ type: 'Polygon', coordinates: [square, hole] })).toBe('POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0), (0.2 0.2, 0.2 0.4, 0.4 0.4, 0.2 0.2))');
    expect(geometryToWkt({ type: 'GeometryCollection', geometries: [] })).toBe('GEOMETRYCOLLECTION EMPTY');
  });

  it('drops Z when only some positions have it, since WKT cannot mix', () => {
    expect(geometryToWkt({ type: 'LineString', coordinates: [[0, 0, 5], [1, 1]] })).toBe('LINESTRING (0 0, 1 1)');
  });

  it('round-trips through the WKT reader, one geometry per line, and notes lost properties', () => {
    const geometries: Geometry[] = [
      { type: 'Polygon', coordinates: [square, hole] },
      { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] },
      { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2] }] },
    ];
    const result = writeWkt(fc(...geometries.map((geometry) => ({ geometry, properties: { name: 'x' } })), { geometry: null }));
    expect(result.text.split('\n')).toHaveLength(3);
    expect(geometriesOf(readWkt(result.text))).toEqual(geometries);
    expect(result.notes.join(' ')).toMatch(/properties are not included.*1 feature without geometry/);
  });
});

describe('KML', () => {
  it('round-trips geometry, name, description and properties through the KML reader', () => {
    const input = fc(
      { geometry: { type: 'Point', coordinates: [2.35, 48.85, 35] }, properties: { name: 'Café <&> "Paris"', description: 'Line 1', rating: 4, tags: ['a', 'b'] } },
      { geometry: { type: 'Polygon', coordinates: [square, hole] } },
      { geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] } }
    );
    const { text, notes } = writeKml(input);
    expect(notes).toEqual([]);
    expect(text).toContain('Café &lt;&amp;&gt; &quot;Paris&quot;');
    const read = readKml(text);
    if (!read.ok) throw new Error(read.error);
    expect(read.value.collection.features.map((f) => f.geometry)).toEqual(input.features.map((f) => f.geometry));
    expect(read.value.collection.features[0]?.properties).toEqual({ name: 'Café <&> "Paris"', description: 'Line 1', rating: '4', tags: '["a","b"]' });
    expect(new DOMParser().parseFromString(text, 'application/xml').getElementsByTagName('parsererror')).toHaveLength(0);
  });
});

describe('GPX', () => {
  it('writes points as waypoints and lines as tracks, round-tripping through the GPX reader', () => {
    const input = fc(
      { geometry: { type: 'Point', coordinates: [-122.3, 47.6, 4.5] }, properties: { name: 'Start' } },
      { geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] }, properties: { name: 'Run' } }
    );
    const { text, notes } = writeGpx(input);
    expect(notes).toEqual([]);
    expect(text).toContain('<wpt lat="47.6" lon="-122.3"><ele>4.5</ele><name>Start</name></wpt>');
    expect(geometriesOf(readGpx(text))).toEqual(input.features.map((f) => f.geometry));
  });

  it('says what GPX cannot hold: polygons, null geometries and extra properties', () => {
    const { notes } = writeGpx(fc({ geometry: { type: 'Polygon', coordinates: [square] }, properties: { name: 'a', area: 5 } }, { geometry: null }));
    expect(notes.join(' ')).toMatch(/1 polygon left out.*1 feature without geometry.*other properties/);
  });
});

describe('CSV', () => {
  it('writes longitude/latitude columns for points, with properties after', () => {
    const { text } = writeCsv(fc({ geometry: { type: 'Point', coordinates: [2.35, 48.85] }, properties: { name: 'Paris, "FR"', pop: 2_161_000 } }, { geometry: null, properties: { name: 'nowhere' } }));
    expect(text).toBe('longitude,latitude,name,pop\n2.35,48.85,"Paris, ""FR""",2161000\n,,nowhere,');
    expect(geometriesOf(readCsv(text))).toEqual([{ type: 'Point', coordinates: [2.35, 48.85] }]);
  });

  it('uses a WKT column as soon as anything is not a point, and round-trips it', () => {
    const input = fc({ geometry: { type: 'Polygon', coordinates: [square] }, properties: { id: 1 } }, { geometry: { type: 'Point', coordinates: [5, 6] }, properties: { id: 2 } });
    const { text } = writeCsv(input);
    expect(text.split('\n')[0]).toBe('wkt,id');
    expect(geometriesOf(readCsv(text))).toEqual(input.features.map((f) => f.geometry));
  });
});

describe('encoded polyline', () => {
  it('encodes Google’s published test vector', () => {
    expect(encodePolyline([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]])).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(encodePolyline([[-120.2, 38.5]], 6)).toBe('_izlhA~rlgdF');
  });

  it('round-trips through the decoder at 1e-5 precision', () => {
    const line = [[151.21531, -33.85679], [-0.12345, 51.50735], [0, 0]];
    const decoded = decodePolyline(encodePolyline(line), 5);
    expect(decoded.ok && decoded.value).toEqual(line);
  });

  it('writes one polyline per line and notes what it left out', () => {
    const result = writePolyline(fc({ geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } }, { geometry: { type: 'Polygon', coordinates: [square] } }));
    expect(result.text.split('\n')).toHaveLength(1);
    expect(result.notes.join(' ')).toMatch(/1 polygon left out/);
  });
});

describe('writeGeoOutput', () => {
  it('every format writes every gallery example without throwing, and GeoJSON round-trips exactly', () => {
    for (const example of GEO_EXAMPLES) {
      const read = readGeoInput(example.text);
      if (!read.ok) throw new Error(read.error);
      for (const format of GEO_OUTPUT_FORMAT_IDS) {
        // Either some output, or a note saying why there is none (the Pentagon has no polyline form).
        const written = writeGeoOutput(read.value.collection, format);
        expect(written.text.length > 0 || written.notes.length > 0).toBe(true);
      }
      const again = readGeoJson(writeGeoOutput(read.value.collection, 'geojson').text);
      expect(again.ok && again.value.collection.features.map((f) => f.geometry)).toEqual(read.value.collection.features.map((f) => f.geometry));
    }
  });

  it('handles an empty collection', () => {
    for (const format of GEO_OUTPUT_FORMAT_IDS) expect(() => writeGeoOutput({ type: 'FeatureCollection', features: [] }, format)).not.toThrow();
  });
});
