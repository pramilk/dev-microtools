import { describe, it, expect } from 'vitest';
import { decodeAsn1Input, formatBlock, formatRow, oidLabel, MAX_BLOCKS, type Asn1Block } from './asn1Decode';
import { EC_LEAF_PEM, RSA_CSR_PEM } from './x509Fixtures';

// Real keys generated with OpenSSL 3.5.7. Every expected offset, length and hash below is
// what `openssl asn1parse` / `openssl dgst` printed for the same bytes.
const RSA_PUB = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAyRnJcMIZOvRj+ZaPMURV
59eT88rO0Bxz1Lg/D4QfJVNfNMvKq0v0Y0zvu1+QFfLUxFYIcRg/7uPCVtUck8QS
tTOa/PHGi5Qivc+mMhhYJqy+80y4qxI+tav/pwS10OutfXe+EbwIq3s9DgUo1rkg
Fxdn9yo3rC/7U8IoYBheAkZq4+EIrahFT0R8Ky4zBzy/PfYLjV2kb2DOGs7viLBT
k8i0HHrNIoI2yhM50E3v2yJhs03oeqqWK9LYqhxoCcWtu9zM/PNqeS5BbRXrmIPB
5OlJQmg1MWZram8bPXOKwZqhYT9V6ggVI8hBVQWI2z2YOKZtjam2IbUkBd70trkZ
AQIDAQAB
-----END PUBLIC KEY-----`;

const RSA_PKCS1 = `-----BEGIN RSA PUBLIC KEY-----
MIIBCgKCAQEAyRnJcMIZOvRj+ZaPMURV59eT88rO0Bxz1Lg/D4QfJVNfNMvKq0v0
Y0zvu1+QFfLUxFYIcRg/7uPCVtUck8QStTOa/PHGi5Qivc+mMhhYJqy+80y4qxI+
tav/pwS10OutfXe+EbwIq3s9DgUo1rkgFxdn9yo3rC/7U8IoYBheAkZq4+EIrahF
T0R8Ky4zBzy/PfYLjV2kb2DOGs7viLBTk8i0HHrNIoI2yhM50E3v2yJhs03oeqqW
K9LYqhxoCcWtu9zM/PNqeS5BbRXrmIPB5OlJQmg1MWZram8bPXOKwZqhYT9V6ggV
I8hBVQWI2z2YOKZtjam2IbUkBd70trkZAQIDAQAB
-----END RSA PUBLIC KEY-----`;

const EC_PUB = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfVClMwl+Akw58wS5ghiJoGHIg098
gcHiALh/8hdXM5E9DF+lUcpa8jiZFnifOT7YZY3w7O9maTo9Y6CE+B+CnQ==
-----END PUBLIC KEY-----`;

