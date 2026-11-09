import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import ToonTool from './ToonTool';

const input = () => screen.getByLabelText(/(json|toon) input/i) as HTMLTextAreaElement;
const output = () => within(document.querySelector<HTMLElement>('.output')!);

describe('<ToonTool />', () => {
  it('starts empty with a placeholder', () => {
    render(<ToonTool />);

    expect(input()).toHaveValue('');
    expect(document.querySelector('.output--empty')).toBeInTheDocument();
  });

  it('converts typed JSON to TOON', async () => {
    render(<ToonTool />);

    fireEvent.input(input(), { target: { value: '{"users":[{"id":1,"n":"a"},{"id":2,"n":"b"}]}' } });

    expect(await output().findByText(/users\[2\]\{id,n\}:/)).toBeInTheDocument();
  });

  it('shows a token comparison for the result', async () => {
    render(<ToonTool />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(await screen.findByLabelText(/size comparison/i)).toHaveTextContent(/saving/i);
  });

  it('re-encodes when the delimiter changes', async () => {
    render(<ToonTool />);
    fireEvent.input(input(), { target: { value: '{"a":[1,2]}' } });
    await output().findByText(/a\[2\]: 1,2/);

    fireEvent.change(screen.getByLabelText(/array delimiter/i), { target: { value: '|' } });

    expect(await output().findByText(/a\[2\|\]: 1\|2/)).toBeInTheDocument();
  });

  it('shows a visible, readable error for invalid JSON', async () => {
    render(<ToonTool />);

    fireEvent.input(input(), { target: { value: '{"a":' } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/not valid json/i);
    expect(document.querySelector('.output--empty')).toBeInTheDocument();
  });

  it('converts TOON back to JSON and shows a readable error for bad TOON', async () => {
    render(<ToonTool />);
    fireEvent.click(screen.getByRole('button', { name: /toon → json/i }));

    fireEvent.input(input(), { target: { value: 'a: 1\nb[2]: x,y' } });
    expect(await output().findByText(/"b": \[/)).toBeInTheDocument();

    fireEvent.input(input(), { target: { value: 'items[3]: a,b' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not read this toon/i);
  });

  it('carries the result across when the direction is flipped', async () => {
    render(<ToonTool />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    await output().findByText(/users\[3\]/);

    fireEvent.click(screen.getByRole('button', { name: /toon → json/i }));

    expect(input().value).toContain('users[3]{id,name,role}:');
    expect(await output().findByText(/"name": "Alice"/)).toBeInTheDocument();
  });

  it('loads the example and clears it', async () => {
    render(<ToonTool />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(input().value).toContain('"Alice"');
    await output().findByText(/users\[3\]/);

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(input()).toHaveValue('');
    expect(document.querySelector('.output--empty')).toBeInTheDocument();
  });
});
