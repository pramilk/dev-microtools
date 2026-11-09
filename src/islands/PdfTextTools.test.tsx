import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import PdfToWord from './PdfToWord';
import PdfToMarkdown from './PdfToMarkdown';
import PdfToText from './PdfToText';
import type { PageContent, TextRun } from '../lib/tools/pdfTextExtract';

// pdf.js needs a real browser; the adapter is replaced by a function returning fixed pages, so
// everything else (hook, block building, Markdown, DOCX, UI) runs for real.
const run = (text: string, y: number, size = 11, x = 56): TextRun => ({ text, x, y, width: text.length * 5.5, size, mono: false });
const SAMPLE_PAGES: PageContent[] = [
  { runs: [run('Report Title', 760, 26), run('This is the body text of the sample report.', 700), run('• first point', 660, 11, 72), run('• second point', 644, 11, 72)] },
  { runs: [] },
];
const readPdfText = vi.fn();
vi.mock('./shared/pdfTextContent', () => ({ readPdfText: (...args: unknown[]) => readPdfText(...args) }));

const pdf = (name = 'report.pdf') => new File([new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n')], name, { type: 'application/pdf' });

function drop(file: File) {
  const dropzone = screen.getByText(/drag a file here/i).closest('.dropzone');
  if (!dropzone) throw new Error('dropzone not found');
  fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });
}

beforeEach(() => {
  readPdfText.mockReset();
  readPdfText.mockResolvedValue(SAMPLE_PAGES);
  let next = 0;
  URL.createObjectURL = vi.fn(() => `blob:fake-${(next += 1)}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe('PdfToWord', () => {
  it('renders controls, with Clear disabled and no share link', () => {
    render(<PdfToWord />);
    expect(screen.getByLabelText(/choose a pdf to convert to word/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /load example/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /share/i })).toBeNull();
  });

  it('summarises the structure it found and downloads a .docx', async () => {
    render(<PdfToWord />);
    drop(pdf('contract.pdf'));
    const download = await screen.findByRole('button', { name: /download contract\.docx/i });
    expect(screen.getByTestId('p2w-result')).toHaveTextContent(/2 pages read · 1 heading, 1 paragraph, 1 list/);
    expect(screen.getByText(/1 page \(2\) had no selectable text/i)).toBeInTheDocument();

    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(download);
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  });

  it('points a scanned PDF at the OCR tool instead of producing an empty file', async () => {
    readPdfText.mockResolvedValue([{ runs: [] }]);
    render(<PdfToWord />);
    drop(pdf());
    expect(await screen.findByText(/no selectable text/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /pdf to text \(ocr\)/i })).toHaveAttribute('href', '/pdf-to-text/');
    expect(screen.queryByRole('button', { name: /download/i })).toBeNull();
  });

  it('shows a readable error for a password-protected file, and Clear resets it', async () => {
    readPdfText.mockRejectedValue(Object.assign(new Error('No password given'), { name: 'PasswordException' }));
    render(<PdfToWord />);
    drop(pdf());
    expect(await screen.findByRole('alert')).toHaveTextContent(/Unlock PDF/);
    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('rejects a file that is not a PDF', async () => {
    render(<PdfToWord />);
    drop(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/isn't a PDF/);
  });

  it('rejects a .pdf that lacks the PDF header', async () => {
    render(<PdfToWord />);
    drop(new File(['not really a pdf'], 'fake.pdf', { type: 'application/pdf' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t be read as a PDF/);
  });

  it('Load example generates a PDF and converts it', async () => {
    render(<PdfToWord />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(await screen.findByRole('button', { name: /download sample-layout\.docx/i }, { timeout: 10_000 })).toBeInTheDocument();
  });
});

describe('PdfToMarkdown', () => {
  it('renders the Markdown, token estimate and a download', async () => {
    render(<PdfToMarkdown />);
    drop(pdf('paper.pdf'));
    const pane = await screen.findByText(/# Report Title/);
    expect(pane.textContent).toContain('This is the body text of the sample report.');
    expect(pane.textContent).toContain('- first point');
    expect(screen.getByTestId('p2m-stats')).toHaveTextContent(/2 pages · .* characters · about \d+ tokens/);
    expect(screen.getByRole('link', { name: /count tokens per model/i })).toHaveAttribute('href', '/llm-token-counter/');
    expect(screen.getByRole('button', { name: /^copy/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download/i })).toBeEnabled();
  });

  it('explains a scanned PDF', async () => {
    readPdfText.mockResolvedValue([{ runs: [] }]);
    render(<PdfToMarkdown />);
    drop(pdf());
    expect(await screen.findByText(/no selectable text/i)).toBeInTheDocument();
  });

  it('shows an error when reading fails, never a stack trace', async () => {
    readPdfText.mockRejectedValue(new Error('boom'));
    render(<PdfToMarkdown />);
    drop(pdf());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/couldn’t be read as a PDF/);
    expect(alert.textContent).not.toMatch(/\bat \w+\s*\(/);
  });
});

describe('PdfToText', () => {
  it('shows the stored text with page separators and offers OCR for the empty page', async () => {
    render(<PdfToText />);
    drop(pdf('scan.pdf'));
    expect(await screen.findByText(/--- Page 1 ---/)).toBeInTheDocument();
    expect(screen.getByText(/1 page has no selectable text/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /run ocr on 1 page/i })).toBeEnabled();
  });

  it('removes page separators on request', async () => {
    render(<PdfToText />);
    drop(pdf());
    await screen.findByText(/--- Page 1 ---/);
    fireEvent.click(screen.getByLabelText(/page separators/i));
    expect(screen.queryByText(/--- Page 1 ---/)).toBeNull();
  });

  it('does not offer OCR when every page already has text', async () => {
    readPdfText.mockResolvedValue([SAMPLE_PAGES[0]]);
    render(<PdfToText />);
    drop(pdf());
    await screen.findByText(/Report Title/);
    expect(screen.queryByRole('button', { name: /run ocr/i })).toBeNull();
    fireEvent.click(screen.getByLabelText(/read every page with ocr/i));
    expect(screen.getByRole('button', { name: /run ocr on 1 page/i })).toBeInTheDocument();
  });
});
