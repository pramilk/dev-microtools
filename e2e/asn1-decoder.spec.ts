import { test, expect } from '@playwright/test';
import { gotoTool, widget, expectCopies } from './support/toolPage';

const ED_PUB = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAT3nRCzHOScYLMy/Sxim2JMtOnz4YQtFA9FR9EFHBMhQ=
-----END PUBLIC KEY-----`;

test.describe('PEM & ASN.1 Decoder', () => {
  test('decodes a key, reports errors, refuses private keys, and copies and clears', async ({ page }) => {
    await gotoTool(page, 'asn1-decoder');
    const tool = widget(page);
    const input = tool.getByLabel(/pem, base64 or hex/i);

    // Empty state.
    await expect(tool.getByRole('list', { name: /asn\.1 tree/i })).toHaveCount(0);

    // Pasting produces a tree and a key summary — the assertion that the island is really live.
    await input.fill(ED_PUB);
    await expect(tool.getByRole('list', { name: /asn\.1 tree/i })).toContainText('1.3.101.112 (Ed25519)');
    await expect(tool.getByText(/public key: ed25519, 256-bit/i)).toBeVisible();

    // Malformed input surfaces a visible error, not a silent failure.
    await input.fill('this is just some ordinary text');
    const alert = tool.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(input).toHaveAttribute('aria-invalid', 'true');

    // A private key is refused with a clear message and nothing is decoded.
    await input.fill('-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----');
    await expect(alert).toContainText(/do not paste private keys/i);
    await expect(tool.getByRole('list', { name: /asn\.1 tree/i })).toHaveCount(0);

    // Copy puts the decoded tree on the clipboard.
    await input.fill(ED_PUB);
    await expect(tool.getByRole('list', { name: /asn\.1 tree/i })).toBeVisible();
    await expectCopies(page, tool.getByRole('button', { name: /copy tree/i }), /SEQUENCE \(2 elem\)[\s\S]*Ed25519/);

    // Clear resets the input and the result together.
    await tool.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(tool.getByRole('list', { name: /asn\.1 tree/i })).toHaveCount(0);
  });

  test('loads the example and shows offsets and lengths', async ({ page }) => {
    await gotoTool(page, 'asn1-decoder');
    const tool = widget(page);

    await tool.getByRole('button', { name: /load example/i }).click();
    await expect(tool.getByRole('list', { name: /asn\.1 tree/i })).toContainText('P-256 (prime256v1)');
    await expect(tool.getByText(/SPKI SHA-256: 7d5c53b2/)).toBeVisible();

    await tool.getByLabel(/show offsets/i).check();
    await expect(tool.getByText('23 · 2+66')).toBeVisible();
  });
});
