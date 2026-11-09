import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/preact';
import TableViewer from './TableViewer';

const paste = () => screen.getByLabelText(/paste csv/i) as HTMLTextAreaElement;
const table = () => within(screen.getByRole('table'));
const bodyRows = () => Array.from(document.querySelectorAll('tbody tr'));
const firstColumn = () => bodyRows().map((row) => row.querySelectorAll('td')[0]?.textContent);

const CSV = 'name,qty\nbanana,10\napple,9\ncherry,100';

describe('<TableViewer />', () => {
  it('starts empty with no table', () => {
    render(<TableViewer />);

    expect(paste()).toHaveValue('');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('renders pasted CSV as a table with a header row', () => {
    render(<TableViewer />);

    fireEvent.input(paste(), { target: { value: CSV } });

    expect(table().getByRole('columnheader', { name: /name/i })).toBeInTheDocument();
    expect(firstColumn()).toEqual(['banana', 'apple', 'cherry']);
    expect(screen.getByText(/2 columns · 3 rows/)).toBeInTheDocument();
  });

  it('names columns A, B when the first row is not a header', () => {
    render(<TableViewer />);
    fireEvent.input(paste(), { target: { value: CSV } });

    fireEvent.click(screen.getByLabelText(/first row is a header/i));

    expect(table().getByRole('columnheader', { name: /^A$/ })).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(4);
  });

  it('sorts a column numerically, then descending, then back to original order', () => {
    render(<TableViewer />);
    fireEvent.input(paste(), { target: { value: CSV } });
    const qty = () => screen.getByRole('button', { name: /^qty/i });

    fireEvent.click(qty());
    expect(bodyRows().map((r) => r.querySelectorAll('td')[1]?.textContent)).toEqual(['9', '10', '100']);

    fireEvent.click(qty());
    expect(bodyRows().map((r) => r.querySelectorAll('td')[1]?.textContent)).toEqual(['100', '10', '9']);
    expect(screen.getByRole('columnheader', { name: /qty/i })).toHaveAttribute('aria-sort', 'descending');

    fireEvent.click(qty());
    expect(firstColumn()).toEqual(['banana', 'apple', 'cherry']);
  });

  it('filters rows by search and says when nothing matches', () => {
    render(<TableViewer />);
    fireEvent.input(paste(), { target: { value: CSV } });

    fireEvent.input(screen.getByLabelText(/search rows/i), { target: { value: 'APP' } });
    expect(firstColumn()).toEqual(['apple']);
    expect(screen.getByText(/1 matching row of 3/)).toBeInTheDocument();

    fireEvent.input(screen.getByLabelText(/search rows/i), { target: { value: 'zzz' } });
    expect(screen.getByText(/no rows match your search/i)).toBeInTheDocument();
  });

  it('pages through the rows', () => {
    render(<TableViewer />);
    const text = 'n\n' + Array.from({ length: 60 }, (_, i) => String(i + 1)).join('\n');
    fireEvent.input(paste(), { target: { value: text } });
    fireEvent.change(screen.getByLabelText(/rows per page/i), { target: { value: '25' } });

    expect(bodyRows()).toHaveLength(25);
    expect(screen.getByText(/page 1 of 3/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    expect(firstColumn()[0]).toBe('26');
    expect(screen.getByRole('button', { name: /^previous$/i })).toBeEnabled();
  });

  it('re-parses with an explicit delimiter', () => {
    render(<TableViewer />);
    fireEvent.input(paste(), { target: { value: 'a;b\n1;2' } });
    expect(table().getByRole('columnheader', { name: /^a$/ })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^delimiter$/i), { target: { value: ',' } });

    expect(table().getByRole('columnheader', { name: /a;b/ })).toBeInTheDocument();
  });

  it('warns about an unclosed quote instead of failing silently', () => {
    render(<TableViewer />);

    fireEvent.input(paste(), { target: { value: 'a,b\n1,"oops\n2,3' } });

    expect(screen.getByText(/never closed/i)).toBeInTheDocument();
  });

  it('shows a visible error for an unusable file, with no table', async () => {
    render(<TableViewer />);
    const legacy = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3])], 'old.xls');

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [legacy] } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/older \.xls/i);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('reads a chosen CSV file', async () => {
    render(<TableViewer />);
    const csv = new File([CSV], 'fruit.csv', { type: 'text/csv' });

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [csv] } });

    await waitFor(() => expect(firstColumn()).toEqual(['banana', 'apple', 'cherry']));
    expect(screen.getByText('fruit.csv')).toBeInTheDocument();
    // A loaded file has no share link: its contents cannot go in a URL.
    expect(screen.queryByRole('button', { name: /share|link/i })).not.toBeInTheDocument();
  });

  it('loads the example and clears it', () => {
    render(<TableViewer />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(paste().value).toContain('Alice Johnson');
    expect(table().getByText('Austin, TX')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(paste()).toHaveValue('');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
