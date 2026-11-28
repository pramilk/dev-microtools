import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import PassportPhotoMaker from './PassportPhotoMaker';
import { detectFaces } from './shared/faceLandmarks';

// jsdom has no canvas and the face model needs WebAssembly, so both are stood in for.
vi.mock('./shared/faceLandmarks', () => ({ detectFaces: vi.fn() }));
vi.mock('./shared/photoCanvas', () => {
  const canvas = () => ({ width: 1000, height: 1000, getContext: () => null });
  return {
    loadPhoto: vi.fn(async () => canvas()),
    renderPhoto: vi.fn((_s: unknown, _f: unknown, width: number, height: number) => ({ width, height, getContext: () => null })),
    readPixels: vi.fn((c: { width: number; height: number }) => new Uint8ClampedArray(c.width * c.height * 4).fill(220)),
    replaceBackground: vi.fn(async () => canvas()),
    encodeJpeg: vi.fn(async () => new Blob([new Uint8Array(20_000)], { type: 'image/jpeg' })),
    renderSheet: vi.fn(() => canvas()),
  };
});

const FACE = { eyes: [{ x: 450, y: 450 }, { x: 550, y: 450 }] as [{ x: number; y: number }, { x: number; y: number }], chin: { x: 500, y: 590 }, yaw: 0, pitch: 0, blink: 0, lookAway: 0, mouthOpen: 0, smile: 0 };
const photo = () => new File(['x'], 'me.jpg', { type: 'image/jpeg' });
const upload = (file: File) => fireEvent.change(screen.getByLabelText('Choose a photo of your face'), { target: { files: [file] } });
const spec = () => screen.getByRole('region', { name: 'Photo requirements' });

describe('<PassportPhotoMaker />', () => {
  beforeEach(() => {
    vi.mocked(detectFaces).mockResolvedValue({ count: 1, face: FACE });
  });

  it('shows each country’s rules with source links', () => {
    render(<PassportPhotoMaker />);
    expect(spec()).toHaveTextContent('51 × 51 mm');
    fireEvent.change(screen.getByLabelText('Country and document'), { target: { value: 'uk-passport' } });
    expect(spec()).toHaveTextContent('35 × 45 mm');
    expect(spec()).toHaveTextContent('unaltered by computer software');
    expect(screen.getByRole('link', { name: 'GOV.UK: printed photo requirements' })).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.change(screen.getByLabelText('Country and document'), { target: { value: 'cn-visa' } });
    expect(spec()).toHaveTextContent('No official page was found');
    fireEvent.change(screen.getByLabelText('Country and document'), { target: { value: 'custom' } });
    expect(spec()).toHaveTextContent('35 × 45 mm');
  });

  it('checks a photo, warns about changing the background and clears', async () => {
    render(<PassportPhotoMaker />);
    upload(photo());
    const checks = await screen.findByRole('region', { name: 'Photo checks' });
    expect(checks).toHaveTextContent('Eyes open');
    expect(screen.getByRole('button', { name: /copy report/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /sheet of \d/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Background'), { target: { value: 'white' } });
    expect(screen.getByRole('note')).toHaveTextContent('This authority forbids it');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'Photo checks' })).not.toBeInTheDocument();
  });

  it('reports a smaller file than the minimum when saving the digital copy', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    render(<PassportPhotoMaker />);
    upload(photo());
    fireEvent.click(await screen.findByRole('button', { name: 'Download digital copy' }));
    await waitFor(() => expect(screen.getByText(/Saved 1200 × 1200 px/)).toHaveTextContent('under 54 KB'));
  });

  it('shows errors for a wrong file, no face and a failed model', async () => {
    render(<PassportPhotoMaker />);
    upload(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/doesn't look like an image/);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    vi.mocked(detectFaces).mockResolvedValueOnce({ count: 0, face: null });
    upload(photo());
    expect(await screen.findByText(/No face was found/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    vi.mocked(detectFaces).mockRejectedValueOnce(new Error('model failed to load'));
    upload(photo());
    expect(await screen.findByRole('alert')).toHaveTextContent('model failed to load');
  });
});
