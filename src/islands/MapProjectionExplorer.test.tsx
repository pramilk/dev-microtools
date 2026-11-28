import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import MapProjectionExplorer from './MapProjectionExplorer';

// The world outline is a dynamic import; wait for the first map rather than the loading state.
const firstMap = () => screen.findByRole('img', { name: /world map in the equal earth projection/i }, { timeout: 5000 });
const land = (map: HTMLElement) => map.querySelector('.proj-land')?.getAttribute('d') ?? '';

describe('<MapProjectionExplorer />', () => {
  it('starts on Equal Earth with land and a graticule drawn, and explains what it preserves', async () => {
    render(<MapProjectionExplorer />);

    const map = await firstMap();
    expect(land(map)).toMatch(/^M/);
    expect(map.querySelector('.proj-graticule')).not.toBeNull();
    expect(map.querySelector('.proj-tissot')).toBeNull();
    const about = screen.getByRole('region', { name: 'About Equal Earth' });
    expect(about).toHaveTextContent(/Equal-area/);
    expect(about).toHaveTextContent(/Šavrič/);
    expect(screen.getByLabelText('PROJ string')).toHaveTextContent('+proj=eqearth +datum=WGS84 +units=m +no_defs');
    expect(screen.getByText(/EPSG:8857/)).toBeInTheDocument();
  });

  it('switching projection redraws the map, recentres it, and updates the code snippets', async () => {
    render(<MapProjectionExplorer />);
    const before = land(await firstMap());

    fireEvent.change(screen.getByLabelText('Projection'), { target: { value: 'orthographic' } });

    const globe = screen.getByRole('img', { name: /orthographic/i });
    expect(land(globe)).not.toBe(before);
    expect(screen.getByLabelText('Centre latitude')).toHaveValue('25');
    expect(screen.getByLabelText('PROJ string')).toHaveTextContent('+proj=ortho +lat_0=25 +lon_0=-20');
    expect(screen.getByLabelText('d3 code')).toHaveTextContent('d3.geoOrthographic()');
    expect(screen.getByLabelText('d3 code')).toHaveTextContent('.rotate([20, -25])');
  });

  it('Compare with shows a second map and a second description side by side', async () => {
    render(<MapProjectionExplorer />);
    await firstMap();

    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: 'mercator' } });

    expect(screen.getByRole('img', { name: /mercator projection/i })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'About Mercator' })).toHaveTextContent(/Greenland/);

    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: '' } });
    expect(screen.queryByRole('img', { name: /mercator projection/i })).not.toBeInTheDocument();
  });

  it('the centre sliders and the layer toggles change what is drawn', async () => {
    render(<MapProjectionExplorer />);
    const map = await firstMap();
    const before = land(map);

    fireEvent.input(screen.getByLabelText('Centre longitude'), { target: { value: '150' } });
    expect(land(screen.getByRole('img', { name: /equal earth/i }))).not.toBe(before);
    expect(screen.getByLabelText('PROJ string')).toHaveTextContent('+lon_0=150');
    // The EPSG code only applies to the Greenwich-centred version.
    expect(screen.queryByText(/EPSG:8857/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /tissot/i }));
    expect(screen.getByRole('img', { name: /equal earth/i }).querySelector('.proj-tissot')).not.toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /^land$/i }));
    expect(screen.getByRole('img', { name: /equal earth/i }).querySelector('.proj-land')).toBeNull();
  });

  it('Load example draws sample data on the map; bad data shows an error, not a blank map', async () => {
    render(<MapProjectionExplorer />);
    await firstMap();

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    const map = screen.getByRole('img', { name: /equal earth/i });
    expect(map.querySelector('.proj-overlay-line')).not.toBeNull();
    expect(map.querySelector('.proj-overlay-area')).not.toBeNull();
    expect(map.querySelector('.proj-overlay-point')).not.toBeNull();
    expect(screen.getByText('4 features drawn')).toBeInTheDocument();

    fireEvent.input(screen.getByLabelText(/^your data/i), { target: { value: '{"type": "Feature", ' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/not valid JSON/i);
    expect(screen.getByRole('img', { name: /equal earth/i }).querySelector('.proj-land')).not.toBeNull();
  });

  it('offers copy for the PROJ string, d3 code and SVG, downloads, and a share link', async () => {
    render(<MapProjectionExplorer />);
    await firstMap();

    expect(screen.getByRole('button', { name: /copy proj/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy d3 code/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy svg/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download svg/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download png/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });

  it('the zoom buttons and keys narrow the map view, and Fit or a new projection shows it all again', async () => {
    render(<MapProjectionExplorer />);
    const map = await firstMap();
    const whole = map.getAttribute('viewBox');
    const zoom = within(screen.getByRole('group', { name: 'Zoom the Equal Earth map' }));
    expect(zoom.getByText('100%')).toBeInTheDocument();
    expect(zoom.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    expect(zoom.getByRole('button', { name: 'Fit' })).toBeDisabled();

    fireEvent.click(zoom.getByRole('button', { name: 'Zoom in' }));
    expect(zoom.getByText('200%')).toBeInTheDocument();
    const [, , w2] = (map.getAttribute('viewBox') ?? '').split(' ').map(Number);
    const [, , w1] = (whole ?? '').split(' ').map(Number);
    expect(w2).toBeCloseTo((w1 ?? 0) / 2);

    fireEvent.keyDown(map, { key: '+' });
    expect(zoom.getByText('400%')).toBeInTheDocument();
    fireEvent.keyDown(map, { key: '-' });
    expect(zoom.getByText('200%')).toBeInTheDocument();
    fireEvent.click(zoom.getByRole('button', { name: 'Fit' }));
    expect(map.getAttribute('viewBox')).toBe(whole);

    fireEvent.click(zoom.getByRole('button', { name: 'Zoom in' }));
    fireEvent.change(screen.getByLabelText('Projection'), { target: { value: 'robinson' } });
    expect(within(screen.getByRole('group', { name: 'Zoom the Robinson map' })).getByText('100%')).toBeInTheDocument();
  });

  it('Reset returns to the defaults', async () => {
    render(<MapProjectionExplorer />);
    await firstMap();
    fireEvent.change(screen.getByLabelText('Projection'), { target: { value: 'robinson' } });
    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: 'mollweide' } });
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    fireEvent.click(screen.getByRole('button', { name: /^reset$/i }));

    expect(screen.getByLabelText('Projection')).toHaveValue('equal-earth');
    expect(screen.getByLabelText('Compare with')).toHaveValue('');
    expect(screen.getByLabelText(/^your data/i)).toHaveValue('');
    expect(within(screen.getByRole('img', { name: /equal earth/i })).queryByText(/./)).toBeNull();
  });

  it('every projection in the list renders without an error', async () => {
    render(<MapProjectionExplorer />);
    await firstMap();
    const select = screen.getByLabelText('Projection') as HTMLSelectElement;

    for (const option of Array.from(select.options)) {
      fireEvent.change(select, { target: { value: option.value } });
      const map = screen.getByRole('img', { name: new RegExp(`in the ${option.text.replace(/[()]/g, '.')} projection`, 'i') });
      expect(land(map)).toMatch(/^M/);
    }
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
