import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import CountrySizeComparison from './CountrySizeComparison';

// The country outlines are a dynamic import; wait for the map rather than the loading text.
const map = () => {
  render(<CountrySizeComparison />);
  return screen.findByRole('img', { name: /world map in the mercator projection/i }, { timeout: 5000 });
};

describe('<CountrySizeComparison />', () => {
  it('starts with Greenland at the equator next to DR Congo, at about true size', async () => {
    const svg = await map();
    expect(svg).toHaveAccessibleName(/Democratic Republic of the Congo, Greenland/);
    const greenland = screen.getByRole('region', { name: 'Greenland' });
    expect(greenland).toHaveTextContent(/Drawn here×1\.0 its true size/);
    expect(greenland).toHaveTextContent(/At home×17 its true size/);
    expect(greenland).toHaveTextContent('2,189,718 km²');
    expect(screen.getByRole('status')).toHaveTextContent('Democratic Republic of the Congo is 1.1 times the size of Greenland.');
    // Greenland has been moved, so its real outline is drawn dashed.
    expect(svg.querySelectorAll('.size-home')).toHaveLength(1);
  });

  it('Send home puts a country back, and the sliders move it', async () => {
    await map();
    const greenland = screen.getByRole('region', { name: 'Greenland' });
    fireEvent.click(within(greenland).getByRole('button', { name: 'Send home' }));
    expect(within(greenland).getByRole('button', { name: 'Send home' })).toBeDisabled();
    expect(greenland).toHaveTextContent(/Drawn here×17/);
    fireEvent.input(within(greenland).getByLabelText('Greenland latitude'), { target: { value: '0' } });
    expect(greenland).toHaveTextContent(/Drawn here×1\.0/);
  });

  it('hovering a country names it in a tooltip, and clicking it puts it on the map', async () => {
    const svg = await map();
    const france = svg.querySelector('[data-country="250"]');
    if (!france) throw new Error('France not drawn');
    fireEvent.pointerMove(france, { clientX: 100, clientY: 80 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('France');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Click to compare its size');
    expect(svg.querySelector('.size-hover')).not.toBeNull();

    fireEvent.pointerDown(france, { button: 0, clientX: 100, clientY: 80 });
    fireEvent.pointerUp(france, { clientX: 101, clientY: 80 });
    expect(screen.getByRole('region', { name: 'France' })).toBeInTheDocument();
    // Hovering the grey outline now says so; the coloured copy on top offers the drag.
    fireEvent.pointerMove(france, { clientX: 100, clientY: 80 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Already on the map');
    const placed = svg.querySelector('[data-layer="2"]');
    if (!placed) throw new Error('France not placed');
    fireEvent.pointerMove(placed, { clientX: 100, clientY: 80 });
    expect(screen.getByRole('tooltip')).toHaveTextContent(/France.*km².*drag to move/);

    // A press that turns into a drag does not add anything.
    const spain = svg.querySelector('[data-country="724"]');
    if (!spain) throw new Error('Spain not drawn');
    fireEvent.pointerDown(spain, { button: 0, clientX: 100, clientY: 80 });
    fireEvent.pointerUp(spain, { clientX: 160, clientY: 80 });
    expect(screen.queryByRole('region', { name: 'Spain' })).not.toBeInTheDocument();

    fireEvent.pointerLeave(svg);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('adds and removes countries', async () => {
    await map();
    fireEvent.change(screen.getByLabelText('Country to add'), { target: { value: '036' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to map' }));
    expect(screen.getByRole('region', { name: 'Australia' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('region', { name: 'Australia' })).getByRole('button', { name: 'Remove' }));
    expect(screen.queryByRole('region', { name: 'Australia' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText(/add a country above/i)).toBeInTheDocument();
  });

  it('on an equal-area projection the size never changes', async () => {
    await map();
    fireEvent.change(screen.getByLabelText('Projection'), { target: { value: 'equal-earth' } });
    const greenland = await screen.findByRole('region', { name: 'Greenland' });
    expect(greenland).toHaveTextContent(/Drawn here×1\.0/);
    expect(greenland).toHaveTextContent(/At home×1\.0/);
  });

  it('loads other examples from the list', async () => {
    await map();
    fireEvent.change(screen.getByLabelText('Example to load'), { target: { value: 'russia-equator' } });
    expect(screen.getByRole('region', { name: 'Russia' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Greenland' })).not.toBeInTheDocument();
  });

  it('offers SVG and PNG downloads and a share link', async () => {
    await map();
    expect(screen.getByRole('button', { name: /download svg/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download png/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });
});
