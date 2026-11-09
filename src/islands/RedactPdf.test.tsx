import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import RedactPdf from './RedactPdf';
import { tinyPng } from '../../test/tinyPng';
import type { PageContent, TextRun } from '../lib/tools/pdfTextExtract';

const run = (text: string, x: number, y: number): TextRun => ({ text, x, y, width: text.length * 6, size: 12, mono: false });
// Matches the sample document: an email on page 1 and again on page 2.
const TEXT: PageContent[] = [
  { width: 595, height: 842, runs: [run('Email: grace.hopper@example.com', 56, 699)] },
  { width: 595, height: 842, runs: [run('Contact grace.hopper@example.com to arrange access.', 56, 735)] },
];

const readPdfText = vi.fn();
vi.mock('./shared/pdfTextContent', () => ({ readPdfText: (...args: unknown[]) => readPdfText(...args) }));

// pdf.js can't run in jsdom: the viewer hook is replaced by a two-page fake document.
const renderRedacted = vi.fn();
vi.mock('./shared/usePdfThumbnails', () => ({
  usePdfThumbnails: (file: File | null) => ({
    thumbnailFor: () => undefined,
    hasFailed: () => false,
    unavailable: null,
    request: () => undefined,
    renderLarge: () => Promise.resolve(new Blob(['page'], { type: 'image/jpeg' })),
    document: () => (file ? Promise.resolve({ pageCount: 2, renderRedacted }) : Promise.reject(new Error('no PDF is open'))),
  }),
}));

beforeEach(() => {
  readPdfText.mockReset();
  readPdfText.mockResolvedValue(TEXT);
  renderRedacted.mockReset();
  renderRedacted.mockImplementation(async () => ({ blob: { type: 'image/png', arrayBuffer: async () => tinyPng().buffer } as unknown as Blob, widthPt: 595, heightPt: 842, capped: false }));
  let next = 0;
  URL.createObjectURL = vi.fn(() => `blob:fake-${(next += 1)}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe('RedactPdf', () => {
  it('renders the controls and no share link', () => {
    render(<RedactPdf />);
    expect(screen.getByLabelText(/choose a pdf to redact/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /share/i })).toBeNull();
  });

  it('Load example opens the page and marks both email addresses', async () => {
    render(<RedactPdf />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await screen.findByTestId('rdt-work', {}, { timeout: 10_000 });
    expect(await screen.findByTestId('rdt-note')).toHaveTextContent(/Added 2 boxes on 2 pages/);
    expect(screen.getByTestId('rdt-count')).toHaveTextContent('2 boxes on 2 pages');
    expect(screen.getByTestId('rdt-page')).toHaveTextContent('Page 1 of 2');
    expect(screen.getAllByTestId('rdt-box')).toHaveLength(1);
  });

  it('redacts and offers a download, flattening only pages with boxes', async () => {
    render(<RedactPdf />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await screen.findByTestId('rdt-note', {}, { timeout: 10_000 });

    // The re-read check sees no text, as it would on the real output.
    readPdfText.mockResolvedValue([{ runs: [] }, { runs: [] }]);
    fireEvent.click(screen.getByRole('button', { name: /redact and download/i }));
    const result = await screen.findByTestId('rdt-result', {}, { timeout: 10_000 });
    expect(result).toHaveTextContent(/Redacted 2 pages \(1, 2\)/);
    expect(result).toHaveTextContent(/now have no selectable text/);
    expect(screen.getByRole('button', { name: /download employee-record-redacted\.pdf/i })).toBeEnabled();
    expect(renderRedacted).toHaveBeenCalledTimes(2);
    expect(renderRedacted.mock.calls[0]?.[1]).toBe(150);
  });

  it('warns loudly if redacted pages still contain text', async () => {
    render(<RedactPdf />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await screen.findByTestId('rdt-note', {}, { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: /redact and download/i }));
    expect(await screen.findByText(/do not share this file/i, {}, { timeout: 10_000 })).toBeInTheDocument();
  });

  it('removes a box, and disables redaction when none remain', async () => {
    render(<RedactPdf />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await screen.findByTestId('rdt-note', {}, { timeout: 10_000 });
    fireEvent.click(screen.getByRole('button', { name: /clear this page/i }));
    expect(screen.queryAllByTestId('rdt-box')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /next page/i }));
    fireEvent.click(screen.getByRole('button', { name: /clear this page/i }));
    expect(screen.getByRole('button', { name: /redact and download/i })).toBeDisabled();
    expect(screen.getByTestId('rdt-count')).toHaveTextContent('No boxes yet.');
  });

  it('says so when a search finds nothing', async () => {
    render(<RedactPdf />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await screen.findByTestId('rdt-note', {}, { timeout: 10_000 });
    fireEvent.change(screen.getByLabelText('Look for'), { target: { value: 'text' } });
    fireEvent.input(await screen.findByLabelText('Text to find'), { target: { value: 'zzz-not-there' } });
    fireEvent.click(screen.getByRole('button', { name: /add boxes for matches/i }));
    await waitFor(() => expect(screen.getByTestId('rdt-note')).toHaveTextContent(/No matches found/));
  });

  it('tells you to draw by hand when the PDF has no text', async () => {
    readPdfText.mockResolvedValue([{ width: 595, height: 842, runs: [] }, { width: 595, height: 842, runs: [] }]);
    render(<RedactPdf />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(await screen.findByText(/no selectable text, so there is nothing to search/i, {}, { timeout: 10_000 })).toBeInTheDocument();
  });

  it('shows a readable error for a file that is not a PDF', async () => {
    render(<RedactPdf />);
    const dropzone = screen.getByText(/drag a file here/i).closest('.dropzone');
    if (!dropzone) throw new Error('dropzone not found');
    fireEvent.drop(dropzone, { dataTransfer: { files: [new File(['hello'], 'notes.txt', { type: 'text/plain' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/isn't a PDF/);
  });
});
