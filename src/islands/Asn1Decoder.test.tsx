import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/preact';
import Asn1Decoder from './Asn1Decoder';

const input = () => screen.getByLabelText(/pem, base64 or hex/i) as HTMLTextAreaElement;

const ED_PUB = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAT3nRCzHOScYLMy/Sxim2JMtOnz4YQtFA9FR9EFHBMhQ=
-----END PUBLIC KEY-----`;

describe('<Asn1Decoder />', () => {
  it('starts empty with nothing decoded', () => {
    render(<Asn1Decoder />);

    expect(input()).toHaveValue('');
    expect(screen.queryByRole('list', { name: /asn\.1 tree/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^clear$/i })).toBeDisabled();
  });

  it('decodes a pasted public key into a tree with a key summary', async () => {
    render(<Asn1Decoder />);

    fireEvent.input(input(), { target: { value: ED_PUB } });

    const tree = await screen.findByRole('list', { name: /asn\.1 tree/i });
    expect(within(tree).getByText(/1\.3\.101\.112 \(Ed25519\)/)).toBeInTheDocument();
    expect(screen.getByText(/public key: ed25519, 256-bit/i)).toBeInTheDocument();
    expect(screen.getByText(/spki sha-256: 784f274a/i)).toBeInTheDocument();
  });

  it('shows offsets and lengths when asked', async () => {
    render(<Asn1Decoder />);
    fireEvent.input(input(), { target: { value: ED_PUB } });
    await screen.findByRole('list', { name: /asn\.1 tree/i });
    expect(screen.queryByText(/9 · 2\+33/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/show offsets/i));

    expect(screen.getByText(/9 · 2\+33/)).toBeInTheDocument();
  });

  it('links certificate blocks to the X.509 decoder', async () => {
    render(<Asn1Decoder />);
    // SEQUENCE { INTEGER 1 }, labeled as a certificate: enough to trigger the pointer.
    fireEvent.input(input(), { target: { value: '-----BEGIN CERTIFICATE-----\nMAMCAQE=\n-----END CERTIFICATE-----' } });

    const link = await screen.findByRole('link', { name: /x\.509 certificate decoder/i });
    expect(link).toHaveAttribute('href', '/x509-certificate-decoder/');
  });

  it('shows a visible, readable error for malformed input', async () => {
    render(<Asn1Decoder />);

    fireEvent.input(input(), { target: { value: 'this is just some ordinary text' } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/not pem, base64 or hex|could not decode/i);
    expect(input()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('list', { name: /asn\.1 tree/i })).not.toBeInTheDocument();
  });

  it('refuses a private key with a safe-handling message and decodes nothing', async () => {
    render(<Asn1Decoder />);

    fireEvent.input(input(), { target: { value: '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----' } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/do not paste private keys/i);
    expect(screen.queryByRole('list', { name: /asn\.1 tree/i })).not.toBeInTheDocument();
  });

  it('loads the example and clears it', async () => {
    render(<Asn1Decoder />);

    fireEvent.click(screen.getByRole('button', { name: /load example/i }));
    expect(input().value).toContain('BEGIN PUBLIC KEY');
    const tree = await screen.findByRole('list', { name: /asn\.1 tree/i });
    expect(within(tree).getByText(/P-256 \(prime256v1\)/)).toBeInTheDocument();
    expect(screen.getByText(/public key: ec, curve p-256/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(input()).toHaveValue('');
    expect(screen.queryByRole('list', { name: /asn\.1 tree/i })).not.toBeInTheDocument();
  });
});
