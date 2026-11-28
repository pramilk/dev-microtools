import { describe, it, expect } from 'vitest';
import { decodePolyline, detectGeoFormat, readCsv, readGeoInput, readGpx, readKml, readPolyline, readWkt, MAX_INPUT_LENGTH } from './geoReaders';
import { GEOJSON_EXAMPLE } from './geoExamples';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const geometries = (result: Parameters<typeof unwrap>[0]) =>
  (unwrap(result) as { collection: { features: { geometry: unknown }[] } }).collection.features.map((f) => f.geometry);

describe('readWkt', () => {
  it('reads every geometry type', () => {
    expect(geometries(readWkt('POINT (30 10)'))).toEqual([{ type: 'Point', coordinates: [30, 10] }]);
    expect(geometries(readWkt('LINESTRING (30 10, 10 30, 40 40)'))).toEqual([{ type: 'LineString', coordinates: [[30, 10], [10, 30], [40, 40]] }]);
    expect(geometries(readWkt('POLYGON ((35 10, 45 45, 15 40, 10 20, 35 10), (20 30, 35 35, 30 20, 20 30))'))[0]).toMatchObject({ type: 'Polygon', coordinates: [{ length: 5 }, { length: 4 }] });
    expect(geometries(readWkt('MULTIPOLYGON (((30 20, 45 40, 10 40, 30 20)), ((15 5, 40 10, 10 20, 5 10, 15 5)))'))[0]).toMatchObject({ type: 'MultiPolygon', coordinates: { length: 2 } });
    expect(geometries(readWkt('MULTILINESTRING ((10 10, 20 20), (40 40, 30 30))'))[0]).toMatchObject({ type: 'MultiLineString' });
    expect(geometries(readWkt('GEOMETRYCOLLECTION (POINT (40 10), LINESTRING (10 10, 20 20))'))[0]).toMatchObject({ type: 'GeometryCollection', geometries: { length: 2 } });
  });

  it('accepts both MULTIPOINT spellings, case-insensitively', () => {
    const expected = [{ type: 'MultiPoint', coordinates: [[10, 40], [40, 30]] }];
    expect(geometries(readWkt('MULTIPOINT ((10 40), (40 30))'))).toEqual(expected);
    expect(geometries(readWkt('multipoint (10 40, 40 30)'))).toEqual(expected);
  });

  it('keeps Z, drops M, and understands glued dimension tags and scientific notation', () => {
    expect(geometries(readWkt('POINT Z (1 2 3)'))).toEqual([{ type: 'Point', coordinates: [1, 2, 3] }]);
    expect(geometries(readWkt('POINTZ(1 2 3)'))).toEqual([{ type: 'Point', coordinates: [1, 2, 3] }]);
    expect(geometries(readWkt('POINT ZM (1 2 3 4)'))).toEqual([{ type: 'Point', coordinates: [1, 2, 3] }]);
    const measured = unwrap(readWkt('LINESTRING M (1 2 9, 3 4 9)'));
    expect(measured.collection.features[0]?.geometry).toEqual({ type: 'LineString', coordinates: [[1, 2], [3, 4]] });
    expect(measured.issues[0]?.code).toBe('extra-dimensions');
    expect(geometries(readWkt('POINT (1e2 -2.5E-1)'))).toEqual([{ type: 'Point', coordinates: [100, -0.25] }]);
  });

  it('reads EMPTY as a null geometry, and several geometries one per line', () => {
    expect(geometries(readWkt('POINT EMPTY'))).toEqual([null]);
    expect(geometries(readWkt('POINT (1 2)\nPOINT (3 4);\n\nPOINT(5 6)'))).toHaveLength(3);
  });

  it('warns about a non-4326 EWKT SRID and accepts 4326 silently', () => {
    expect(unwrap(readWkt('SRID=4326;POINT(1 2)')).issues).toEqual([]);
    expect(unwrap(readWkt('SRID=3857;POINT(1 2)')).issues[0]?.message).toMatch(/SRID=3857/);
  });

  it('reports where malformed WKT goes wrong', () => {
    const missingParen = readWkt('POINT (1 2');
    expect(!missingParen.ok && missingParen.error).toMatch(/Expected "\)".*line 1, column 11.*end of the input/);
    const badNumber = readWkt('LINESTRING (1 2,\n x 4)');
    expect(!badNumber.ok && badNumber.error).toMatch(/a number at line 2/);
    expect(readWkt('CIRCLE (1 2)').ok).toBe(false);
    expect(readWkt('POINT (1 2 3 4 5)').ok).toBe(false);
  });
});

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document><Folder>
    <Placemark>
      <name>Café</name><description>Open late</description>
      <ExtendedData><Data name="rating"><value>4</value></Data></ExtendedData>
      <Point><coordinates>-122.0822035425683,37.42228990140251,0</coordinates></Point>
    </Placemark>
    <Placemark><name>Path</name><LineString><coordinates>
      -112.0814237830345,36.10677870477137,0
      -112.0870267752693,36.0905099328766,0
    </coordinates></LineString></Placemark>
    <Placemark><name>Area</name><Polygon>
      <outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,1 0,0</coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>0.2,0.2 0.2,0.4 0.4,0.4 0.2,0.2</coordinates></LinearRing></innerBoundaryIs>
    </Polygon></Placemark>
    <Placemark><MultiGeometry><Point><coordinates>1,1</coordinates></Point><Point><coordinates>2,2</coordinates></Point></MultiGeometry></Placemark>
    <Placemark><gx:Track><when>2010-05-28T02:02:09Z</when><gx:coord>-122.207881 37.371915 156.0</gx:coord><gx:coord>-122.205712 37.373288 152.0</gx:coord></gx:Track></Placemark>
  </Folder></Document>
