/**
 * Sample data for the geo viewer's example gallery. The first entry is the default and must
 * match `example.input` in src/content/tools/geojson-viewer.mdx.
 *
 * The geometry is illustrative, not survey data: the flight path is the true great circle
 * between the two airports (computed by spherical interpolation), while the Pentagon and the
 * Sydney shapes are simplified outlines and the GPX run is a generated loop. Each non-default
 * example is in a different input format, so the gallery also shows off format detection.
 */

export interface GeoExample {
  id: string;
  label: string;
  /** One-line tooltip saying what the example demonstrates. */
  description: string;
  text: string;
}

const FLIGHT = `{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": { "name": "London Heathrow (LHR)" },
      "geometry": { "type": "Point", "coordinates": [-0.4543, 51.47] }
    },
    {
      "type": "Feature",
      "properties": { "name": "New York JFK" },
      "geometry": { "type": "Point", "coordinates": [-73.7781, 40.6413] }
    },
    {
      "type": "Feature",
      "properties": { "name": "LHR to JFK, great circle" },
      "geometry": {
        "type": "LineString",
        "coordinates": [
          [-0.4543, 51.47], [-6.9618, 52.5725], [-13.7464, 53.302], [-20.7015, 53.6355],
          [-27.6996, 53.5619], [-34.6072, 53.0838], [-41.3027, 52.2167], [-47.69, 50.9871],
          [-53.7056, 49.4286], [-59.3177, 47.5785], [-64.5219, 45.4741], [-69.3329, 43.1509],
          [-73.7781, 40.6413]
        ]
      }
    },
    {
      "type": "Feature",
      "properties": { "name": "Bermuda Triangle" },
      "geometry": {
        "type": "Polygon",
        "coordinates": [[[-80.1918, 25.7617], [-66.1057, 18.4655], [-64.7814, 32.2949], [-80.1918, 25.7617]]]
      }
    }
  ]
}`;

const PENTAGON = `{
  "type": "Feature",
  "properties": { "name": "The Pentagon (simplified outline)", "courtyard": "the hole in the polygon" },
  "geometry": {
    "type": "Polygon",
    "coordinates": [
      [[-77.0563, 38.873156], [-77.058934, 38.871666], [-77.057928, 38.869256], [-77.054672, 38.869256], [-77.053666, 38.871666], [-77.0563, 38.873156]],
      [[-77.0563, 38.871674], [-77.055477, 38.871208], [-77.055791, 38.870455], [-77.056809, 38.870455], [-77.057123, 38.871208], [-77.0563, 38.871674]]
    ]
  }
}`;

// Written [latitude, longitude] throughout, with an unclosed ring and a Feature missing its
// "properties" — the mistakes the validator and the fixes exist for.
const BROKEN = `{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": { "name": "Sydney Opera House" },
      "geometry": { "type": "Point", "coordinates": [-33.8568, 151.2153] }
    },
    {
      "type": "Feature",
      "geometry": { "type": "LineString", "coordinates": [[-33.8523, 151.2108], [-33.8466, 151.2111]] }
    },
    {
      "type": "Feature",
      "properties": { "name": "Royal Botanic Garden (rough)" },
      "geometry": {
        "type": "Polygon",
        "coordinates": [[[-33.861, 151.213], [-33.861, 151.22], [-33.868, 151.22], [-33.868, 151.213]]]
      }
    }
  ]
}`;

// Approximate site coordinates, to about 100 m.
const WONDERS_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>New 7 Wonders of the World</name>
    <Placemark>
      <name>Great Wall of China</name>
      <description>Badaling section, near Beijing</description>
      <ExtendedData><Data name="country"><value>China</value></Data></ExtendedData>
      <Point><coordinates>116.0201,40.3588</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Petra</name>
      <ExtendedData><Data name="country"><value>Jordan</value></Data></ExtendedData>
      <Point><coordinates>35.4444,30.3285</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Christ the Redeemer</name>
      <ExtendedData><Data name="country"><value>Brazil</value></Data></ExtendedData>
      <Point><coordinates>-43.2105,-22.9519</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Machu Picchu</name>
      <ExtendedData><Data name="country"><value>Peru</value></Data></ExtendedData>
      <Point><coordinates>-72.545,-13.1631</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Chichén Itzá</name>
      <ExtendedData><Data name="country"><value>Mexico</value></Data></ExtendedData>
      <Point><coordinates>-88.5678,20.6843</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Colosseum</name>
      <ExtendedData><Data name="country"><value>Italy</value></Data></ExtendedData>
      <Point><coordinates>12.4922,41.8902</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Taj Mahal</name>
      <ExtendedData><Data name="country"><value>India</value></Data></ExtendedData>
      <Point><coordinates>78.0421,27.1751</coordinates></Point>
    </Placemark>
  </Document>
