import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import AntipodeMap from './AntipodeMap';

const input = () => screen.getByLabelText('Where are you?') as HTMLInputElement;
const type = (value: string) => fireEvent.input(input(), { target: { value } });

afterEach(() => vi.unstubAllGlobals());

describe('<AntipodeMap />', () => {
  it('answers for the default place once the outlines load', async () => {
    render(<AntipodeMap />);
    expect(await screen.findByText(/The other side of the world from Madrid, Spain is in New Zealand\./, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByLabelText('Antipode details')).toHaveTextContent('-40.4200, 176.3000');
  });

  it('updates as the user types, naming ocean and nearest land', async () => {
    render(<AntipodeMap />);
    type('London');
    expect(await screen.findByText(/is in the Pacific Ocean, about 920 km from the nearest land \(New Zealand\)/, undefined, { timeout: 5000 })).toBeInTheDocument();
    type('31.23, 121.47');
    expect(await screen.findByText(/is in Argentina\./)).toBeInTheDocument();
  });

  it('shows an error for a place it does not know, and nothing for an empty field', () => {
    render(<AntipodeMap />);
    type('Atlantis');
    expect(screen.getByRole('alert')).toHaveTextContent(/not in the built-in city list/);
    expect(screen.queryByLabelText('Antipode details')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(input().value).toBe('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });

  it('loads an example', () => {
    render(<AntipodeMap />);
    fireEvent.change(screen.getByLabelText('Example to load'), { target: { value: '1' } });
    expect(input().value).toBe('Shanghai, China');
    type('x');
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(input().value).toBe('Shanghai, China');
  });

  it('picks a point by clicking the world map', () => {
    render(<AntipodeMap />);
    const map = screen.getByRole('img', { name: /every land mass/i });
    map.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 480 }) as DOMRect;
    fireEvent.click(map, { clientX: 480, clientY: 120 });
    expect(input().value).toBe('45.0000, 0.0000');
  });

  it('fills in the browser location, or says why it cannot', () => {
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition: (done: (p: unknown) => void) => done({ coords: { latitude: 12.5, longitude: -70 } }) },
    });
    const { unmount } = render(<AntipodeMap />);
    fireEvent.click(screen.getByRole('button', { name: /use my location/i }));
    expect(input().value).toBe('12.5000, -70.0000');
    unmount();

    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (_: unknown, fail: (e: unknown) => void) => fail({ code: 1 }) } });
    render(<AntipodeMap />);
    fireEvent.click(screen.getByRole('button', { name: /use my location/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/permission was refused/);
  });

  it('zooms and pans the world map without picking a point, and still picks when zoomed', () => {
    render(<AntipodeMap />);
    const map = screen.getByRole('img', { name: /every land mass/i });
    map.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 480 }) as DOMRect;
    const controls = screen.getByRole('group', { name: 'Zoom the world map' });
    fireEvent.click(within(controls).getByRole('button', { name: 'Zoom in' }));
    expect(controls).toHaveTextContent('200%');
    expect(map.getAttribute('viewBox')).toBe('240 120 480 240');

    fireEvent.pointerDown(map, { button: 0, clientX: 400, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(map, { clientX: 300, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(map, { pointerId: 1 });
    fireEvent.click(map, { clientX: 300, clientY: 200 });
    expect(map.getAttribute('viewBox')).toBe('290 120 480 240');
    expect(input().value).toBe('Madrid, Spain');

    fireEvent.pointerDown(map, { button: 0, clientX: 0, clientY: 0, pointerId: 2 });
    fireEvent.pointerUp(map, { pointerId: 2 });
    fireEvent.click(map, { clientX: 0, clientY: 0 });
    expect(input().value).toBe('45.0000, -71.2500');

    fireEvent.click(within(controls).getByRole('button', { name: 'Reset' }));
    expect(map.getAttribute('viewBox')).toBe('0 0 960 480');
  });

  it('turns and zooms a globe from the keyboard and resets it', () => {
    render(<AntipodeMap />);
    const globe = screen.getByRole('img', { name: /globe centred on madrid/i });
    const controls = screen.getByRole('group', { name: /zoom globe centred on madrid/i });
    const reset = within(controls).getByRole('button', { name: 'Reset' });
    expect(reset).toBeDisabled();
    fireEvent.keyDown(globe, { key: 'ArrowLeft' });
    expect(reset).toBeEnabled();
    fireEvent.keyDown(globe, { key: '+' });
    expect(controls).toHaveTextContent('200%');
    fireEvent.click(reset);
    expect(controls).toHaveTextContent('100%');
    expect(reset).toBeDisabled();
  });
});
