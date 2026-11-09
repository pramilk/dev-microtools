import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import PdfMetadata from './PdfMetadata';

// jsdom has no Worker; the fake runs the real request handler, so the real pdf-lib code runs.
vi.mock('../workers/pdfMetadata.worker?worker', async () => {
  const { createFakeWorkerClass } = await import('../../test/fakeWorker');
  const { handlePdfMetadataRequest } = await import('../workers/pdfMetadata.worker');
  return { default: createFakeWorkerClass(handlePdfMetadataRequest) };
});

beforeEach(() => {
  let next = 0;
  URL.createObjectURL = vi.fn(() => `blob:fake-${(next += 1)}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

const loadExample = async () => {
  fireEvent.click(screen.getByRole('button', { name: /load example/i }));
  await screen.findByTestId('pmd-form', {}, { timeout: 10_000 });
};

describe('PdfMetadata', () => {
  it('renders the controls and no share link', () => {
    render(<PdfMetadata />);
    expect(screen.getByLabelText(/choose a pdf to inspect/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /share/i })).toBeNull();
  });

  it('shows the example file’s fields, custom properties and XMP', async () => {
    render(<PdfMetadata />);
    await loadExample();
    expect(screen.getByLabelText('Author')).toHaveValue('Ada Lovelace');
    expect(screen.getByLabelText('Producer')).toHaveValue('Acme PDF Writer 4.2');
    expect(screen.getByLabelText('Created')).toHaveValue('2026-07-14T09:30');
    expect(screen.getByText(/Company, SourceModified/)).toBeInTheDocument();
    expect(screen.getByText(/XMP packet \(/)).toBeInTheDocument();
  });

  it('saves only after an edit, then downloads and confirms', async () => {
    render(<PdfMetadata />);
    await loadExample();
    const save = screen.getByRole('button', { name: /save edited pdf/i });
    expect(save).toBeDisabled();

    fireEvent.input(screen.getByLabelText('Author'), { target: { value: '' } });
    expect(screen.getByText(/1 field changed/)).toBeInTheDocument();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(save);
    expect(await screen.findByTestId('pmd-saved')).toHaveTextContent(/Saved 1 changed field.*sample-report-edited\.pdf/);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('removes all metadata and says what was removed', async () => {
    render(<PdfMetadata />);
    await loadExample();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: /remove all metadata/i }));
    const saved = await screen.findByTestId('pmd-saved');
    expect(saved).toHaveTextContent(/and the XMP packet/);
    expect(saved).toHaveTextContent(/sample-report-clean\.pdf/);
  });

  it('shows a visible error for a file that is not a PDF', async () => {
    render(<PdfMetadata />);
    const dropzone = screen.getByText(/drag a file here/i).closest('.dropzone');
    if (!dropzone) throw new Error('dropzone not found');
    fireEvent.drop(dropzone, { dataTransfer: { files: [new File(['hello'], 'a.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/PDF header/);
  });

  it('Clear removes the form', async () => {
    render(<PdfMetadata />);
    await loadExample();
    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    await waitFor(() => expect(screen.queryByTestId('pmd-form')).toBeNull());
  });
});
