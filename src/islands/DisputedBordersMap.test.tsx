import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import DisputedBordersMap from './DisputedBordersMap';

const ready = () => screen.findByRole('region', { name: 'Disputed areas' }, { timeout: 15_000 });
const viewpoint = () => screen.getByLabelText('Viewpoint') as HTMLSelectElement;
const card = () => screen.getByRole('region', { name: 'Selected area' });
const search = () => screen.getByLabelText('Find an area or country') as HTMLInputElement;

describe('<DisputedBordersMap />', () => {
  it('lists the areas and shows details for a chosen one', async () => {
    render(<DisputedBordersMap />);
    const table = await ready();
    fireEvent.click(within(table).getByRole('button', { name: 'Crimea' }));
    expect(card()).toHaveTextContent('Administered by Russia; claimed by Ukraine.');
    expect(card()).toHaveTextContent('On the groundRussian Federation');
    expect(card()).toHaveTextContent(/Ukraine: .*United States/);
    expect(screen.getByRole('button', { name: /copy details/i })).toBeEnabled();
    const link = within(card()).getByRole('link', { name: 'Political status of Crimea' });
    expect(link).toHaveAttribute('href', 'https://en.wikipedia.org/wiki/Political_status_of_Crimea');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }, 20_000);

  it('loads the example and changes viewpoint', async () => {
    render(<DisputedBordersMap />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(viewpoint().value).toBe('RU');
    expect(card()).toHaveTextContent('Shown by Russia asRussian Federation');
    fireEvent.change(viewpoint(), { target: { value: 'US' } });
    expect(card()).toHaveTextContent('Shown by United States asUkraine');
    expect(screen.getByText('The world as shown by United States')).toBeInTheDocument();
  }, 20_000);

  it('shows a clear disclaimer before the map, even while loading', () => {
    render(<DisputedBordersMap />);
    const note = screen.getByRole('note', { name: 'Disclaimer' });
    expect(note).toHaveTextContent('not an official or authoritative map');
    expect(note).toHaveTextContent('imply no endorsement');
    expect(note).toHaveTextContent('check the law where you publish');
    expect(note).toHaveTextContent(/Data as of [A-Z][a-z]+ [0-9]{4}/);
  });

  it('draws the whole map as one viewpoint shows it', async () => {
    render(<DisputedBordersMap />);
    await ready();
    const map = screen.getByRole('img', { name: /disputed areas/i });
    fireEvent.change(viewpoint(), { target: { value: 'CN' } });
    expect(map.querySelectorAll('.db-area').length).toBeGreaterThan(50);
    fireEvent.change(screen.getByLabelText('Map style'), { target: { value: 'one' } });
    expect(map.querySelectorAll('.db-area')).toHaveLength(0);
    expect(map.querySelectorAll('.db-fill').length).toBeGreaterThan(50);
    expect(screen.getByText(/Drawn as China's viewpoint shows it/)).toHaveTextContent('Image downloads are off');
    expect(screen.getByRole('button', { name: 'SVG' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'PNG' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect((screen.getByLabelText('Map style') as HTMLSelectElement).value).toBe('disputes');
    expect(screen.getByRole('button', { name: 'PNG' })).toBeEnabled();
  }, 20_000);

  it('filters, says when nothing matches, and resets', async () => {
    render(<DisputedBordersMap />);
    await ready();
    fireEvent.input(search(), { target: { value: 'kashmir' } });
    expect(screen.getByText(/^\d+ of \d+ areas$/).textContent).not.toMatch(/^(\d+) of \1 /);
    fireEvent.input(search(), { target: { value: 'zzzz' } });
    expect(screen.getByText(/No area matches/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(search().value).toBe('');
    expect(screen.queryByText(/No area matches/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/only where this view differs/i)).toBeDisabled();
  }, 20_000);
});
