import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import ChoroplethMapMaker from './ChoroplethMapMaker';

// The country outlines are a dynamic import; wait for the map rather than the loading text.
const map = () => {
  render(<ChoroplethMapMaker />);
  return screen.findByRole('img', { name: /choropleth map/i }, { timeout: 5000 });
};
const data = () => screen.getByLabelText(/data: a country column/i);

describe('<ChoroplethMapMaker />', () => {
  it('draws the example with every row matched, a title and a five-class legend', async () => {
    const svg = await map();
    expect(svg).toHaveAccessibleName(/Population, 2023, 66 countries with data/);
    expect(screen.getByText('66 countries matched')).toBeInTheDocument();
    const filled = svg.querySelectorAll('.chor-country:not(.chor-country--missing)');
    expect(filled.length).toBe(66);
    expect(svg.querySelector('.chor-legend')?.innerHTML).toContain('Millions of people');
    expect(svg.querySelectorAll('.chor-legend rect')).toHaveLength(6);
    expect(screen.queryByRole('region', { name: /not drawn/i })).not.toBeInTheDocument();
  });

  it('lists rows that cannot be matched or have no number', async () => {
    await map();
    fireEvent.input(data(), { target: { value: 'country,value\nFrance,1\nAtlantis,2\nSpain,lots' } });
    const problems = screen.getByRole('region', { name: /not drawn/i });
    expect(problems).toHaveTextContent('"Atlantis" is not a country on this map');
    expect(problems).toHaveTextContent('Spain: "lots" is not a number');
    expect(screen.getByText('1 countries matched')).toBeInTheDocument();
  });

  it('switching classification, palette and classes redraws the legend', async () => {
    const svg = await map();
    fireEvent.click(screen.getByRole('button', { name: 'Continuous' }));
    expect(svg.querySelector('linearGradient')).not.toBeNull();
    expect(screen.getByLabelText('Number of classes')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Natural breaks' }));
    fireEvent.change(screen.getByLabelText('Number of classes'), { target: { value: '3' } });
    expect(svg.querySelectorAll('.chor-legend rect')).toHaveLength(4);
    const before = svg.querySelector('[data-id="356"]')?.getAttribute('style');
    fireEvent.change(screen.getByLabelText('Colour scheme'), { target: { value: 'viridis' } });
    expect(svg.querySelector('[data-id="356"]')?.getAttribute('style')).not.toBe(before);
  });

  it('shows a tooltip with the name, value and rank of the country under the pointer', async () => {
    const svg = await map();
    const india = svg.querySelector('[data-id="356"]');
    if (!india) throw new Error('India not drawn');
    fireEvent.pointerMove(india, { clientX: 50, clientY: 40 });
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('India');
    expect(tooltip).toHaveTextContent('1,429 Millions of people');
    expect(tooltip).toHaveTextContent('1st of 66');
    const greenland = svg.querySelector('[data-id="304"]');
    if (!greenland) throw new Error('Greenland not drawn');
    fireEvent.pointerMove(greenland, { clientX: 50, clientY: 40 });
    expect(screen.getByRole('tooltip')).toHaveTextContent('66th of 66');
    fireEvent.pointerLeave(svg);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows an error for a one-column table, and Clear empties everything', async () => {
    await map();
    fireEvent.input(data(), { target: { value: 'France\nSpain' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/at least two columns/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(data()).toHaveValue('');
    expect(screen.getByLabelText('Title')).toHaveValue('');
  });

  it('offers SVG copy and download, PNG download and a share link', async () => {
    await map();
    expect(screen.getByRole('button', { name: /copy svg/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download svg/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download png/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });
});