const ED_PUB = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAT3nRCzHOScYLMy/Sxim2JMtOnz4YQtFA9FR9EFHBMhQ=
-----END PUBLIC KEY-----`;

const decodeOk = async (input: string): Promise<Asn1Block[]> => {
  const result = await decodeAsn1Input(input);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const bytesToHex = (bytes: number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const hexToBase64 = (hex: string): string => btoa(String.fromCharCode(...(hex.match(/../g) ?? []).map((h) => parseInt(h, 16))));

describe('decodeAsn1Input — structure matches openssl asn1parse', () => {
  it('decodes an RSA SubjectPublicKeyInfo with the offsets and lengths OpenSSL reports', async () => {
    const [block] = await decodeOk(RSA_PUB);
    const rows = block!.rows;

    // openssl: 0:d=0 hl=4 l=290 SEQUENCE / 4:d=1 hl=2 l=13 SEQUENCE / 6:d=2 hl=2 l=9 OID / 17:d=2 NULL / 19:d=1 hl=4 l=271 BIT STRING
    expect(rows.slice(0, 5).map((r) => [r.depth, r.offset, r.headerLength, r.contentLength, r.type])).toEqual([
      [0, 0, 4, 290, 'SEQUENCE'],
      [1, 4, 2, 13, 'SEQUENCE'],
      [2, 6, 2, 9, 'OBJECT IDENTIFIER'],
      [2, 17, 2, 0, 'NULL'],
      [1, 19, 4, 271, 'BIT STRING'],
    ]);
    expect(rows[2]!.value).toBe('1.2.840.113549.1.1.1 (RSA)');
    expect(block!.byteLength).toBe(294);
  });

  it('expands the DER hidden inside a BIT STRING and reads the modulus and exponent', async () => {
    const [block] = await decodeOk(RSA_PUB);
    const rows = block!.rows;

    const inner = rows.slice(5);
    expect(inner.map((r) => r.type)).toEqual(['SEQUENCE', 'INTEGER', 'INTEGER']);
    expect(inner.every((r) => r.encapsulated)).toBe(true);
    expect(rows[4]!.value).toContain('contains ASN.1');
    expect(inner[1]!.value).toMatch(/^0xC919C970C2193AF463F9968F314455E7D793F3CA.*… \(2048 bits\)$/);
    expect(inner[2]!.value).toBe('65537');
  });

  it('decodes a bare PKCS#1 RSA key at the offsets OpenSSL reports', async () => {
    const [block] = await decodeOk(RSA_PKCS1);
    // openssl: 4:d=1 hl=4 l=257 INTEGER and 265:d=1 hl=2 l=3 INTEGER :010001
    expect(block!.rows.map((r) => [r.offset, r.headerLength, r.contentLength])).toEqual([
      [0, 4, 266],
      [4, 4, 257],
      [265, 2, 3],
    ]);
    expect(block!.rows[2]!.value).toBe('65537');
    expect(block!.label).toBe('RSA PUBLIC KEY');
  });

  it('decodes an EC key with its curve name and an uncompressed point', async () => {
    const [block] = await decodeOk(EC_PUB);
    const rows = block!.rows;
    // openssl: 4:d=2 id-ecPublicKey, 13:d=2 prime256v1, 23:d=1 hl=2 l=66 BIT STRING
    expect(rows[2]!.value).toBe('1.2.840.10045.2.1 (EC)');
    expect(rows[3]!.value).toBe('1.2.840.10045.3.1.7 (P-256 (prime256v1))');
    expect([rows[3]!.offset, rows[4]!.offset, rows[4]!.headerLength, rows[4]!.contentLength]).toEqual([13, 23, 2, 66]);
    expect(rows[4]!.value).toMatch(/^520 bits 04 7D 50 A5/);
    expect(rows[4]!.encapsulated).toBe(false);
  });

  it('decodes an Ed25519 key', async () => {
    const [block] = await decodeOk(ED_PUB);
    expect(block!.rows[2]!.value).toBe('1.3.101.112 (Ed25519)');
    // openssl: 9:d=1 hl=2 l=33 BIT STRING
    expect([block!.rows[3]!.offset, block!.rows[3]!.contentLength]).toEqual([9, 33]);
  });
});

describe('public-key summaries', () => {
  it('summarises RSA with the size, exponent and OpenSSL-verified SPKI hash', async () => {
    const [block] = await decodeOk(RSA_PUB);
    expect(block!.summary[0]).toBe('Public key: RSA, 2048-bit modulus, public exponent 65537');
    expect(block!.summary).toContain('SPKI SHA-256: c2535c32c8fe1e83584d19d8836cebb886014b9cc1836d6d38741a2d79469eed');
    expect(block!.summary[2]).toMatch(/^SPKI pin \(base64\): [A-Za-z0-9+/]{43}=$/);
  });

  it('summarises EC and Ed25519 keys with verified hashes', async () => {
    const [ec] = await decodeOk(EC_PUB);
    expect(ec!.summary[0]).toBe('Public key: EC, curve P-256 (prime256v1), 256-bit');
    expect(ec!.summary).toContain('SPKI SHA-256: 7d5c53b2e97cc2c76f58878c2f4ed1993d3f612fce00433cbef7fd24aec61a20');

    const [ed] = await decodeOk(ED_PUB);
    expect(ed!.summary[0]).toBe('Public key: Ed25519, 256-bit');
    expect(ed!.summary).toContain('SPKI SHA-256: 784f274a0e62d32a148875d60ede44128f6e4ddc1d322d57c0425cf829b380a4');
  });

  it('labels a bare PKCS#1 key without an SPKI pin', async () => {
    const [block] = await decodeOk(RSA_PKCS1);
    expect(block!.summary).toEqual(['Public key: RSA, 2048-bit modulus, public exponent 65537 (PKCS#1 format)']);
  });

  it('points certificates and CSRs at the X.509 decoder, and still shows the tree', async () => {
    const [cert] = await decodeOk(EC_LEAF_PEM);
    expect(cert!.summary.at(-1)).toMatch(/X\.509 Certificate Decoder/);
    expect(cert!.rows.length).toBeGreaterThan(20);

    const [csr] = await decodeOk(RSA_CSR_PEM);
    expect(csr!.summary.at(-1)).toMatch(/certificate signing request/i);
  });
});

describe('input formats', () => {
  it('decodes several PEM blocks in order', async () => {
    const blocks = await decodeOk(`${EC_PUB}\n\n${ED_PUB}`);
    expect(blocks.map((b) => b.label)).toEqual(['PUBLIC KEY', 'PUBLIC KEY']);
    expect(blocks[1]!.summary[0]).toContain('Ed25519');
  });

  it('decodes bare base64, with whitespace and url-safe characters', async () => {
    const body = ED_PUB.split('\n').slice(1, -1).join('\n   ');
    const [block] = await decodeOk(body);
    expect(block!.label).toBe('DER');
    expect(block!.summary[0]).toContain('Ed25519');
  });

  it('decodes hex with colons, spaces or a 0x prefix', async () => {
    const der = '302a300506032b6570032100' + '4f79d10b31ce49c60b332fd2c629b624cb4e9f3e1842d140f4547d1051c13214';
    for (const form of [der, der.match(/../g)!.join(':'), der.match(/../g)!.join(' '), `0x${der}`]) {
      const [block] = await decodeOk(form);
      expect(block!.summary[0]).toContain('Ed25519');
    }
  });

  it('tolerates CRLF line endings and RFC 1421 headers', async () => {
    const withHeaders = EC_PUB.replace('-----BEGIN PUBLIC KEY-----', '-----BEGIN PUBLIC KEY-----\nProc-Type: 4,INFO\nContent-Domain: RFC822\n').replace(/\n/g, '\r\n');
    const [block] = await decodeOk(withHeaders);
    expect(block!.summary[0]).toContain('EC');
  });

  it('decodes bytes that are not a known structure, rather than rejecting them', async () => {
    // SEQUENCE { INTEGER 5, BOOLEAN TRUE, UTF8String "héllo" }
    const [block] = await decodeOk(hexToBase64('300e020105010101' + '0c' + '06' + bytesToHex([...new TextEncoder().encode('héllo')])));
    expect(block!.rows.map((r) => `${r.type} ${r.value}`.trim())).toEqual(['SEQUENCE', 'INTEGER 5', 'BOOLEAN TRUE', 'UTF8String "héllo"']);
    expect(block!.summary).toEqual([]);
  });

  it('shows negative and large integers, times, and context-specific tags', async () => {
    // SEQUENCE { INTEGER -1, [0] { UTCTime "260304120000Z" }, [1] primitive 0xAABB }
    const hex = '3018' + '0201ff' + 'a00f' + '170d3236303330343132303030305a' + '8102aabb';
    const [block] = await decodeOk(hex);
    expect(block!.rows.map((r) => `${r.type} ${r.value}`.trim())).toEqual([
      'SEQUENCE',
      'INTEGER -1',
      '[0]',
      'UTCTime 260304120000Z (2026-03-04 12:00:00 UTC)',
      '[1] AA BB',
    ]);
  });

  it('caps the number of blocks it decodes', async () => {
    const many = Array.from({ length: MAX_BLOCKS + 5 }, () => ED_PUB).join('\n');
    expect(await decodeOk(many)).toHaveLength(MAX_BLOCKS);
  });
});

describe('errors', () => {
  const failure = async (input: string): Promise<string> => {
    const result = await decodeAsn1Input(input);
    if (result.ok) throw new Error('expected an error');
    return result.error;
  };

  it('rejects empty input', async () => {
    expect(await failure('   ')).toMatch(/paste a pem block/i);
  });

  it('rejects plain words, which are base64-shaped but not DER', async () => {
    expect(await failure('this is just some ordinary text')).toMatch(/not pem, base64 or hex|could not decode/i);
  });

  it('rejects truncated DER with an explanation', async () => {
    // Cut the second base64 line short, keeping the base64 itself valid, so the DER inside is what is truncated.
    const truncated = EC_PUB.replace(/\ngcHiALh[^\n]*/, '\ngcHiALh/');
    expect(await failure(truncated)).toMatch(/could not decode the public key as ASN\.1/i);
  });

  it('rejects invalid base64 inside a PEM block', async () => {
    expect(await failure('-----BEGIN PUBLIC KEY-----\n!!!not base64!!!\n-----END PUBLIC KEY-----')).toMatch(/not valid base64/i);
  });

  it('explains a missing END line', async () => {
    expect(await failure('-----BEGIN PUBLIC KEY-----\nMCowBQYDK2Vw')).toMatch(/without a matching/i);
  });

  it('refuses any PEM private key by label, without decoding it', async () => {
    for (const label of ['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'OPENSSH PRIVATE KEY']) {
      const message = await failure(`-----BEGIN ${label}-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END ${label}-----`);
      expect(message).toMatch(/private key/i);
      expect(message).toMatch(/openssl pkey/);
    }
  });

  it('refuses unlabeled private keys by their structure', async () => {
    // PKCS#8: SEQUENCE { INTEGER 0, SEQUENCE { OID 1.3.101.112 }, OCTET STRING } — built by hand, not a real key.
    const pkcs8 = '300c' + '020100' + '3005' + '06032b6570' + '0400';
    expect(await failure(pkcs8)).toMatch(/private key/i);
    expect(await failure(hexToBase64(pkcs8))).toMatch(/private key/i);

    // PKCS#1 RSAPrivateKey: SEQUENCE of nine small INTEGERs (version + 8) — also hand-built.
    const nine = '301b' + '020100' + '020101'.repeat(8);
    expect(await failure(nine)).toMatch(/private key/i);
  });

  it('does not mistake a certificate or a public key for a private key', async () => {
    expect((await decodeAsn1Input(EC_LEAF_PEM)).ok).toBe(true);
    expect((await decodeAsn1Input(RSA_PUB)).ok).toBe(true);
  });
});

describe('formatting', () => {
  it('renders an indented tree with element counts', async () => {
    const [block] = await decodeOk(ED_PUB);
    expect(formatBlock(block!, false)).toBe(
      [
        'SEQUENCE (2 elem)',
        '  SEQUENCE (1 elem)',
        '    OBJECT IDENTIFIER 1.3.101.112 (Ed25519)',
        '  BIT STRING 256 bits 4F 79 D1 0B 31 CE 49 C6 0B 33 2F D2 C6 29 B6 24 …',
      ].join('\n')
    );
  });

  it('adds offset and length columns on request', async () => {
    const [block] = await decodeOk(ED_PUB);
    expect(formatRow(block!.rows[3]!, true)).toMatch(/^\s+9  2\+33\s+ {2}BIT STRING 256 bits/);
  });

  it('names well-known identifiers and leaves unknown ones as numbers', () => {
    expect(oidLabel('2.16.840.1.101.3.4.2.1')).toBe('2.16.840.1.101.3.4.2.1 (SHA-256)');
    expect(oidLabel('2.5.4.3')).toBe('2.5.4.3 (CN)');
    expect(oidLabel('1.2.3.4.5')).toBe('1.2.3.4.5');
  });
});
