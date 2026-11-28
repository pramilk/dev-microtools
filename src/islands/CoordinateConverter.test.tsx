import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import CoordinateConverter from './CoordinateConverter';

const output = () => screen.getByLabelText('Converted coordinates');
const input = () => screen.getByLabelText(/coordinates, one per line|geojson/i, { selector: 'textarea' });
// proj4 loads with a dynamic import; wait for the first conversion instead of the loading text.
const converted = (text: RegExp) => screen.findByText(text, { selector: 'pre' }, { timeout: 5000 });

describe('<CoordinateConverter />', () => {
  it('converts the example from latitude/longitude to the British National Grid', async () => {
    render(<CoordinateConverter />);
    await converted(/^Big Ben: 530268\.085, 179643\.897/);
    expect(output()).toHaveTextContent('Stonehenge: 412244.324, 142197.435');
    expect(screen.getByLabelText('From coordinate system')).toHaveValue('EPSG:4326');
    expect(screen.getByLabelText('To coordinate system')).toHaveValue('EPSG:27700');
    // Each point also gets WGS 84, DMS and MGRS in the table.
    expect(screen.getByRole('region', { name: 'Every point' })).toHaveTextContent('30UXC9956609431');
  });

  it('swaps the systems and converts the result back', async () => {
    render(<CoordinateConverter />);
    await converted(/^Big Ben: 530268/);
    fireEvent.click(screen.getByRole('button', { name: /swap/i }));
    await converted(/^Big Ben: 51\.50072\d\d, -0\.12462\d\d/);
    expect(screen.getByLabelText('From coordinate system')).toHaveValue('EPSG:27700');
  });

  it('reports a bad line by number and suggests the UTM zone of the first point', async () => {
    render(<CoordinateConverter />);
    await converted(/^Big Ben/);
    fireEvent.input(input(), { target: { value: '51.5, -0.12\n200, 10' } });
    expect(await screen.findByText('Line 2 was skipped')).toBeInTheDocument();
    expect(screen.getByText(/Latitude 200 is outside/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /use utm zone 30n/i }));
    expect(screen.getByLabelText('To coordinate system')).toHaveValue('EPSG:32630');
    await converted(/^69\d{4}\.\d{3}, 57\d{5}\.\d{3}/);
  });

  it('reprojects a GeoJSON example and offers its declared system', async () => {
    render(<CoordinateConverter />);
    fireEvent.change(screen.getByLabelText('Example to load'), { target: { value: 'geojson-bng' } });
    await converted(/"FeatureCollection"/);
    expect(output()).toHaveTextContent('[-0.14');
    expect(output()).not.toHaveTextContent('"crs"');
  });

  it('explains an unknown code pasted as a custom definition', async () => {
    render(<CoordinateConverter />);
    await converted(/^Big Ben/);
    fireEvent.change(screen.getByLabelText('To coordinate system'), { target: { value: 'custom' } });
    fireEvent.input(screen.getByLabelText('Target system definition'), { target: { value: 'EPSG:12345' } });
    expect(await screen.findByText(/not in the built-in list/)).toBeInTheDocument();
    fireEvent.input(screen.getByLabelText('Target system definition'), { target: { value: '+proj=utm +zone=30 +datum=WGS84 +units=m' } });
    await converted(/^Big Ben: 69\d{4}\.\d{3}, 57\d{5}\.\d{3}/);
  });

  it('shows invalid GeoJSON as an error, and Clear empties the input', async () => {
    render(<CoordinateConverter />);
    await converted(/^Big Ben/);
    fireEvent.click(screen.getByRole('button', { name: 'GeoJSON' }));
    fireEvent.input(input(), { target: { value: '{"type":' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/not valid JSON/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(input()).toHaveValue('');
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });
});