</kml>`;

const CAPITALS_CSV = `city,country,lat,lon
Tokyo,Japan,35.6762,139.6503
New Delhi,India,28.6139,77.209
Cairo,Egypt,30.0444,31.2357
Nairobi,Kenya,-1.2921,36.8219
Paris,France,48.8566,2.3522
Moscow,Russia,55.7558,37.6173
Brasília,Brazil,-15.7939,-47.8828
Ottawa,Canada,45.4215,-75.6972
"Washington, D.C.",United States,38.9072,-77.0369
Canberra,Australia,-35.2809,149.13`;

// Both states are defined by lines of latitude and longitude (to within surveying error).
const RECTANGLE_STATES_WKT = `POLYGON ((-109.05 37, -102.05 37, -102.05 41, -109.05 41, -109.05 37))
POLYGON ((-111.05 41, -104.05 41, -104.05 45, -111.05 45, -111.05 41))`;

const LOOP_RUN_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="DevMicroTools sample" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="40.7853" lon="-73.9584"><ele>33</ele><name>Start / finish</name></wpt>
  <trk>
    <name>Reservoir loop (sample run)</name>
    <type>running</type>
    <trkseg>
      <trkpt lat="40.7853" lon="-73.9584"><ele>33.0</ele><time>2026-05-01T07:00:00Z</time></trkpt>
      <trkpt lat="40.78729" lon="-73.95872"><ele>35.8</ele><time>2026-05-01T07:00:45Z</time></trkpt>
      <trkpt lat="40.78898" lon="-73.95963"><ele>37.0</ele><time>2026-05-01T07:01:30Z</time></trkpt>
      <trkpt lat="40.7901" lon="-73.96099"><ele>35.8</ele><time>2026-05-01T07:02:15Z</time></trkpt>
      <trkpt lat="40.7905" lon="-73.9626"><ele>33.0</ele><time>2026-05-01T07:03:00Z</time></trkpt>
      <trkpt lat="40.7901" lon="-73.96421"><ele>30.2</ele><time>2026-05-01T07:03:45Z</time></trkpt>
      <trkpt lat="40.78898" lon="-73.96557"><ele>29.0</ele><time>2026-05-01T07:04:30Z</time></trkpt>
      <trkpt lat="40.78729" lon="-73.96648"><ele>30.2</ele><time>2026-05-01T07:05:15Z</time></trkpt>
      <trkpt lat="40.7853" lon="-73.9668"><ele>33.0</ele><time>2026-05-01T07:06:00Z</time></trkpt>
      <trkpt lat="40.78331" lon="-73.96648"><ele>35.8</ele><time>2026-05-01T07:06:45Z</time></trkpt>
      <trkpt lat="40.78162" lon="-73.96557"><ele>37.0</ele><time>2026-05-01T07:07:30Z</time></trkpt>
      <trkpt lat="40.7805" lon="-73.96421"><ele>35.8</ele><time>2026-05-01T07:08:15Z</time></trkpt>
      <trkpt lat="40.7801" lon="-73.9626"><ele>33.0</ele><time>2026-05-01T07:09:00Z</time></trkpt>
      <trkpt lat="40.7805" lon="-73.96099"><ele>30.2</ele><time>2026-05-01T07:09:45Z</time></trkpt>
      <trkpt lat="40.78162" lon="-73.95963"><ele>29.0</ele><time>2026-05-01T07:10:30Z</time></trkpt>
      <trkpt lat="40.78331" lon="-73.95872"><ele>30.2</ele><time>2026-05-01T07:11:15Z</time></trkpt>
      <trkpt lat="40.7853" lon="-73.9584"><ele>33.0</ele><time>2026-05-01T07:12:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

/** Google's documented example from the Encoded Polyline Algorithm Format page. */
const GOOGLE_POLYLINE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';

export const GEO_EXAMPLES: readonly GeoExample[] = [
  { id: 'flight', label: 'Transatlantic flight (GeoJSON)', description: 'A great-circle route, two airports and the Bermuda Triangle', text: FLIGHT },
  { id: 'pentagon', label: 'Polygon with a hole (GeoJSON)', description: 'The Pentagon, whose courtyard is a hole in the polygon', text: PENTAGON },
  { id: 'wonders', label: 'New 7 Wonders (KML)', description: 'Placemarks with names and ExtendedData, spread across the world', text: WONDERS_KML },
  { id: 'capitals', label: 'World capitals (CSV)', description: 'A CSV with lat and lon columns; the other columns become properties', text: CAPITALS_CSV },
  { id: 'states', label: 'Colorado & Wyoming (WKT)', description: 'Two US states drawn as WKT polygons — they really are lat/lon rectangles', text: RECTANGLE_STATES_WKT },
  { id: 'run', label: 'Loop run with elevation (GPX)', description: 'A GPX track with elevation and timestamps, plus a waypoint', text: LOOP_RUN_GPX },
  { id: 'polyline', label: 'Google polyline sample', description: "The encoded polyline from Google's algorithm documentation", text: GOOGLE_POLYLINE },
  { id: 'broken', label: 'Broken data — try the fixes', description: 'Swapped lat/lon, an unclosed ring and a missing "properties"', text: BROKEN },
];

/** The default example (also the content page's worked example). */
export const GEOJSON_EXAMPLE = FLIGHT;
