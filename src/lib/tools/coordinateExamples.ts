/**
 * Sample inputs for the Coordinate Converter. Each names its source and target system so a
 * first-time visitor sees a meaningful conversion. The first is the default, and must match
 * `example.input` in coordinate-converter.mdx.
 */

export type CoordinateMode = 'lines' | 'geojson';

export interface CoordinateExample {
  id: string;
  label: string;
  from: string;
  to: string;
  mode: CoordinateMode;
  text: string;
}

export const COORDINATE_EXAMPLES: readonly CoordinateExample[] = [
  {
    id: 'bng',
    label: 'Latitude/longitude → British National Grid',
    from: 'EPSG:4326',
    to: 'EPSG:27700',
    mode: 'lines',
    text: 'Big Ben: 51.500729, -0.124625\nTower Bridge: 51.505456, -0.075356\nEdinburgh Castle: 55.948612, -3.200833\nStonehenge: 51.178882, -1.826215',
  },
  {
    id: 'web-mercator',
    label: 'Web Mercator metres → latitude/longitude',
    from: 'EPSG:3857',
    to: 'EPSG:4326',
    mode: 'lines',
    text: 'San Francisco: -13627665.3, 4547675.4\nSydney Opera House: 16833210.2, -4009589.9',
  },
  {
    id: 'utm',
    label: 'UTM zone 33N → latitude/longitude',
    from: 'EPSG:32633',
    to: 'EPSG:4326',
    mode: 'lines',
    text: 'Brandenburg Gate: 389918, 5819702\nReichstag: 389815, 5819960',
  },
  {
    id: 'dms',
    label: 'Degrees, minutes, seconds → UTM',
    from: 'EPSG:4326',
    to: 'EPSG:32618',
    mode: 'lines',
    text: 'Statue of Liberty: 40°41′21″N 74°02′40″W\nEmpire State Building: N 40 44.904 W 73 59.143',
  },
  {
    id: 'ecef',
    label: 'Latitude/longitude → Earth-centred X Y Z',
    from: 'EPSG:4326',
    to: 'EPSG:4978',
    mode: 'lines',
    text: 'Null Island: 0, 0\nNorth Pole: 90, 0\nMount Everest summit: 27.988056, 86.925278',
  },
  {
    id: 'geojson-bng',
    label: 'GeoJSON in British National Grid → WGS 84',
    from: 'EPSG:27700',
    to: 'EPSG:4326',
    mode: 'geojson',
    text: `{
  "type": "FeatureCollection",
  "crs": { "type": "name", "properties": { "name": "urn:ogc:def:crs:EPSG::27700" } },
  "features": [
    { "type": "Feature", "properties": { "name": "Buckingham Palace" }, "geometry": { "type": "Point", "coordinates": [529068, 179684] } },
    { "type": "Feature", "properties": { "name": "Trafalgar Square" }, "geometry": { "type": "Point", "coordinates": [530008, 180451] } },
    { "type": "Feature", "properties": { "name": "British Museum" }, "geometry": { "type": "Point", "coordinates": [530053, 181717] } },
    { "type": "Feature", "properties": { "name": "Walk" }, "geometry": { "type": "LineString", "coordinates": [[529068, 179684], [530008, 180451], [530053, 181717]] } }
  ]
}`,
  },
];
