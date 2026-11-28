import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import GeoJsonViewer from './GeoJsonViewer';
import { GEOJSON_EXAMPLE } from '../lib/tools/geoExamples';

const input = () => document.getElementById('geo-input') as HTMLTextAreaElement;
const type = (value: string) => fireEvent.input(input(), { target: { value } });
const map = () => screen.getByRole('img', { name: /map of|empty map/i });
const featurePaths = () => map().querySelectorAll('.geo-features [data-feature]');
const output = () => screen.getByLabelText('Converted output');

describe('<GeoJsonViewer />', () => {
  it('starts empty, with a placeholder over the map and Clear disabled', () => {
    render(<GeoJsonViewer />);

    expect(input()).toHaveValue('');
    expect(screen.getByText(/load the example, paste geo data/i)).toBeInTheDocument();
    expect(featurePaths()).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('Load example draws every feature, summarises it and reports it valid', () => {
    render(<GeoJsonViewer />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(input().value).toBe(GEOJSON_EXAMPLE);
    expect(screen.getByText(/detected: geojson/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Summary')).toHaveTextContent(/4 features \(2 Point, 1 LineString, 1 Polygon\)/);
    // The great-circle route LHR → JFK.
    expect(screen.getByLabelText('Summary')).toHaveTextContent('5,540 km');
    expect(screen.getByText(/valid geojson — no rfc 7946 problems/i)).toBeInTheDocument();
    // Four features; each point is drawn twice (halo + dot).
    expect(new Set(Array.from(featurePaths()).map((p) => p.getAttribute('data-feature')))).toEqual(new Set(['0', '1', '2', '3']));
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(5);
    expect(output().textContent).toContain('"type": "FeatureCollection"');
  });

  it('choosing an example from the list loads it immediately — no button press needed', () => {
    render(<GeoJsonViewer />);

    fireEvent.change(screen.getByLabelText(/example to load/i), { target: { value: 'pentagon' } });
    expect(screen.getByLabelText('Summary')).toHaveTextContent(/1 feature \(1 Polygon\)/);
    expect(screen.getByLabelText('Summary')).toHaveTextContent(/12 positions/);

    // Non-GeoJSON examples show off format detection.
    fireEvent.change(screen.getByLabelText(/example to load/i), { target: { value: 'wonders' } });
    expect(screen.getByText(/detected: kml/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Summary')).toHaveTextContent(/7 features \(7 Point\)/);
    expect(screen.getByRole('table')).toHaveTextContent('Chichén Itzá');

    fireEvent.change(screen.getByLabelText(/example to load/i), { target: { value: 'broken' } });
    expect(screen.getByRole('region', { name: 'Validation' })).toHaveTextContent(/latitude, longitude/i);
    expect(screen.getByLabelText(/example to load/i)).toHaveValue('broken');

    fireEvent.click(screen.getByRole('checkbox', { name: /swap lon\/lat/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /repair geometry/i }));
    expect(screen.getByText(/output passes every geometry check/i)).toBeInTheDocument();

    // The button reloads the chosen example, resetting the fixes so it is shown as it really is.
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(screen.getByRole('checkbox', { name: /swap lon\/lat/i })).not.toBeChecked();
    expect(screen.getByRole('region', { name: 'Validation' })).toHaveTextContent(/latitude, longitude/i);
  });

  it('shows a helpful error, never a blank pane, for malformed JSON', () => {
    render(<GeoJsonViewer />);

    type('{"type": "FeatureCollection", "features": [');

    expect(screen.getByRole('alert')).toHaveTextContent(/not valid JSON/i);
    expect(input()).toHaveAttribute('aria-invalid', 'true');
    expect(featurePaths()).toHaveLength(0);
  });

  it('explains input it cannot recognise', () => {
    render(<GeoJsonViewer />);

    type('just some words');

    expect(screen.getByRole('alert')).toHaveTextContent(/could not recognise this format/i);
  });

  it('diagnoses swapped coordinates, and the Swap fix clears every finding', () => {
    render(<GeoJsonViewer />);
    type('{"type": "Point", "coordinates": [-33.8688, 151.2093]}');

    const validation = screen.getByRole('region', { name: 'Validation' });
    expect(validation).toHaveTextContent(/probably in \[latitude, longitude\] order/i);
    expect(validation).toHaveTextContent(/2 errors/);

    fireEvent.click(screen.getByRole('checkbox', { name: /swap lon\/lat/i }));

    expect(screen.getByText(/output passes every geometry check/i)).toBeInTheDocument();
    expect(output().textContent).toContain('[151.2093,-33.8688]');
  });

  it('Repair geometry closes an open ring and fixes its winding', () => {
    render(<GeoJsonViewer />);
    // Clockwise and unclosed.
    type('POLYGON ((0 0, 0 1, 1 1, 1 0))');

    expect(screen.getByText(/detected: wkt/i)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Validation' })).toHaveTextContent(/not closed.*turn on "repair geometry"/i);

    fireEvent.click(screen.getByRole('checkbox', { name: /repair geometry/i }));

    expect(screen.getByText(/output passes every geometry check/i)).toBeInTheDocument();
    expect(output().textContent).toContain('[[[0,0],[1,0],[1,1],[0,1],[0,0]]]');
  });

  it('reads KML and GPX, naming the detected format', () => {
    render(<GeoJsonViewer />);

    type('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>Pin</name><Point><coordinates>2.35,48.85</coordinates></Point></Placemark></kml>');
    expect(screen.getByText(/detected: kml/i)).toBeInTheDocument();
    expect(screen.getByRole('table')).toHaveTextContent('Pin');

    type('<gpx version="1.1"><wpt lat="48.85" lon="2.35"><name>Here</name></wpt></gpx>');
    expect(screen.getByText(/detected: gpx/i)).toBeInTheDocument();
    expect(screen.getByRole('table')).toHaveTextContent('Here');
  });

  it('selecting a feature from the table shows its properties, and Close clears it', () => {
    render(<GeoJsonViewer />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    fireEvent.click(screen.getByRole('button', { name: '4' }));

    const card = screen.getByRole('region', { name: 'Selected feature' });
    expect(card).toHaveTextContent('Feature 4 — Bermuda Triangle');
    expect(card).toHaveTextContent(/Polygon · 4 positions · 1,140,730 km²/);
    expect(map().querySelector('.geo-selected [data-feature="3"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    expect(screen.getByRole('region', { name: 'Selected feature' })).toHaveTextContent(/Point · 1 position · —/);

    fireEvent.click(within(card).getByRole('button', { name: /close/i }));
    expect(screen.queryByRole('region', { name: 'Selected feature' })).not.toBeInTheDocument();
  });

  it('clicking a feature on the map selects it', () => {
    render(<GeoJsonViewer />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    const heathrow = map().querySelector('.geo-features .geo-point[data-feature="0"]');
    if (!heathrow) throw new Error('Heathrow was not drawn');
    fireEvent.pointerDown(heathrow, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(heathrow, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });

    expect(screen.getByRole('region', { name: 'Selected feature' })).toHaveTextContent('Feature 1 — London Heathrow (LHR)');
  });

  it('rounding to fewer decimals changes the output', () => {
    render(<GeoJsonViewer />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    fireEvent.change(screen.getByLabelText(/coordinate decimals/i), { target: { value: '3' } });

    expect(output().textContent).toContain('[-73.778,40.641]');
    expect(screen.getByText(/geojson output \(with fixes\)/i)).toBeInTheDocument();
  });

  it('converts to every other format, with matching copy/download labels', () => {
    render(<GeoJsonViewer />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    const formats = within(screen.getByRole('group', { name: 'Output format' }));

    fireEvent.click(formats.getByRole('button', { name: 'KML' }));
    expect(formats.getByRole('button', { name: 'KML' })).toHaveAttribute('aria-pressed', 'true');
    expect(output().textContent).toContain('<name>London Heathrow (LHR)</name>');
    expect(screen.getByRole('button', { name: /download \.kml/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy kml/i })).toBeEnabled();

    fireEvent.click(formats.getByRole('button', { name: 'WKT' }));
    expect(output().textContent).toMatch(/^POINT \(-0\.4543 51\.47\)\nPOINT/);

    fireEvent.click(formats.getByRole('button', { name: 'CSV' }));
    expect(output().textContent?.split('\n')[0]).toBe('wkt,name');

    // GPX cannot hold the triangle, and says so rather than dropping it silently.
    fireEvent.click(formats.getByRole('button', { name: 'GPX' }));
    expect(screen.getByText(/GPX has no polygons: 1 polygon left out/)).toBeInTheDocument();
    expect(output().textContent).toContain('<trk>');
  });

  it('explains an empty conversion instead of showing a blank pane', () => {
    render(<GeoJsonViewer />);
    fireEvent.change(screen.getByLabelText(/example to load/i), { target: { value: 'pentagon' } });

    fireEvent.click(within(screen.getByRole('group', { name: 'Output format' })).getByRole('button', { name: 'Encoded polyline' }));

    expect(output()).toHaveTextContent(/nothing in this data can be written as encoded polyline/i);
    expect(screen.getByText(/1 polygon left out — a polyline cannot describe an area/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy encoded polyline/i })).toBeDisabled();
  });

  it('offers copy, download and share, and Clear resets everything', () => {
    render(<GeoJsonViewer />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(screen.getByRole('button', { name: /copy geojson/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download \.geojson/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /svg/i })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(input()).toHaveValue('');
    expect(featurePaths()).toHaveLength(0);
    expect(screen.queryByLabelText('Converted output')).not.toBeInTheDocument();
  });

  it('the map responds to keyboard zoom and fit', () => {
    render(<GeoJsonViewer />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    const group = screen.getByRole('group', { name: /^map\./i });
    const before = map().getAttribute('viewBox');

    fireEvent.keyDown(group, { key: '+' });
    expect(map().getAttribute('viewBox')).not.toBe(before);
    expect(screen.getByText('150%')).toBeInTheDocument();

    fireEvent.keyDown(group, { key: '0' });
    expect(map().getAttribute('viewBox')).toBe(before);
  });
});
