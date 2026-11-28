import { describe, it, expect } from 'vitest';
import { CRS_CATALOG, CRS_GROUPS, findCrs, inArea, utmZoneFor } from './crsCatalog';
import { type CrsSpec, convertGeoJson, convertLines, customSpec, makeTransform, mgrsOf, specOf, stringifyCompact } from './reproject';

const spec = (code: string): CrsSpec => {
  const crs = findCrs(code);
  if (!crs) throw new Error(`no ${code}`);
  return specOf(crs);
};
const custom = (def: string): CrsSpec => {
  const result = customSpec(def);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const forward = (from: CrsSpec, to: CrsSpec, xy: [number, number]): [number, number] => {
  const t = makeTransform(from, to);
  if (!t.ok) throw new Error(t.error);
  const out = t.value(xy);
  if (!out) throw new Error('not converted');
  return out;
};
const WGS84 = spec('EPSG:4326');

describe('the CRS catalogue', () => {
  it('has unique codes, a known group for each, and every UTM zone', () => {
    const codes = CRS_CATALOG.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const crs of CRS_CATALOG) expect(CRS_GROUPS).toContain(crs.group);
    for (let zone = 1; zone <= 60; zone += 1) {
      expect(findCrs(`EPSG:${32600 + zone}`)?.name).toBe(`WGS 84 / UTM zone ${zone}N`);
      expect(findCrs(`EPSG:${32700 + zone}`)?.name).toBe(`WGS 84 / UTM zone ${zone}S`);
    }
  });

  it('every definition loads and round-trips the middle of its area to within a millimetre', () => {
    for (const crs of CRS_CATALOG) {
      const [w, s, e, n] = crs.bounds;
      const lon = (w + e) / 2;
      const lat = Math.max(-85, Math.min(85, (s + n) / 2));
      const there = makeTransform(WGS84, specOf(crs));
      const back = makeTransform(specOf(crs), WGS84);
      expect(there.ok && back.ok, crs.code).toBe(true);
      if (!there.ok || !back.ok) continue;
      if (crs.kind === 'geocentric') continue;
      const xy = there.value([lon, lat]);
      expect(xy, crs.code).not.toBeNull();
      const ll = xy ? back.value(xy) : null;
      expect(ll?.[0], crs.code).toBeCloseTo(lon, 7);
      expect(ll?.[1], crs.code).toBeCloseTo(lat, 7);
    }
  });

  it('finds systems by code, bare number, URN or CRS84, and not otherwise', () => {
    expect(findCrs('epsg:27700')?.name).toMatch(/British National Grid/);
    expect(findCrs('27700')?.code).toBe('EPSG:27700');
    expect(findCrs('urn:ogc:def:crs:EPSG::3857')?.code).toBe('EPSG:3857');
    expect(findCrs('urn:ogc:def:crs:OGC:1.3:CRS84')?.code).toBe('EPSG:4326');
    expect(findCrs('ESRI:54030')?.name).toBe('World Robinson');
    expect(findCrs('EPSG:99999')).toBeUndefined();
    expect(findCrs('nonsense')).toBeUndefined();
  });

  it('picks the UTM zone for a point, including the Norway and Svalbard exceptions', () => {
    expect(utmZoneFor(51.5, -0.12)).toEqual({ zone: 30, south: false, code: 'EPSG:32630' });
    expect(utmZoneFor(-33.87, 151.21)).toEqual({ zone: 56, south: true, code: 'EPSG:32756' });
    expect(utmZoneFor(60.39, 5.32).zone).toBe(32); // Bergen
    expect(utmZoneFor(78.22, 15.65).zone).toBe(33); // Longyearbyen
    expect(utmZoneFor(0, 180).zone).toBe(60);
  });

  it('knows whether a point is in an area of use', () => {
    const bng = findCrs('EPSG:27700');
    expect(bng && inArea(bng.bounds, -0.12, 51.5)).toBe(true);
    expect(bng && inArea(bng.bounds, 13.4, 52.52)).toBe(false); // Berlin
  });
});

