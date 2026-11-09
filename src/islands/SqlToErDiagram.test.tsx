import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import SqlToErDiagram from './SqlToErDiagram';
import { SQL_ER_EXAMPLE } from '../lib/tools/sqlToEr';

// mermaid.render() measures text with getBBox(), which jsdom lacks (the real renderer is
// exercised by the e2e test). The mock records the Mermaid source it was given, which is the
// island's actual output.
const { renderMock, initializeMock } = vi.hoisted(() => ({
  renderMock: vi.fn(async (_id: string, code: string) => ({
    svg: `<svg viewBox="0 0 200 100"><text>${code.split('\n')[0]}</text></svg>`,
  })),
  initializeMock: vi.fn(),
}));
vi.mock('mermaid', () => ({ default: { initialize: initializeMock, render: renderMock } }));

const input = () => document.getElementById('sql-er-input') as HTMLTextAreaElement;

describe('<SqlToErDiagram />', () => {
  beforeEach(() => {
    renderMock.mockClear();
    initializeMock.mockClear();
  });

  it('starts empty with a placeholder and no diagram', () => {
    render(<SqlToErDiagram />);

    expect(input()).toHaveValue('');
    expect(screen.getByText(/load the example, or paste create table/i)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /rendered er diagram/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('Load example fills the schema, counts tables and relationships, and renders a diagram', async () => {
    render(<SqlToErDiagram />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(input().value).toBe(SQL_ER_EXAMPLE);
    expect(screen.getByText('5 tables, 5 relationships')).toBeInTheDocument();
    const diagram = await screen.findByRole('img', { name: /rendered er diagram/i });
    expect(diagram.innerHTML).toContain('erDiagram');
    expect(renderMock.mock.calls.at(-1)![1]).toContain('users ||--o{ posts : "author_id"');
  });

  it('shows a helpful error, never a blank pane, when the SQL has no tables', async () => {
    render(<SqlToErDiagram />);

    fireEvent.input(input(), { target: { value: 'SELECT * FROM users;' } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/no create table statements found/i);
    expect(screen.queryByRole('img', { name: /rendered er diagram/i })).not.toBeInTheDocument();
    expect(renderMock).not.toHaveBeenCalled();
  });

  it('warns about a foreign key to a table that was not pasted', async () => {
    render(<SqlToErDiagram />);

    fireEvent.input(input(), { target: { value: 'CREATE TABLE a (id INT, b_id INT REFERENCES b(id));' } });

    expect(await screen.findByText(/"b".*not in the pasted sql/i)).toBeInTheDocument();
  });

  it('shows the renderer’s error if Mermaid rejects the generated source', async () => {
    renderMock.mockRejectedValueOnce(new Error('Parse error on line 2'));
    render(<SqlToErDiagram />);

    fireEvent.input(input(), { target: { value: 'CREATE TABLE t (id INT);' } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/parse error on line 2/i);
  });

  it('the Columns option changes the generated Mermaid source', async () => {
    render(<SqlToErDiagram />);
    fireEvent.input(input(), { target: { value: 'CREATE TABLE t (id INT PRIMARY KEY, name TEXT);' } });
    await screen.findByRole('img', { name: /rendered er diagram/i });
    expect(renderMock.mock.calls.at(-1)![1]).toContain('text name');

    fireEvent.change(screen.getByLabelText(/columns shown/i), { target: { value: 'keys' } });

    await vi.waitFor(() => expect(renderMock.mock.calls.at(-1)![1]).not.toContain('text name'));
  });

  it('offers copy and download for the Mermaid source, and a share link', async () => {
    render(<SqlToErDiagram />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await screen.findByRole('img', { name: /rendered er diagram/i });

    expect(screen.getByRole('button', { name: /copy mermaid/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download \.mmd/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });

  it('Clear empties the input and the diagram', async () => {
    render(<SqlToErDiagram />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await screen.findByRole('img', { name: /rendered er diagram/i });

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(input()).toHaveValue('');
    await vi.waitFor(() => expect(screen.queryByRole('img', { name: /rendered er diagram/i })).not.toBeInTheDocument());
  });
});
