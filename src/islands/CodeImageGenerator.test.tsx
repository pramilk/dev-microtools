import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import CodeImageGenerator from './CodeImageGenerator';

const code = () => screen.getByLabelText(/^code$/i) as HTMLTextAreaElement;
const preview = () => document.querySelector<HTMLImageElement>('.cig-preview img');

describe('<CodeImageGenerator />', () => {
  it('starts empty with a placeholder and disabled exports', () => {
    render(<CodeImageGenerator />);

    expect(code()).toHaveValue('');
    expect(screen.getByText(/your image appears here/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download png/i })).toBeDisabled();
  });

  it('renders a preview image as code is typed', () => {
    render(<CodeImageGenerator />);

    fireEvent.input(code(), { target: { value: 'const a = 1;' } });

    expect(preview()).toBeInTheDocument();
    expect(decodeURIComponent(preview()!.src)).toContain('>const</tspan>');
    expect(screen.getByRole('button', { name: /download png/i })).toBeEnabled();
  });

  it('re-renders when the theme and line-number options change', () => {
    render(<CodeImageGenerator />);
    fireEvent.input(code(), { target: { value: 'a\nb' } });
    const before = preview()!.src;

    fireEvent.change(screen.getByLabelText(/^theme$/i), { target: { value: 'daylight' } });
    const afterTheme = preview()!.src;
    expect(afterTheme).not.toBe(before);

    fireEvent.click(screen.getByLabelText(/line numbers/i));
    expect(decodeURIComponent(preview()!.src)).toContain('text-anchor="end">2</text>');
  });

  it('shows the file name in the window bar', () => {
    render(<CodeImageGenerator />);
    fireEvent.input(code(), { target: { value: 'x' } });

    fireEvent.input(screen.getByLabelText(/file name/i), { target: { value: 'main.py' } });

    expect(decodeURIComponent(preview()!.src)).toContain('main.py');
  });

  it('shows a visible, readable error when the snippet is too wide', () => {
    render(<CodeImageGenerator />);

    fireEvent.input(code(), { target: { value: 'a'.repeat(250) } });

    expect(screen.getByRole('alert')).toHaveTextContent(/wrap or shorten long lines/i);
    expect(preview()).not.toBeInTheDocument();
    expect(code()).toHaveAttribute('aria-invalid', 'true');
  });

  it('loads the example and clears it', () => {
    render(<CodeImageGenerator />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(code().value).toContain('fetchUser');
    expect(preview()).toBeInTheDocument();
    expect((screen.getByLabelText(/file name/i) as HTMLInputElement).value).toBe('fetchUser.js');

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(code()).toHaveValue('');
    expect(preview()).not.toBeInTheDocument();
  });
});
