import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import OpenApiViewer from './OpenApiViewer';

const input = () => screen.getByLabelText(/openapi \/ swagger document/i) as HTMLTextAreaElement;
const ops = () => Array.from(document.querySelectorAll<HTMLDetailsElement>('details.oa-op:not(.oa-op--schema)'));
const loadExample = async () => {
  fireEvent.click(screen.getByRole('button', { name: /load example/i }));
  await screen.findByRole('region', { name: /api overview/i });
};

describe('<OpenApiViewer />', () => {
  it('starts empty with no overview', () => {
    render(<OpenApiViewer />);

    expect(input()).toHaveValue('');
    expect(screen.queryByRole('region', { name: /api overview/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('renders the overview, endpoints and schemas for the example', async () => {
    render(<OpenApiViewer />);

    await loadExample();

    const overview = screen.getByRole('region', { name: /api overview/i });
    expect(within(overview).getByText('Pet Store')).toBeInTheDocument();
    expect(within(overview).getByText('OpenAPI 3.0.3')).toBeInTheDocument();
    expect(within(overview).getByText(/2 endpoints · 1 schema/)).toBeInTheDocument();
    expect(within(overview).getByText('https://api.example.com/v1')).toBeInTheDocument();

    expect(ops().map((d) => d.querySelector('.oa-method')!.textContent)).toEqual(['GET', 'POST']);
    expect(screen.getByRole('region', { name: /schemas/i })).toBeInTheDocument();
  });

  it('shows parameters, request body and responses inside an endpoint', async () => {
    render(<OpenApiViewer />);
    await loadExample();

    const [get, post] = ops();
    expect(within(get!).getByRole('columnheader', { name: /name/i })).toBeInTheDocument();
    expect(within(get!).getByText('limit')).toBeInTheDocument();
    expect(within(get!).getByText(/maximum number of pets to return/i)).toBeInTheDocument();
    expect(within(get!).getByText('200')).toBeInTheDocument();
    expect(within(get!).getByText(/array of Pet/)).toBeInTheDocument();

    expect(within(post!).getByText(/request body/i)).toBeInTheDocument();
    expect(within(post!).getByText('201')).toBeInTheDocument();
  });

  it('resolves schema properties with required markers and enum values', async () => {
    render(<OpenApiViewer />);
    await loadExample();

    const schemas = screen.getByRole('region', { name: /schemas/i });
    expect(within(schemas).getByText('status')).toBeInTheDocument();
    expect(within(schemas).getByText('available')).toBeInTheDocument();
    expect(within(schemas).getAllByText('required').length).toBe(2);
  });

  it('filters endpoints as you search and says when nothing matches', async () => {
    render(<OpenApiViewer />);
    await loadExample();

    fireEvent.input(screen.getByLabelText(/search endpoints/i), { target: { value: 'create' } });
    expect(ops()).toHaveLength(1);
    expect(screen.getByText('1 of 2 endpoints')).toBeInTheDocument();

    fireEvent.input(screen.getByLabelText(/search endpoints/i), { target: { value: 'zzz' } });
    expect(screen.getByText(/no endpoints match your search/i)).toBeInTheDocument();
  });

  it('expands and collapses every endpoint', async () => {
    render(<OpenApiViewer />);
    await loadExample();
    expect(ops().every((d) => !d.open)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /expand all/i }));
    expect(ops().every((d) => d.open)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /collapse all/i }));
    expect(ops().every((d) => !d.open)).toBe(true);
  });

  it('shows a visible, readable error for a document that is not OpenAPI', async () => {
    render(<OpenApiViewer />);

    fireEvent.input(input(), { target: { value: '{"hello":"world"}' } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/no top-level "openapi"/i);
    expect(input()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('region', { name: /api overview/i })).not.toBeInTheDocument();
  });

  it('shows a visible error for broken JSON', async () => {
    render(<OpenApiViewer />);

    fireEvent.input(input(), { target: { value: '{"openapi": ' } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/not valid json/i);
  });

  it('surfaces document problems as warnings while still showing the rest', async () => {
    render(<OpenApiViewer />);

    fireEvent.input(input(), {
      target: {
        value: JSON.stringify({
          openapi: '3.0.0',
          info: { title: 'Dup', version: '1' },
          paths: {
            '/a': { get: { operationId: 'x', responses: { '200': { description: 'ok' } } } },
            '/b': { get: { operationId: 'x', responses: { '200': { description: 'ok' } } } },
          },
        }),
      },
    });

    expect(await screen.findByText(/operationId "x" is used by both/i)).toBeInTheDocument();
    expect(ops()).toHaveLength(2);
  });

  it('clears the document', async () => {
    render(<OpenApiViewer />);
    await loadExample();

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(input()).toHaveValue('');
    expect(screen.queryByRole('region', { name: /api overview/i })).not.toBeInTheDocument();
  });
});
