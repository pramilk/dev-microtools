import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import GraphqlTool from './GraphqlTool';

const input = () => screen.getByLabelText(/graphql input/i) as HTMLTextAreaElement;
const output = () => within(document.querySelector<HTMLElement>('.output')!);
const mode = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('<GraphqlTool />', () => {
  it('starts empty with a placeholder', () => {
    render(<GraphqlTool />);

    expect(input()).toHaveValue('');
    expect(document.querySelector('.output--empty')).toBeInTheDocument();
  });

  it('formats typed GraphQL', async () => {
    render(<GraphqlTool />);

    fireEvent.input(input(), { target: { value: '{user(id:1){id name}}' } });

    expect(await output().findByText(/user\(id: 1\)/)).toBeInTheDocument();
  });

  it('minifies in Minify mode', async () => {
    render(<GraphqlTool />);
    mode(/^minify$/i);

    fireEvent.input(input(), { target: { value: 'query Q {\n  a,\n  b\n}' } });

    expect(await output().findByText('query Q{a b}')).toBeInTheDocument();
  });

  it('shows a visible, readable error for invalid GraphQL', async () => {
    render(<GraphqlTool />);

    fireEvent.input(input(), { target: { value: '{ user { id }' } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/could not format this graphql.*line 1/i);
    expect(document.querySelector('.output--empty')).toBeInTheDocument();
  });

  it('warns when formatting drops comments', async () => {
    render(<GraphqlTool />);

    fireEvent.input(input(), { target: { value: '# note\n{ a }' } });

    expect(await screen.findByText(/comments .* were removed/i)).toBeInTheDocument();
  });

  it('validates a query against a pasted schema', async () => {
    render(<GraphqlTool />);
    mode(/^validate$/i);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(await screen.findByText(/document is valid/i)).toBeInTheDocument();

    fireEvent.input(input(), { target: { value: '{ user(id: 1) { nope } }' } });

    expect(await screen.findByText(/cannot query field "nope"/i)).toBeInTheDocument();
    expect(screen.getByText(/document is not valid/i)).toBeInTheDocument();
  });

  it('loads the example and clears it', async () => {
    render(<GraphqlTool />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(input().value).toContain('GetUser');
    await output().findByText(/query GetUser/);

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(input()).toHaveValue('');
    expect(document.querySelector('.output--empty')).toBeInTheDocument();
  });
});