describe('projection origins match the published false easting and northing', () => {
  // Each grid's natural origin, in its own datum, lands on its false easting/northing exactly.
  const cases: [string, string, [number, number], [number, number]][] = [
    ['UTM 31N', 'EPSG:32631', [3, 0], [500_000, 0]],
    ['UTM 31S', 'EPSG:32731', [3, 0], [500_000, 10_000_000]],
    ['Lambert-93', 'EPSG:2154', [3, 46.5], [700_000, 6_600_000]],
    ['LAEA Europe', 'EPSG:3035', [10, 52], [4_321_000, 3_210_000]],
    ['LCC Europe', 'EPSG:3034', [10, 52], [4_000_000, 2_800_000]],
    ['Irish TM', 'EPSG:2157', [-8, 53.5], [600_000, 750_000]],
    ['Portugal TM06', 'EPSG:3763', [-8.13310833333333, 39.6682583333333], [0, 0]],
    ['Poland CS92', 'EPSG:2180', [19, 0], [500_000, -5_300_000]],
    ['NZTM', 'EPSG:2193', [173, 0], [1_600_000, 10_000_000]],
    ['TWD97', 'EPSG:3826', [121, 0], [250_000, 0]],
    ['Korea Unified', 'EPSG:5179', [127.5, 38], [1_000_000, 2_000_000]],
    ['SVY21', 'EPSG:3414', [103.833333333333, 1.36666666666667], [28_001.642, 38_744.572]],
    ['Conus Albers', 'EPSG:5070', [-96, 23], [0, 0]],
    ['Alaska Albers', 'EPSG:3338', [-154, 50], [0, 0]],
    ['Canada Atlas Lambert', 'EPSG:3978', [-95, 49], [0, 0]],
    ['Statistics Canada', 'EPSG:3347', [-91.8666666666667, 63.390675], [6_200_000, 3_000_000]],
    ['Mexico LCC', 'EPSG:6372', [-102, 12], [2_500_000, 0]],
    ['Australian Albers', 'EPSG:3577', [132, 0], [0, 0]],
    ['MGA 55 (GDA2020)', 'EPSG:7855', [147, 0], [500_000, 10_000_000]],
    ['Antarctic polar stereographic', 'EPSG:3031', [0, -90], [0, 0]],
    // US survey feet: 300 000 m and 2 000 000.0001016 m / 500 000.0001016 m.
    ['New York Long Island', 'EPSG:2263', [-74, 40.1666666666667], [984_250, 0]],
    ['California 5', 'EPSG:2229', [-118, 33.5], [6_561_666.667, 1_640_416.667]],
    ['California 3', 'EPSG:2227', [-120.5, 36.5], [6_561_666.667, 1_640_416.667]],
  ];
  for (const [name, code, lonLat, expected] of cases) {
    it(name, () => {
      const [x, y] = forward(WGS84, spec(code), lonLat);
      expect(x).toBeCloseTo(expected[0], 2);
      expect(y).toBeCloseTo(expected[1], 2);
    });
  }

  it('grids on other datums, from a geographic system on the same datum', () => {
    const rd = forward(custom('+proj=longlat +ellps=bessel +towgs84=565.4171,50.3319,465.5524,1.9342,-1.6677,9.1019,4.0725 +no_defs'), spec('EPSG:28992'), [5.38763888888889, 52.1561605555556]);
    expect(rd[0]).toBeCloseTo(155_000, 2);
    expect(rd[1]).toBeCloseTo(463_000, 2);
    const ch = custom('+proj=longlat +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +no_defs');
    expect(forward(ch, spec('EPSG:2056'), [7.43958333333333, 46.9524055555556])[0]).toBeCloseTo(2_600_000, 2);
    expect(forward(ch, spec('EPSG:21781'), [7.43958333333333, 46.9524055555556])[1]).toBeCloseTo(200_000, 2);
    const dhdn = custom('+proj=longlat +ellps=bessel +towgs84=598.1,73.7,418.2,0.202,0.045,-2.455,6.7 +no_defs');
    // proj4 passes even an identical datum through its 7-parameter shift and back, leaving ~6 mm.
    expect(forward(dhdn, spec('EPSG:31467'), [9, 0])).toEqual([expect.closeTo(3_500_000, 1), expect.closeTo(0, 1)]);
  });

  it('British National Grid matches the Ordnance Survey worked example (OSGB36 → grid)', () => {
    // OS "A guide to coordinate systems in Great Britain", Annex C: 52°39′27.2531″N 1°43′4.5177″E.
    const lat = 52 + 39 / 60 + 27.2531 / 3600;
    const lon = 1 + 43 / 60 + 4.5177 / 3600;
    const [e, n] = forward(spec('EPSG:4277'), spec('EPSG:27700'), [lon, lat]);
    expect(e).toBeCloseTo(651_409.903, 2);
    expect(n).toBeCloseTo(313_177.27, 2);
  });

  it('applies the OSGB36 datum shift (about 100 m) going from WGS 84 to the British grid', () => {
    const fromWgs = forward(WGS84, spec('EPSG:27700'), [-0.1276, 51.5072]);
    const fromOsgb = forward(spec('EPSG:4277'), spec('EPSG:27700'), [-0.1276, 51.5072]);
    const shift = Math.hypot(fromWgs[0] - fromOsgb[0], fromWgs[1] - fromOsgb[1]);
    expect(shift).toBeGreaterThan(50);
    expect(shift).toBeLessThan(200);
    // Trafalgar Square is around E 530 000, N 180 000.
    expect(fromWgs[0]).toBeGreaterThan(529_000);
    expect(fromWgs[0]).toBeLessThan(531_000);
    expect(fromWgs[1]).toBeGreaterThan(180_000);
    expect(fromWgs[1]).toBeLessThan(181_000);
  });

  it('Web Mercator reaches 20 037 508.34 m at the antimeridian', () => {
    expect(forward(WGS84, spec('EPSG:3857'), [180, 0])[0]).toBeCloseTo(20_037_508.342789244, 3);
  });
});