</kml>`;

describe('readKml', () => {
  it('reads placemarks, their names, descriptions and ExtendedData, whatever the folder depth', () => {
    const { collection, geometryPaths, issues } = unwrap(readKml(KML));
    expect(issues).toEqual([]);
    expect(collection.features).toHaveLength(5);
    expect(collection.features[0]).toMatchObject({
      properties: { name: 'Café', description: 'Open late', rating: '4' },
      geometry: { type: 'Point', coordinates: [-122.0822035425683, 37.42228990140251, 0] },
    });
    expect(geometryPaths[0]).toBe('Placemark 1 "Café"');
  });

  it('reads lines, polygons with holes, MultiGeometry and gx:Track', () => {
    const [, line, polygon, multi, track] = geometries(readKml(KML));
    expect(line).toMatchObject({ type: 'LineString', coordinates: { length: 2 } });
    expect(polygon).toMatchObject({ type: 'Polygon', coordinates: { length: 2 } });
    expect(multi).toEqual({ type: 'MultiPoint', coordinates: [[1, 1], [2, 2]] });
    expect(track).toEqual({ type: 'LineString', coordinates: [[-122.207881, 37.371915, 156], [-122.205712, 37.373288, 152]] });
  });

  it('fails clearly on malformed XML and on KML with nothing to draw', () => {
    expect(readKml('<kml><Placemark></kml>').ok).toBe(false);
    const empty = readKml('<kml xmlns="http://www.opengis.net/kml/2.2"><Document/></kml>');
    expect(!empty.ok && empty.error).toMatch(/no <Placemark>/);
  });

  it('counts unreadable coordinate tuples as a finding', () => {
    const { issues } = unwrap(readKml('<kml><Placemark><LineString><coordinates>1,2 a,b 3,4</coordinates></LineString></Placemark></kml>'));
    expect(issues[0]).toMatchObject({ code: 'bad-coordinates', severity: 'error' });
  });
});

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="47.644548" lon="-122.326897"><ele>4.46</ele><name>Start</name><time>2009-10-17T18:37:26Z</time></wpt>
  <rte><name>Route</name><rtept lat="1" lon="2"/><rtept lat="3" lon="4"/></rte>
  <trk><name>Morning run</name><trkseg><trkpt lat="47.1" lon="-122.1"><ele>10</ele></trkpt><trkpt lat="47.2" lon="-122.2"/></trkseg><trkseg><trkpt lat="48" lon="-123"/><trkpt lat="48.1" lon="-123.1"/></trkseg></trk>
</gpx>`;

describe('readGpx', () => {
  it('reads waypoints (lat/lon attributes, ele as altitude), routes and multi-segment tracks', () => {
    const { collection } = unwrap(readGpx(GPX));
    expect(collection.features[0]).toMatchObject({ properties: { kind: 'waypoint', name: 'Start', time: '2009-10-17T18:37:26Z' }, geometry: { type: 'Point', coordinates: [-122.326897, 47.644548, 4.46] } });
    expect(collection.features[1]?.geometry).toEqual({ type: 'LineString', coordinates: [[2, 1], [4, 3]] });
    expect(collection.features[2]).toMatchObject({ properties: { kind: 'track', name: 'Morning run' }, geometry: { type: 'MultiLineString', coordinates: { length: 2 } } });
  });

  it('skips points with bad attributes and reports them', () => {
    const { issues } = unwrap(readGpx('<gpx><wpt lat="x" lon="1"/><wpt lat="1" lon="2"/></gpx>'));
    expect(issues[0]?.message).toMatch(/1 points/);
  });

  it('fails clearly on a GPX with nothing in it', () => {
    expect(readGpx('<gpx version="1.1"></gpx>').ok).toBe(false);
  });
});

