import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import GraphvizRenderer from './GraphvizRenderer';
import { GRAPHVIZ_EXAMPLES } from '../lib/tools/graphviz';

// The real build is a WebAssembly module jsdom cannot meaningfully run (and the layout itself
// is covered by the e2e test); a source containing "BREAK" simulates a Graphviz syntax error.
const { renderMock } = vi.hoisted(() => ({
  renderMock: vi.fn((input: string, options: { format: string; engine: string }) =>
    input.includes('BREAK')
      ? { status: 'failure' as const, output: undefined, errors: [{ message: 'syntax error in line 1 near BREAK' }] }
      : {
          status: 'success' as const,
          output: `<svg viewBox="0 0 120 80" data-engine="${options.engine}"><text>graph</text></svg>`,
          errors: [],
        }
  ),
}));
vi.mock('@viz-js/viz', () => ({ instance: async () => ({ render: renderMock }) }));

const input = () => document.getElementById('graphviz-input') as HTMLTextAreaElement;

describe('<GraphvizRenderer />', () => {
  beforeEach(() => {
    renderMock.mockClear();
  });

  it('starts empty with a placeholder and disabled export controls', () => {
    render(<GraphvizRenderer />);

    expect(input()).toHaveValue('');
    expect(screen.getByText(/load an example, or write dot source/i)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /rendered graph preview/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download svg/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('renders typed DOT as an SVG graph', async () => {
    render(<GraphvizRenderer />);

    fireEvent.input(input(), { target: { value: 'digraph { a -> b }' } });

    const graph = await screen.findByRole('img', { name: /rendered graph preview/i });
    expect(graph.innerHTML).toContain('<text>graph</text>');
  });

  it('shows Graphviz’s own message for invalid DOT instead of a blank preview', async () => {
    render(<GraphvizRenderer />);

    fireEvent.input(input(), { target: { value: 'BREAK' } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/syntax error in line 1/i);
    expect(screen.queryByRole('img', { name: /rendered graph preview/i })).not.toBeInTheDocument();
  });

  it('Load example fills the editor and renders it', async () => {
    render(<GraphvizRenderer />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(input().value).toBe(GRAPHVIZ_EXAMPLES[0]!.code);
    await screen.findByRole('img', { name: /rendered graph preview/i });
  });

  it('switching the layout engine re-renders with that engine', async () => {
    render(<GraphvizRenderer />);
    fireEvent.input(input(), { target: { value: 'graph { a -- b }' } });
    await screen.findByRole('img', { name: /rendered graph preview/i });

    fireEvent.change(screen.getByLabelText(/layout engine/i), { target: { value: 'circo' } });

    await vi.waitFor(() => expect(renderMock).toHaveBeenLastCalledWith('graph { a -- b }', { format: 'svg', engine: 'circo' }));
  });

  it('an example picked from the list also applies its recommended engine', async () => {
    render(<GraphvizRenderer />);

    fireEvent.change(screen.getByLabelText(/choose an example graph/i), { target: { value: 'network' } });

    await vi.waitFor(() => expect(renderMock).toHaveBeenLastCalledWith(expect.stringContaining('graph net'), { format: 'svg', engine: 'neato' }));
    expect(screen.getByLabelText(/layout engine/i)).toHaveValue('neato');
  });

  it('Clear empties the editor and removes the graph', async () => {
    render(<GraphvizRenderer />);
    fireEvent.input(input(), { target: { value: 'digraph { a }' } });
    await screen.findByRole('img', { name: /rendered graph preview/i });

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(input()).toHaveValue('');
    await vi.waitFor(() => expect(screen.queryByRole('img', { name: /rendered graph preview/i })).not.toBeInTheDocument());
  });

  it('offers a share link, copy SVG and a .dot download', async () => {
    render(<GraphvizRenderer />);
    fireEvent.input(input(), { target: { value: 'digraph { a }' } });
    await screen.findByRole('img', { name: /rendered graph preview/i });

    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy svg/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /download \.dot/i })).toBeEnabled();
  });

  it('zoom controls change the zoom level and Reset restores it', async () => {
    render(<GraphvizRenderer />);
    fireEvent.input(input(), { target: { value: 'digraph { a }' } });
    await screen.findByRole('img', { name: /rendered graph preview/i });

    fireEvent.click(screen.getByRole('button', { name: /zoom in/i }));
    expect(screen.getByText('125%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^reset$/i }));
    expect(screen.getByText('100%')).toBeInTheDocument();
  });
});
