import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/preact';
import OgImageGenerator from './OgImageGenerator';
import { OG_EXAMPLE } from '../lib/tools/ogImage';

const title = () => document.getElementById('og-title') as HTMLTextAreaElement;
const preview = () => screen.queryByRole('img', { name: /rendered social card preview/i });

describe('<OgImageGenerator />', () => {
  it('starts empty: a prompt instead of a card, and the export controls disabled', () => {
    render(<OgImageGenerator />);

    expect(title()).toHaveValue('');
    expect(screen.getByText(/enter a title to see your card/i)).toBeInTheDocument();
    expect(preview()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download png/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /download svg/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /copy meta tags/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('typing a title draws the card', () => {
    render(<OgImageGenerator />);

    fireEvent.input(title(), { target: { value: 'Hello card' } });

    expect(preview()!.innerHTML).toContain('Hello card');
    expect(screen.getByRole('button', { name: /download png/i })).toBeEnabled();
  });

  it('Load example fills every field and draws the full card', () => {
    render(<OgImageGenerator />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(title()).toHaveValue(OG_EXAMPLE.title);
    expect(screen.getByLabelText(/^badge$/i)).toHaveValue(OG_EXAMPLE.badge);
    expect(screen.getByLabelText(/brand \/ site name/i)).toHaveValue(OG_EXAMPLE.brand);
    const svg = preview()!.innerHTML;
    expect(svg).toContain('Engineering');
    expect(svg).toContain('acme.dev/blog');
  });

  it('changing the size preset changes the card dimensions', () => {
    render(<OgImageGenerator />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(preview()!.innerHTML).toContain('viewBox="0 0 1200 630"');

    fireEvent.change(screen.getByLabelText(/^size$/i), { target: { value: 'square' } });

    expect(preview()!.innerHTML).toContain('viewBox="0 0 1080 1080"');
    expect(screen.getByText('1080×1080')).toBeInTheDocument();
  });

  it('changing the colour theme changes the card colours', () => {
    render(<OgImageGenerator />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(preview()!.innerHTML).toContain('#0f172a');

    fireEvent.change(screen.getByLabelText(/^colours$/i), { target: { value: 'sand' } });

    expect(preview()!.innerHTML).toContain('#fef3c7');
  });

  it('shows a visible warning, not a silent clip, when the text had to be shortened', () => {
    render(<OgImageGenerator />);

    // Six wide 28-character words fit one per line, which is more lines than a title may have.
    fireEvent.input(title(), { target: { value: Array.from({ length: 6 }, () => 'W'.repeat(28)).join(' ') } });

    expect(screen.getByText(/too long to fit and was shortened/i)).toBeInTheDocument();
  });

  it('never injects markup from the title into the page', () => {
    render(<OgImageGenerator />);

    fireEvent.input(title(), { target: { value: '<img src=x onerror=alert(1)>' } });

    expect(preview()!.querySelector('img')).toBeNull();
    expect(preview()!.innerHTML).toContain('&lt;img');
  });

  it('offers the meta tags for the current card', () => {
    render(<OgImageGenerator />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    expect(screen.getByRole('button', { name: /copy meta tags/i })).toBeEnabled();
    expect(screen.getByText(/placeholder image url/i)).toBeInTheDocument();
  });

  it('Clear resets every field and removes the card', () => {
    render(<OgImageGenerator />);
    fireEvent.click(screen.getByRole('button', { name: /load example/i }));

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));

    expect(title()).toHaveValue('');
    expect(preview()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });
});