describe('customSpec', () => {
  it('accepts PROJ strings and WKT, and classifies them', () => {
    expect(custom('+proj=longlat +ellps=GRS80 +no_defs').kind).toBe('geographic');
    expect(custom('+proj=utm +zone=33 +datum=WGS84 +units=m').kind).toBe('projected');
    expect(custom('+proj=geocent +datum=WGS84').kind).toBe('geocentric');
    expect(custom('+proj=tmerc +lon_0=-75 +units=us-ft +datum=NAD83').unit).toBe('us-foot');
    const wkt = custom(
      'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]'
    );
    expect(wkt.kind).toBe('geographic');
    expect(custom('EPSG:27700').code).toBe('EPSG:27700');
  });

  it('explains unknown codes, garbage and broken definitions', () => {
    const unknown = customSpec('EPSG:12345');
    expect(!unknown.ok && unknown.error).toMatch(/not in the built-in list.*epsg\.io/);
    const garbage = customSpec('hello');
    expect(!garbage.ok && garbage.error).toMatch(/does not look like a PROJ string/);
    const empty = customSpec('  ');
    expect(!empty.ok && empty.error).toMatch(/Paste a PROJ string/);
    const broken = customSpec('+proj=nonsense +ellps=GRS80');
    expect(!broken.ok && broken.error).toMatch(/proj4 could not read/);
  });
});

describe('convertLines', () => {
  const bng = spec('EPSG:27700');
  const options = { order: 'latlon' as const, decimals: null };

  it('converts labelled lat/lon lines to grid references and back', () => {
    const result = convertLines('Big Ben: 51.500729, -0.124625\n# a comment\n\nTower Bridge: 51°30′20″N 0°04′31″W', WGS84, bng, options);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.errors).toEqual([]);
    expect(result.value.rows.map((r) => r.label)).toEqual(['Big Ben', 'Tower Bridge']);
    expect(result.value.text).toMatch(/^Big Ben: 530\d{3}\.\d{3}, 179\d{3}\.\d{3}\nTower Bridge: 533\d{3}\.\d{3}, 180\d{3}\.\d{3}$/);
    const back = convertLines(result.value.rows.map((r) => r.text).join('\n'), bng, WGS84, options);
    if (!back.ok) throw new Error(back.error);
    const [lat, lon] = (back.value.rows[0]?.text ?? '').replace('Big Ben: ', '').split(', ').map(Number);
    expect(lat).toBeCloseTo(51.500729, 6);
    expect(lon).toBeCloseTo(-0.124625, 6);
  });

  it('honours lon/lat order and the chosen precision, and keeps WGS 84 for the map', () => {
    const result = convertLines('-0.1276 51.5072', WGS84, spec('EPSG:3857'), { order: 'lonlat', decimals: 1 });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.text).toBe('-14204.4, 6711506.7');
    expect(result.value.rows[0]?.wgs84?.lat).toBeCloseTo(51.5072, 9);
    const geo = convertLines('-14204.4, 6711506.7', spec('EPSG:3857'), WGS84, { order: 'lonlat', decimals: 4 });
    expect(geo.ok && geo.value.text).toBe('-0.1276, 51.5072');
  });

  it('reports bad lines by number and keeps going', () => {
    const result = convertLines('530000, 180000\nabc, 12\n1 2 3 4\nName only:', bng, WGS84, options);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.rows).toHaveLength(1);
    expect(result.value.errors.map((e) => e.line)).toEqual([2, 3, 4]);
    expect(result.value.errors[0]?.message).toMatch(/"abc" is not a number/);
  });

  it('warns about points outside the source or target area', () => {
    const berlin = convertLines('52.52, 13.405', WGS84, bng, options);
    if (!berlin.ok) throw new Error(berlin.error);
    expect(berlin.value.rows[0]?.warning).toMatch(/outside the area EPSG:27700 is meant for/);
  });

  it('converts to and from geocentric X Y Z', () => {
    const ecef = spec('EPSG:4978');
    const out = convertLines('0, 0', WGS84, ecef, options);
    expect(out.ok && out.value.text).toBe('6378137.000, 0.000, 0.000');
    const back = convertLines('6378137, 0, 0', ecef, WGS84, options);
    expect(back.ok && back.value.text).toBe('0.0000000, 0.0000000');
  });

  it('handles empty and large input', () => {
    const empty = convertLines('', WGS84, bng, options);
    expect(empty.ok && empty.value.rows).toEqual([]);
    const many = Array.from({ length: 2000 }, (_, i) => `${50 + (i % 100) / 100}, ${-2 + (i % 50) / 50}`).join('\n');
    const result = convertLines(many, WGS84, bng, options);
    expect(result.ok && result.value.rows.length).toBe(2000);
  });
});

