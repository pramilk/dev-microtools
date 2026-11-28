/**
 * The coordinate reference systems the Coordinate Converter knows by code: the global ones,
 * every UTM zone, and the national grids people most often meet. Each is a PROJ definition
 * that proj4 understands, with the area it is meant for. Anything else can be pasted as a
 * PROJ string or WKT. Pure data, no DOM; nothing here loads proj4.
 *
 * Definitions follow the EPSG registry. Datum shifts are the registry's 3- or 7-parameter
 * Helmert transformations (good to a few metres); grid-based shifts such as OSTN15 or NADCON
 * need files this tool does not download.
 */

export type CrsKind = 'geographic' | 'projected' | 'geocentric';
export type CrsUnit = 'degree' | 'metre' | 'us-foot';

export type CrsGroup =
  | 'Geographic (latitude, longitude)'
  | 'World'
  | 'UTM — WGS 84, north'
  | 'UTM — WGS 84, south'
  | 'Europe'
  | 'UTM — ETRS89 (Europe)'
  | 'North America'
  | 'UTM — NAD83 (North America)'
  | 'Asia and Oceania'
  | 'Polar';

export interface Crs {
  /** "EPSG:27700" (or "ESRI:54030"). */
  code: string;
  name: string;
  group: CrsGroup;
  kind: CrsKind;
  unit: CrsUnit;
  /** PROJ definition handed to proj4. */
  def: string;
  /** Where it is meant to be used, as [west, south, east, north] in degrees. */
  bounds: [number, number, number, number];
}

const WORLD: Crs['bounds'] = [-180, -90, 180, 90];
const HELMERT_OSGB36 = '+towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489';
const ZERO = '+towgs84=0,0,0,0,0,0,0';
const BESSEL_RD = '+towgs84=565.4171,50.3319,465.5524,1.9342,-1.6677,9.1019,4.0725';
const BESSEL_CH = '+towgs84=674.374,15.056,405.346,0,0,0,0';
const BESSEL_DHDN = '+towgs84=598.1,73.7,418.2,0.202,0.045,-2.455,6.7';

const geographic = (code: string, name: string, def: string, bounds: Crs['bounds']): Crs => ({ code, name, group: 'Geographic (latitude, longitude)', kind: 'geographic', unit: 'degree', def, bounds });
const projected = (code: string, name: string, group: CrsGroup, def: string, bounds: Crs['bounds'], unit: CrsUnit = 'metre'): Crs => ({ code, name, group, kind: 'projected', unit, def, bounds });

/** UTM zone `zone`'s 6° band, clipped to the latitudes UTM is used for. */
const utmBounds = (zone: number, south: boolean): Crs['bounds'] => {
  const west = -180 + (zone - 1) * 6;
  return south ? [west, -80, west + 6, 0] : [west, 0, west + 6, 84];
};

function utmRange(first: number, last: number, codeOf: (zone: number) => number, label: string, group: CrsGroup, datum: string, south: boolean): Crs[] {
  const out: Crs[] = [];
  for (let zone = first; zone <= last; zone += 1) {
    out.push(
      projected(`EPSG:${codeOf(zone)}`, `${label} / UTM zone ${zone}${south ? 'S' : 'N'}`, group, `+proj=utm +zone=${zone}${south ? ' +south' : ''} ${datum} +units=m +no_defs`, utmBounds(zone, south))
    );
  }
  return out;
}

const GK = (zone: number): Crs =>
  projected(
    `EPSG:${31464 + zone}`,
    `DHDN / 3-degree Gauss-Kruger zone ${zone}`,
    'Europe',
    `+proj=tmerc +lat_0=0 +lon_0=${zone * 3} +k=1 +x_0=${zone * 1_000_000 + 500_000} +y_0=0 +ellps=bessel ${BESSEL_DHDN} +units=m +no_defs`,
    [zone * 3 - 1.5, 47.27, zone * 3 + 1.5, 55.09]
  );

const MGA = (zone: number, gda2020: boolean): Crs =>
  projected(
    `EPSG:${gda2020 ? 7800 + zone : 28300 + zone}`,
    `${gda2020 ? 'GDA2020' : 'GDA94'} / MGA zone ${zone}`,
    'Asia and Oceania',
    `+proj=utm +zone=${zone} +south +ellps=GRS80${gda2020 ? '' : ` ${ZERO}`} +units=m +no_defs`,
    [6 * zone - 186, -60, 6 * zone - 180, -8]
  );

