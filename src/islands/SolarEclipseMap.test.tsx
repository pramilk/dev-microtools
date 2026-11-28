import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import SolarEclipseMap from './SolarEclipseMap';

const eclipseSelect = () => screen.getByLabelText('Eclipse') as HTMLSelectElement;
const ready = () => waitFor(() => expect(eclipseSelect().value).not.toBe(''), { timeout: 15_000 });
const place = () => screen.getByLabelText('Your place (optional)') as HTMLInputElement;

describe('<SolarEclipseMap />', () => {
  it('opens on an eclipse to come and lists 1950 to 2100', async () => {
    render(<SolarEclipseMap />);
    await ready();
    expect(new Date(`${eclipseSelect().value}T23:59:59Z`).getTime()).toBeGreaterThan(Date.now() - 86_400_000);
    expect(eclipseSelect().options.length).toBeGreaterThan(300);
    expect(screen.getByLabelText('Eclipse facts')).toHaveTextContent('solar eclipse');
    expect(screen.getByText(/never look at the sun/i)).toBeInTheDocument();
  }, 20_000);

  it('shows what Dallas sees in the example', async () => {
    render(<SolarEclipseMap />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    const rows = await screen.findByLabelText('Local circumstances', undefined, { timeout: 10_000 });
    expect(rows).toHaveTextContent('Total eclipse');
    expect(rows).toHaveTextContent(/Totality13:4\d to 13:4\d/);
    expect(rows).toHaveTextContent(/Lasts 3 min \d\d s/);
    expect(screen.getByRole('img', { name: /100% of its disc covered/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Eclipse facts')).toHaveTextContent(/path of totality\d{3} km/), { timeout: 10_000 });
    expect(screen.getByRole('button', { name: /copy details/i })).toBeEnabled();
  }, 30_000);

  it('steps between eclipses, says when one is not visible, and resets', async () => {
    render(<SolarEclipseMap />);
    await ready();
    const start = eclipseSelect().value;
    fireEvent.click(screen.getByRole('button', { name: /next ›/i }));
    expect(eclipseSelect().value > start).toBe(true);
    fireEvent.change(eclipseSelect(), { target: { value: '2024-10-02' } });
    fireEvent.input(place(), { target: { value: 'London' } });
    expect(await screen.findByText('This eclipse cannot be seen from here.', undefined, { timeout: 10_000 })).toBeInTheDocument();
    fireEvent.input(place(), { target: { value: 'Atlantis' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/not in the built-in city list/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(place().value).toBe('');
    expect(eclipseSelect().value).toBe(start);
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  }, 30_000);
});
