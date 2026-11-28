import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import DayNightSunMap from './DayNightSunMap';

const place = () => screen.getByLabelText('Place') as HTMLInputElement;
const type = (value: string) => fireEvent.input(place(), { target: { value } });
const loadExample = (index: number) => fireEvent.change(screen.getByLabelText('Example to load'), { target: { value: String(index) } });
const times = () => screen.getByLabelText('Sun times');

describe('<DayNightSunMap />', () => {
  it('shows sun times for the example on the longest day', () => {
    render(<DayNightSunMap />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(times()).toHaveTextContent('04:43');
    expect(times()).toHaveTextContent('21:22');
    expect(times()).toHaveTextContent('16 h 39 min');
    expect(times()).toHaveTextContent('None on this day');
    expect(screen.getByText(/At 12:00 on 21 June 2026 in London, United Kingdom: daylight/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /line chart of the sun/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /sky chart/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy all times/i })).toBeEnabled();
  });

  it('says so when the Sun does not set or rise', () => {
    render(<DayNightSunMap />);
    loadExample(1);
    expect(times()).toHaveTextContent('The Sun does not set');
    loadExample(2);
    expect(times()).toHaveTextContent('The Sun does not rise');
  });

  it('follows the time slider and returns to now', () => {
    render(<DayNightSunMap />);
    loadExample(0);
    fireEvent.input(screen.getByLabelText('Time of day'), { target: { value: '60' } });
    expect(screen.getByText(/At 01:00 on 21 June 2026 .*: (night|astronomical twilight|nautical twilight)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Now' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Now' }));
    expect(screen.getByRole('button', { name: 'Now' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Day and night right now')).toBeInTheDocument();
  });

  it('guesses a time zone for coordinates and lets it be changed', () => {
    render(<DayNightSunMap />);
    type('35.0, 139.0');
    expect(screen.getByText(/Times use Asia\/Tokyo, the zone of the nearest listed city/)).toBeInTheDocument();
    fireEvent.change(screen.getByTitle('The zone the times are shown in'), { target: { value: 'UTC' } });
    expect(screen.queryByText(/nearest listed city/)).not.toBeInTheDocument();
  });

  it('shows errors for an unknown place and clears', () => {
    render(<DayNightSunMap />);
    type('Atlantis');
    expect(screen.getByRole('alert')).toHaveTextContent(/not in the built-in city list/);
    expect(screen.queryByLabelText('Sun times')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(place().value).toBe('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The map still works with no place chosen.
    expect(screen.getByRole('img', { name: /daylight and which in night/i })).toBeInTheDocument();
  });

  it('picks a place by clicking the map, and has a share link', () => {
    render(<DayNightSunMap />);
    const map = screen.getByRole('img', { name: /daylight and which in night/i });
    map.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 480 }) as DOMRect;
    fireEvent.click(map, { clientX: 480, clientY: 240 });
    expect(place().value).toBe('0.0000, 0.0000');
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });
});