describe('convertGeoJson', () => {
  const doc = JSON.stringify({
    type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::27700' } },
    bbox: [530000, 180000, 531000, 181000],
    features: [
      { type: 'Feature', properties: { name: 'Square', coordinates: 'not touched' }, geometry: { type: 'Polygon', coordinates: [[[530000, 180000], [531000, 180000], [531000, 181000], [530000, 180000]]] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [530000, 180000, 12.5] } },
    ],
  });

  it('reprojects every position, keeps Z and properties, drops bbox and rewrites crs', () => {
    const result = convertGeoJson(doc, spec('EPSG:27700'), WGS84, 6);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.positions).toBe(5);
    expect(result.value.declared).toBe('urn:ogc:def:crs:EPSG::27700');
    const out = JSON.parse(result.value.text) as { crs?: unknown; bbox?: unknown; features: { properties: Record<string, unknown>; geometry: { coordinates: number[] } }[] };
    expect(out.crs).toBeUndefined();
    expect(out.bbox).toBeUndefined();
    expect(out.features[0]?.properties['coordinates']).toBe('not touched');
    const point = out.features[1]?.geometry.coordinates ?? [];
    // E 530 000, N 180 000 is by Charing Cross: 51.50399°N 0.12835°W.
    expect(point[0]).toBeCloseTo(-0.12835, 4);
    expect(point[1]).toBeCloseTo(51.50399, 4);
    expect(point[2]).toBe(12.5);
    expect(result.value.text).toMatch(/\[-0\.\d+, 51\.\d+, 12\.5\]/);
    expect(result.value.notes.join(' ')).toMatch(/bbox/);
  });

  it('records the target system in a crs member when it is not WGS 84', () => {
    const wgs = convertGeoJson(JSON.stringify({ type: 'Point', coordinates: [-0.1276, 51.5072] }), WGS84, spec('EPSG:3857'), null);
    if (!wgs.ok) throw new Error(wgs.error);
    expect(JSON.parse(wgs.value.text)).toMatchObject({ crs: { properties: { name: 'urn:ogc:def:crs:EPSG::3857' } } });
    expect(wgs.value.notes[0]).toMatch(/RFC 7946/);
  });

  it('rejects invalid JSON, documents without coordinates and geocentric targets', () => {
    const bad = convertGeoJson('{', WGS84, WGS84, null);
    expect(!bad.ok && bad.error).toMatch(/not valid JSON/);
    const none = convertGeoJson('{"type":"FeatureCollection","features":[]}', WGS84, WGS84, null);
    expect(!none.ok && none.error).toMatch(/No coordinates/);
    const ecef = convertGeoJson(doc, spec('EPSG:27700'), spec('EPSG:4978'), null);
    expect(!ecef.ok && ecef.error).toMatch(/geocentric/);
  });
});

describe('helpers', () => {
  it('writes compact JSON with one position per line', () => {
    expect(stringifyCompact({ a: [[1, 2], [3.5, -4e-7]] })).toBe('{\n  "a": [\n    [1, 2],\n    [3.5, -4e-7]\n  ]\n}');
  });

  it('gives MGRS references, and none near the poles', () => {
    // The Statue of Liberty: 18T WL 80654 06346.
    expect(mgrsOf({ lat: 40.68925, lon: -74.0445 })).toMatch(/^18TWL8\d{4}0\d{4}$/);
    expect(mgrsOf({ lat: 85, lon: 0 })).toBeNull();
  });
});
