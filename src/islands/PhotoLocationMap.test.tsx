import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import PhotoLocationMap from './PhotoLocationMap';
import { geotaggedJpeg } from '../lib/tools/photoFixtures';

const fileOf = (name: string, bytes: Uint8Array<ArrayBuffer>, type = 'image/jpeg') => new File([bytes], name, { type });

/** Picks files through the hidden "Photos" input, as the Choose photos button would. */
const pick = (files: File[]) => {
  const input = screen.getByLabelText('Photos', { selector: 'input' });
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  fireEvent.change(input);
};

describe('<PhotoLocationMap />', () => {
  it('reads the location of each photo, shows it on the map and lists the ones without', async () => {
    render(<PhotoLocationMap />);
    pick([
      fileOf('eiffel.jpg', geotaggedJpeg(48.8584, 2.2945, '2024:05:02 10:00:00')),
      fileOf('bigben.jpg', geotaggedJpeg(51.5007, -0.1246, '2024:05:01 09:00:00')),
      fileOf('scan.png', Uint8Array.from([0x89, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 73, 69, 78, 68, 0, 0, 0, 0]), 'image/png'),
      fileOf('notes.txt', new TextEncoder().encode('hello'), 'text/plain'),
    ]);

    expect(await screen.findByText(/of 3 photos have a location/, undefined, { timeout: 5000 })).toHaveTextContent('2 of 3 photos have a location');
    expect(screen.getByText('1 other files skipped')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Map of 2 photo locations' })).toBeInTheDocument();
    // The list is in time order: Big Ben (1 May) before the Eiffel Tower (2 May).
    const rows = within(screen.getByRole('region', { name: 'Photos with a location' })).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('bigben.jpg');
    expect(rows[2]).toHaveTextContent('eiffel.jpg');
    expect(screen.getByText(/1 photo without a location/)).toBeInTheDocument();
    expect(screen.getByText(/No EXIF metadata/)).toBeInTheDocument();
  });

  it("shows a photo's details when it is chosen from the list, and steps through them", async () => {
    render(<PhotoLocationMap />);
    pick([fileOf('a.jpg', geotaggedJpeg(48.8584, 2.2945, '2024:05:02 10:00:00')), fileOf('b.jpg', geotaggedJpeg(51.5007, -0.1246, '2024:05:01 09:00:00'))]);
    fireEvent.click(await screen.findByRole('button', { name: 'b.jpg' }, { timeout: 5000 }));
    const card = screen.getByRole('region', { name: 'Selected photo' });
    expect(card).toHaveTextContent('1 May 2024, 09:00');
    expect(card).toHaveTextContent('51.500700, -0.124600');
    expect(card).toHaveTextContent('51°30′02.5″N 0°07′28.6″W');
    fireEvent.click(within(card).getByRole('button', { name: /next/i }));
    expect(screen.getByRole('region', { name: 'Selected photo' })).toHaveTextContent('a.jpg');
  });

  it('exports the locations in the chosen format', async () => {
    render(<PhotoLocationMap />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(screen.getByLabelText('Summary')).toHaveTextContent('9 of 10 photos have a location');
    expect(screen.getByRole('button', { name: 'Copy GeoJSON' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'GPX' }));
    expect(screen.getByRole('button', { name: 'Copy GPX' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Download GPX' })).toBeEnabled();
  });

  it('explains when the chosen files contain no photos, and Clear resets', async () => {
    render(<PhotoLocationMap />);
    pick([fileOf('notes.txt', new TextEncoder().encode('hello'), 'text/plain')]);
    expect(await screen.findByRole('alert')).toHaveTextContent(/None of the 1 files is a photo/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('has no share link, because the input is private files', () => {
    render(<PhotoLocationMap />);
    expect(screen.queryByRole('button', { name: /copy link/i })).not.toBeInTheDocument();
  });
});