export const CRS_CATALOG: readonly Crs[] = [
  geographic('EPSG:4326', 'WGS 84', '+proj=longlat +datum=WGS84 +no_defs', WORLD),
  geographic('EPSG:4258', 'ETRS89', `+proj=longlat +ellps=GRS80 ${ZERO} +no_defs`, [-16.1, 32.88, 40.18, 84.73]),
  geographic('EPSG:4269', 'NAD83', '+proj=longlat +datum=NAD83 +no_defs', [-172.54, 23.81, -47.74, 86.46]),
  geographic('EPSG:4277', 'OSGB36', `+proj=longlat +ellps=airy ${HELMERT_OSGB36} +no_defs`, [-8.82, 49.79, 1.92, 60.94]),
  geographic('EPSG:4283', 'GDA94', `+proj=longlat +ellps=GRS80 ${ZERO} +no_defs`, [93.41, -60.55, 173.35, -8.47]),
  geographic('EPSG:7844', 'GDA2020', '+proj=longlat +ellps=GRS80 +no_defs', [93.41, -60.55, 173.35, -8.47]),
  geographic('EPSG:4167', 'NZGD2000', `+proj=longlat +ellps=GRS80 ${ZERO} +no_defs`, [160.6, -55.95, 180, -25.88]),
  geographic('EPSG:4674', 'SIRGAS 2000', `+proj=longlat +ellps=GRS80 ${ZERO} +no_defs`, [-122.19, -59.87, -25.28, 32.72]),
  geographic('EPSG:4490', 'China Geodetic Coordinate System 2000', '+proj=longlat +ellps=GRS80 +no_defs', [73.62, 16.7, 134.77, 53.56]),
  geographic('EPSG:6668', 'JGD2011', '+proj=longlat +ellps=GRS80 +no_defs', [122.38, 17.09, 157.65, 46.05]),
  { code: 'EPSG:4978', name: 'WGS 84 geocentric (ECEF, X Y Z)', group: 'World', kind: 'geocentric', unit: 'metre', def: '+proj=geocent +datum=WGS84 +units=m +no_defs', bounds: WORLD },

  projected('EPSG:3857', 'WGS 84 / Pseudo-Mercator (web maps)', 'World', '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs', [-180, -85.06, 180, 85.06]),
  projected('EPSG:3395', 'WGS 84 / World Mercator', 'World', '+proj=merc +lon_0=0 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', [-180, -80, 180, 84]),
  projected('EPSG:4087', 'WGS 84 / World Equidistant Cylindrical', 'World', '+proj=eqc +lat_ts=0 +lat_0=0 +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', WORLD),
  projected('EPSG:6933', 'WGS 84 / NSIDC EASE-Grid 2.0 Global', 'World', '+proj=cea +lat_ts=30 +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', [-180, -86, 180, 86]),
  projected('EPSG:8857', 'WGS 84 / Equal Earth Greenwich', 'World', '+proj=eqearth +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', WORLD),
  projected('ESRI:54030', 'World Robinson', 'World', '+proj=robin +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', WORLD),
  projected('ESRI:54009', 'World Mollweide', 'World', '+proj=moll +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', WORLD),

  ...utmRange(1, 60, (z) => 32600 + z, 'WGS 84', 'UTM — WGS 84, north', '+datum=WGS84', false),
  ...utmRange(1, 60, (z) => 32700 + z, 'WGS 84', 'UTM — WGS 84, south', '+datum=WGS84', true),

  projected('EPSG:3035', 'ETRS89-extended / LAEA Europe', 'Europe', `+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [-35.58, 24.6, 44.83, 84.73]),
  projected('EPSG:3034', 'ETRS89-extended / LCC Europe', 'Europe', `+proj=lcc +lat_0=52 +lon_0=10 +lat_1=35 +lat_2=65 +x_0=4000000 +y_0=2800000 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [-35.58, 24.6, 44.83, 84.73]),
  projected('EPSG:27700', 'OSGB36 / British National Grid', 'Europe', `+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy ${HELMERT_OSGB36} +units=m +no_defs`, [-9.01, 49.75, 2.01, 61.01]),
  projected('EPSG:2157', 'IRENET95 / Irish Transverse Mercator', 'Europe', `+proj=tmerc +lat_0=53.5 +lon_0=-8 +k=0.99982 +x_0=600000 +y_0=750000 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [-10.56, 51.39, -5.34, 55.43]),
  projected('EPSG:2154', 'RGF93 v1 / Lambert-93 (France)', 'Europe', `+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [-9.86, 41.15, 10.38, 51.56]),
  projected('EPSG:28992', 'Amersfoort / RD New (Netherlands)', 'Europe', `+proj=sterea +lat_0=52.1561605555556 +lon_0=5.38763888888889 +k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel ${BESSEL_RD} +units=m +no_defs`, [3.2, 50.75, 7.22, 53.7]),
  projected('EPSG:2056', 'CH1903+ / LV95 (Switzerland)', 'Europe', `+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel ${BESSEL_CH} +units=m +no_defs`, [5.96, 45.82, 10.49, 47.81]),
  projected('EPSG:21781', 'CH1903 / LV03 (Switzerland, old)', 'Europe', `+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=600000 +y_0=200000 +ellps=bessel ${BESSEL_CH} +units=m +no_defs`, [5.96, 45.82, 10.49, 47.81]),
  GK(2),
  GK(3),
  GK(4),
  GK(5),
  projected('EPSG:2180', 'ETRS89 / Poland CS92', 'Europe', `+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [14.14, 49.0, 24.15, 55.93]),
  projected('EPSG:3006', 'SWEREF99 TM (Sweden)', 'Europe', `+proj=utm +zone=33 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [10.03, 54.96, 24.17, 69.07]),
  projected('EPSG:3067', 'ETRS89 / TM35FIN (Finland)', 'Europe', `+proj=utm +zone=35 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [19.08, 58.84, 31.59, 70.09]),
  projected('EPSG:3763', 'ETRS89 / Portugal TM06', 'Europe', `+proj=tmerc +lat_0=39.6682583333333 +lon_0=-8.13310833333333 +k=1 +x_0=0 +y_0=0 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [-9.56, 36.95, -6.19, 42.16]),
  ...utmRange(28, 38, (z) => 25800 + z, 'ETRS89', 'UTM — ETRS89 (Europe)', `+ellps=GRS80 ${ZERO}`, false),

  projected('EPSG:5070', 'NAD83 / Conus Albers (USA)', 'North America', '+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs', [-124.79, 24.41, -66.91, 49.38]),
  projected('EPSG:3338', 'NAD83 / Alaska Albers', 'North America', '+proj=aea +lat_0=50 +lon_0=-154 +lat_1=55 +lat_2=65 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs', [-172.54, 51.3, -129.99, 71.4]),
  projected('EPSG:2263', 'NAD83 / New York Long Island (US feet)', 'North America', '+proj=lcc +lat_0=40.1666666666667 +lon_0=-74 +lat_1=41.0333333333333 +lat_2=40.6666666666667 +x_0=300000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs', [-74.26, 40.47, -71.8, 41.3], 'us-foot'),
  projected('EPSG:2227', 'NAD83 / California zone 3 (US feet)', 'North America', '+proj=lcc +lat_0=36.5 +lon_0=-120.5 +lat_1=38.4333333333333 +lat_2=37.0666666666667 +x_0=2000000.0001016 +y_0=500000.0001016 +datum=NAD83 +units=us-ft +no_defs', [-123.02, 36.73, -117.83, 38.71], 'us-foot'),
  projected('EPSG:2229', 'NAD83 / California zone 5 (US feet)', 'North America', '+proj=lcc +lat_0=33.5 +lon_0=-118 +lat_1=35.4666666666667 +lat_2=34.0333333333333 +x_0=2000000.0001016 +y_0=500000.0001016 +datum=NAD83 +units=us-ft +no_defs', [-121.42, 32.76, -114.12, 35.81], 'us-foot'),
  projected('EPSG:3978', 'NAD83 / Canada Atlas Lambert', 'North America', '+proj=lcc +lat_0=49 +lon_0=-95 +lat_1=49 +lat_2=77 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs', [-141.01, 38.21, -40.73, 86.46]),
  projected('EPSG:3347', 'NAD83 / Statistics Canada Lambert', 'North America', '+proj=lcc +lat_0=63.390675 +lon_0=-91.8666666666667 +lat_1=49 +lat_2=77 +x_0=6200000 +y_0=3000000 +datum=NAD83 +units=m +no_defs', [-141.01, 40.04, -47.74, 86.46]),
  projected('EPSG:6372', 'Mexico ITRF2008 / LCC', 'North America', '+proj=lcc +lat_0=12 +lon_0=-102 +lat_1=17.5 +lat_2=29.5 +x_0=2500000 +y_0=0 +ellps=GRS80 +units=m +no_defs', [-122.19, 12.1, -84.64, 32.72]),
  ...utmRange(1, 23, (z) => 26900 + z, 'NAD83', 'UTM — NAD83 (North America)', '+datum=NAD83', false),

  projected('EPSG:3577', 'GDA94 / Australian Albers', 'Asia and Oceania', `+proj=aea +lat_0=0 +lon_0=132 +lat_1=-18 +lat_2=-36 +x_0=0 +y_0=0 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [112.85, -43.7, 153.69, -9.86]),
  projected('EPSG:9473', 'GDA2020 / Australian Albers', 'Asia and Oceania', '+proj=aea +lat_0=0 +lon_0=132 +lat_1=-18 +lat_2=-36 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs', [112.85, -43.7, 153.69, -9.86]),
  ...[49, 50, 51, 52, 53, 54, 55, 56].map((z) => MGA(z, true)),
  ...[49, 50, 51, 52, 53, 54, 55, 56].map((z) => MGA(z, false)),
  projected('EPSG:2193', 'NZGD2000 / New Zealand Transverse Mercator', 'Asia and Oceania', `+proj=tmerc +lat_0=0 +lon_0=173 +k=0.9996 +x_0=1600000 +y_0=10000000 +ellps=GRS80 ${ZERO} +units=m +no_defs`, [166.37, -47.33, 178.63, -34.1]),
  projected('EPSG:3414', 'SVY21 / Singapore TM', 'Asia and Oceania', '+proj=tmerc +lat_0=1.36666666666667 +lon_0=103.833333333333 +k=1 +x_0=28001.642 +y_0=38744.572 +ellps=WGS84 +units=m +no_defs', [103.59, 1.13, 104.07, 1.47]),
  projected('EPSG:3826', 'TWD97 / TM2 zone 121 (Taiwan)', 'Asia and Oceania', '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs', [119.99, 21.87, 122.06, 25.34]),
  projected('EPSG:5179', 'Korea 2000 / Unified CS', 'Asia and Oceania', '+proj=tmerc +lat_0=38 +lon_0=127.5 +k=0.9996 +x_0=1000000 +y_0=2000000 +ellps=GRS80 +units=m +no_defs', [124.53, 33.14, 131.01, 38.64]),

  projected('EPSG:3413', 'WGS 84 / NSIDC Sea Ice Polar Stereographic North', 'Polar', '+proj=stere +lat_0=90 +lat_ts=70 +lon_0=-45 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', [-180, 60, 180, 90]),
  projected('EPSG:3995', 'WGS 84 / Arctic Polar Stereographic', 'Polar', '+proj=stere +lat_0=90 +lat_ts=71 +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', [-180, 60, 180, 90]),
  projected('EPSG:3031', 'WGS 84 / Antarctic Polar Stereographic', 'Polar', '+proj=stere +lat_0=-90 +lat_ts=-71 +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', [-180, -90, 180, -60]),
  projected('EPSG:3976', 'WGS 84 / NSIDC Sea Ice Polar Stereographic South', 'Polar', '+proj=stere +lat_0=-90 +lat_ts=-70 +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs', [-180, -90, 180, -50]),
];

export const CRS_GROUPS: readonly CrsGroup[] = [
  'Geographic (latitude, longitude)',
  'World',
  'UTM — WGS 84, north',
  'UTM — WGS 84, south',
  'Europe',
  'UTM — ETRS89 (Europe)',
  'North America',
  'UTM — NAD83 (North America)',
  'Asia and Oceania',
  'Polar',
];

const BY_CODE = new Map(CRS_CATALOG.map((crs) => [crs.code, crs]));

/** Looks a CRS up by "EPSG:27700", "epsg:27700", "27700" or an OGC URN. */
export function findCrs(code: string): Crs | undefined {
  const text = code.trim();
  const urn = /^urn:ogc:def:crs:(EPSG|ESRI)::?(\d+)$/i.exec(text);
  if (urn) return BY_CODE.get(`${(urn[1] ?? '').toUpperCase()}:${urn[2] ?? ''}`);
  const crs84 = /^(urn:ogc:def:crs:OGC:1\.3:)?CRS84$/i.test(text);
  if (crs84) return BY_CODE.get('EPSG:4326');
  const match = /^(?:(EPSG|ESRI):)?\s*(\d+)$/i.exec(text);
  if (!match) return undefined;
  return BY_CODE.get(`${(match[1] ?? 'EPSG').toUpperCase()}:${match[2] ?? ''}`);
}

/** The WGS 84 UTM zone EPSG code for a point, with the Norway and Svalbard exceptions. */
export function utmZoneFor(lat: number, lon: number): { zone: number; south: boolean; code: string } {
  let zone = Math.floor((lon + 180) / 6) + 1;
  if (zone > 60) zone = 60;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;
  if (lat >= 72 && lat < 84) {
    if (lon >= 0 && lon < 9) zone = 31;
    else if (lon >= 9 && lon < 21) zone = 33;
    else if (lon >= 21 && lon < 33) zone = 35;
    else if (lon >= 33 && lon < 42) zone = 37;
  }
  const south = lat < 0;
  return { zone, south, code: `EPSG:${(south ? 32700 : 32600) + zone}` };
}

/** True when (lon, lat) is inside an area of use (with a small margin, in degrees). */
export function inArea(bounds: Crs['bounds'], lon: number, lat: number, margin = 1): boolean {
  const [west, south, east, north] = bounds;
  return lon >= west - margin && lon <= east + margin && lat >= south - margin && lat <= north + margin;
}