describe('readCsv', () => {
  it('reads lat/lon columns, keeps other columns as properties, and converts plain numbers', () => {
    const { collection } = unwrap(readCsv('name,Latitude,Longitude,pop,zip\nParis,48.8566,2.3522,2161000,"075001"\n'));
    expect(collection.features[0]).toEqual({ type: 'Feature', geometry: { type: 'Point', coordinates: [2.3522, 48.8566] }, properties: { name: 'Paris', pop: 2161000, zip: '075001' } });
  });

  it('detects semicolon and tab delimiters, with a decimal comma in semicolon files', () => {
    expect(geometries(readCsv('city;lat;lng\nBerlin;52,52;13,405'))).toEqual([{ type: 'Point', coordinates: [13.405, 52.52] }]);
    expect(geometries(readCsv('x\ty\n1\t2'))).toEqual([{ type: 'Point', coordinates: [1, 2] }]);
  });

  it('reads a WKT geometry column', () => {
    expect(geometries(readCsv('id,WKT\n1,"POLYGON ((0 0, 1 0, 1 1, 0 0))"'))[0]).toMatchObject({ type: 'Polygon' });
  });

  it('skips rows without usable coordinates and says which', () => {
    const { collection, issues } = unwrap(readCsv('lat,lon\n1,2\n,\nabc,3\n5,6'));
    expect(collection.features).toHaveLength(2);
    expect(issues[0]?.message).toMatch(/2 rows .*row 3, 4/);
  });

  it('explains what columns it needs when none are found', () => {
    const result = readCsv('a,b\n1,2');
    expect(!result.ok && result.error).toMatch(/No coordinate columns found.*Found: a, b/);
  });
});

describe('encoded polylines', () => {
  // Google's documented example: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453).
  const GOOGLE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';

  it('decodes Google’s published test vector into [lon, lat]', () => {
    expect(unwrap(decodePolyline(GOOGLE, 5))).toEqual([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
  });

  it('undoes JSON escaping and surrounding quotes', () => {
    expect(geometries(readPolyline(`"${'_p~iF~ps|U_ulLnnqC_mqNvxq`@'}"`, 5))[0]).toMatchObject({ type: 'LineString' });
    expect(unwrap(readPolyline('"??"', 5)).collection.features[0]?.geometry).toEqual({ type: 'Point', coordinates: [0, 0] });
    // Copied out of a JSON string, the backslash in "…\…" arrives doubled.
    const withBackslash = '_ibE_ibE\\\\?';
    expect(unwrap(readPolyline(withBackslash, 5)).collection.features[0]?.geometry?.type).toBe('LineString');
  });

  it('rejects truncated input and characters outside ?…~', () => {
    expect(decodePolyline('_p~iF~ps|U_', 5).ok).toBe(false);
    expect(readPolyline('abc def', 5).ok).toBe(false);
  });
});

describe('detectGeoFormat', () => {
  it('recognises each format', () => {
    expect(detectGeoFormat(GEOJSON_EXAMPLE)).toBe('geojson');
    expect(detectGeoFormat('  [{"type":"Feature"}]')).toBe('geojson');
    expect(detectGeoFormat(KML)).toBe('kml');
    expect(detectGeoFormat(GPX)).toBe('gpx');
    expect(detectGeoFormat('SRID=4326;POINT(1 2)')).toBe('wkt');
    expect(detectGeoFormat('multipolygon EMPTY')).toBe('wkt');
    expect(detectGeoFormat('name,lat,lon\na,1,2')).toBe('csv');
    expect(detectGeoFormat('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toBe('polyline');
  });

  it('returns null for text it cannot place', () => {
    expect(detectGeoFormat('')).toBeNull();
    expect(detectGeoFormat('<html><body/></html>')).toBeNull();
    expect(detectGeoFormat('hello world')).toBeNull();
  });
});

describe('readGeoInput', () => {
  it('auto-detects, reads and validates in one step', () => {
    const input = unwrap(readGeoInput('POINT (-33.87 151.21)'));
    expect(input.format).toBe('wkt');
    expect(input.issues.map((i) => i.code)).toEqual(['swapped-axes', 'out-of-range']);
    expect(input.issues[1]?.path).toBe('geometry 1');
  });

  it('honours an explicit format', () => {
    expect(readGeoInput('POINT (1 2)', 'geojson').ok).toBe(false);
    expect(unwrap(readGeoInput('POINT (1 2)', 'wkt')).format).toBe('wkt');
  });

  it('falls back to precision 6 when an auto-detected polyline decodes off the globe', () => {
    // [38.5, -120.2] encoded at precision 6 decodes to latitude 385 at precision 5.
    const polyline6 = '_izlhA~rlgdF';
    const input = unwrap(readGeoInput(polyline6));
    expect(input.format).toBe('polyline6');
    expect(input.collection.features[0]?.geometry).toEqual({ type: 'Point', coordinates: [-120.2, 38.5] });
  });

  it('explains empty, unrecognised, zipped and oversized input', () => {
    const empty = readGeoInput('   ');
    expect(!empty.ok && empty.error).toMatch(/Nothing to read/);
    const unknown = readGeoInput('hello world');
    expect(!unknown.ok && unknown.error).toMatch(/Could not recognise/);
    const kmz = readGeoInput('PK\x03\x04garbage');
    expect(!kmz.ok && kmz.error).toMatch(/KMZ/);
    const huge = readGeoInput('x'.repeat(MAX_INPUT_LENGTH + 1));
    expect(!huge.ok && huge.error).toMatch(/limit/);
  });
});
