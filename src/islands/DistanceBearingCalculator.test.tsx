import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import DistanceBearingCalculator from './DistanceBearingCalculator';

const input = () => screen.getByLabelText(/points, one per line/i);

describe('<DistanceBearingCalculator />', () => {
  it('starts with London → New York and shows the ellipsoidal distance and bearings', () => {
    render(<DistanceBearingCalculator />);
    const rows = screen.getByLabelText('Distance and bearing');
    expect(rows).toHaveTextContent('5,554.9 km');
    expect(rows).toHaveTextContent('287.98° (WNW)');
    expect(rows).toHaveTextContent('231.38° (SW)');
    expect(rows).toHaveTextContent(/Rhumb line/);
    expect(screen.getByRole('img', { name: /map of 2 points/i })).toBeInTheDocument();
  });

  it('switches units', () => {
    render(<DistanceBearingCalculator />);
    fireEvent.click(screen.getByRole('button', { name: 'Nautical miles' }));
    expect(screen.getByLabelText('Distance and bearing')).toHaveTextContent('2,999.4 nmi');
  });

  it('shows a table and a total for a multi-stop route, from the example list', () => {
    render(<DistanceBearingCalculator />);
    fireEvent.change(screen.getByLabelText('Example to load'), { target: { value: 'route' } });
    const route = screen.getByRole('region', { name: 'Route' });
    expect(route).toHaveTextContent(/4 legs · total/);
    expect(within(route).getAllByRole('row')).toHaveLength(5);
    expect(within(route).getByText(/Paris → Berlin/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy summary/i })).toBeEnabled();
  });

  it('removes a stop from any row of the route table', () => {
    render(<DistanceBearingCalculator />);
    fireEvent.change(screen.getByLabelText('Example to load'), { target: { value: 'route' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Vienna' }));
    expect(input()).not.toHaveValue(expect.stringContaining('Vienna'));
    const route = screen.getByRole('region', { name: 'Route' });
    expect(route).toHaveTextContent(/3 legs/);
    expect(within(route).getByText(/Berlin → Rome/)).toBeInTheDocument();
  });

  it('reports a bad line by number and still measures the good ones', () => {
    render(<DistanceBearingCalculator />);
    fireEvent.input(input(), { target: { value: '51.5, -0.1\nsomewhere\n48.85, 2.35' } });
    expect(screen.getByText('Line 2 was skipped')).toBeInTheDocument();
    expect(input()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Distance and bearing')).toHaveTextContent(/km/);
  });

  it('asks for two points when there are fewer, and Clear empties the list', () => {
    render(<DistanceBearingCalculator />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(input()).toHaveValue('');
    expect(screen.getByText(/enter at least two points/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
  });

  it('reads longitude-first input when the order is switched', () => {
    render(<DistanceBearingCalculator />);
    fireEvent.change(screen.getByLabelText('Coordinate order'), { target: { value: 'lonlat' } });
    fireEvent.input(input(), { target: { value: '-0.4543, 51.47\n-73.7781, 40.6413' } });
    expect(screen.getByLabelText('Distance and bearing')).toHaveTextContent('5,554.9 km');
  });

  it('computes a destination point and adds it to the list', () => {
    render(<DistanceBearingCalculator />);
    const destination = screen.getByRole('region', { name: 'Destination point' });
    fireEvent.input(within(destination).getByLabelText('Bearing (°)'), { target: { value: '90' } });
    fireEvent.input(within(destination).getByLabelText(/Distance \(km\)/), { target: { value: '100' } });
    expect(within(destination).getByLabelText('Destination')).toHaveTextContent(/51\.46\d+, 0\.98\d+/);
    fireEvent.click(within(destination).getByRole('button', { name: /add to the points/i }));
    expect((input() as HTMLTextAreaElement).value.split('\n')).toHaveLength(3);

    // Adding a point re-renders the section; look it up again.
    const again = screen.getByRole('region', { name: 'Destination point' });
    fireEvent.input(within(again).getByLabelText('Bearing (°)'), { target: { value: 'north' } });
    expect(within(again).getByRole('alert')).toHaveTextContent(/Enter a bearing/);
  });

  it('offers a share link', () => {
    render(<DistanceBearingCalculator />);
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });
});
