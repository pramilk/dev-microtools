import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';

const recognizeText = vi.fn();
const stopOcr = vi.fn(async () => undefined);
vi.mock('./shared/ocrEngine', () => ({
  recognizeText: (...args: unknown[]) => recognizeText(...args),
  stopOcr: () => stopOcr(),
}));

import ImageToText from './ImageToText';

const png = (name = 'scan.png') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
const choose = (file: File) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
const extractButton = () => screen.getByRole('button', { name: /extract text|reading/i });
const output = () => document.querySelector<HTMLElement>('.output')!;

beforeEach(() => {
  recognizeText.mockReset();
  stopOcr.mockClear();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe('<ImageToText />', () => {
  it('starts empty, with extraction disabled', () => {
    render(<ImageToText />);

    expect(extractButton()).toBeDisabled();
    expect(output()).toHaveClass('output--empty');
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('shows a preview of the chosen image and enables extraction', () => {
    render(<ImageToText />);

    choose(png());

    expect(screen.getByAltText(/the image to read/i)).toHaveAttribute('src', 'blob:preview');
    expect(extractButton()).toBeEnabled();
  });

  it('reads the text, tidies it, and shows word, character and confidence figures', async () => {
    recognizeText.mockImplementation(async (_file: File, onProgress: (p: { status: string; progress: number }) => void) => {
      onProgress({ status: 'recognizing text', progress: 0.5 });
      return { text: 'Hello  \r\n\r\n\r\n\r\nworld today\f', confidence: 93.2 };
    });
    render(<ImageToText />);
    choose(png());

    fireEvent.click(extractButton());

    await waitFor(() => expect(output().textContent).toBe('Hello\n\nworld today'));
    expect(screen.getByText(/3 words · 18 characters · 93% confidence/)).toBeInTheDocument();
    expect(screen.queryByText(/not confident/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download/i })).toBeEnabled();
    expect(recognizeText).toHaveBeenCalledTimes(1);
  });

  it('advises the visitor when confidence is low', async () => {
    recognizeText.mockResolvedValue({ text: 'x7# q', confidence: 22 });
    render(<ImageToText />);
    choose(png());

    fireEvent.click(extractButton());

    expect(await screen.findByText(/engine was not confident/i)).toBeInTheDocument();
  });

  it('says so when no text is found', async () => {
    recognizeText.mockResolvedValue({ text: ' \n ', confidence: 0 });
    render(<ImageToText />);
    choose(png());

    fireEvent.click(extractButton());

    expect(await screen.findByText(/no text was found in this image/i)).toBeInTheDocument();
  });

  it('shows a visible, readable error when the engine fails, and no result', async () => {
    recognizeText.mockRejectedValue(new Error('network error'));
    render(<ImageToText />);
    choose(png());

    fireEvent.click(extractButton());

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/could not read the text in this image: network error/i);
    expect(output()).toHaveClass('output--empty');
    expect(extractButton()).toBeEnabled();
  });

  it('rejects a file that is not an image, in plain words', () => {
    render(<ImageToText />);

    choose(new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' }));

    // The shared dropzone turns a non-image away first, in its own words.
    expect(screen.getByRole('alert')).toHaveTextContent(/look like an image/i);
    expect(screen.queryByAltText(/the image to read/i)).not.toBeInTheDocument();
    expect(extractButton()).toBeDisabled();
  });

  it('rejects an image that is too large, with advice', () => {
    render(<ImageToText />);
    const huge = png('huge.png');
    Object.defineProperty(huge, 'size', { value: 30 * 1024 * 1024 });

    choose(huge);

    expect(screen.getByRole('alert')).toHaveTextContent(/over the 25 MB limit.*resize or crop/i);
    expect(screen.queryByAltText(/the image to read/i)).not.toBeInTheDocument();
  });

  it('cancels a running read: stops the engine and ignores the late result', async () => {
    let finish: (value: { text: string; confidence: number }) => void = () => undefined;
    recognizeText.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<ImageToText />);
    choose(png());
    fireEvent.click(extractButton());
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    finish({ text: 'too late', confidence: 99 });

    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(stopOcr).toHaveBeenCalled();
    expect(output()).toHaveClass('output--empty');
  });

  it('accepts an image pasted from the clipboard', () => {
    render(<ImageToText />);
    const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', { value: { files: [png('pasted.png')] } });

    document.dispatchEvent(event);

    return waitFor(() => expect(screen.getByAltText(/the image to read/i)).toBeInTheDocument());
  });

  it('draws and loads the example image', async () => {
    const fake = { fillStyle: '', font: '', textBaseline: '', fillRect: vi.fn(), fillText: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => fake) as unknown as HTMLCanvasElement['getContext']);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(new Blob([new Uint8Array([1])], { type: 'image/png' })));
    render(<ImageToText />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    await waitFor(() => expect(screen.getByAltText(/the image to read/i)).toBeInTheDocument());
    expect(fake.fillText).toHaveBeenCalledWith('Invoice #1042', 40, 36);
    expect(screen.getByText('example.png')).toBeInTheDocument();
  });

  it('clears the image and the result', async () => {
    recognizeText.mockResolvedValue({ text: 'kept?', confidence: 90 });
    render(<ImageToText />);
    choose(png());
    fireEvent.click(extractButton());
    await waitFor(() => expect(output().textContent).toBe('kept?'));

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(screen.queryByAltText(/the image to read/i)).not.toBeInTheDocument();
    expect(output()).toHaveClass('output--empty');
  });
});
