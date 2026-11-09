import { type ToolResult, ok, err, messageFrom } from './result';
import {
  parseDer,
  Asn1Error,
  toHex,
  decodeOid,
  decodeString,
  bigIntegerHex,
  bitLength,
  base64ToBytes,
  OID_NAMES,
  DN_LABELS,
  MAX_INPUT_BYTES,
  type Asn1Node,
} from './x509';

/**
 * Generic ASN.1 / PEM decoder: shows any DER structure as a tree, and recognises public keys.
 * It reuses the bounds-checked DER reader that the X.509 Certificate Decoder is built on, so
 * there is one parser to trust. Pure logic, no DOM.
 *
 * Private keys are refused outright — by PEM label and by structure — because nobody should
 * paste one into a web page, and a decoder that quietly accepted them would invite it.
 */

export const MAX_BLOCKS = 20;
/** Bounds rows produced across encapsulated structures (the DER reader bounds each parse). */
export const MAX_ROWS = 20_000;
const MAX_DEPTH = 24;

export interface Asn1Row {
  depth: number;
  /** Byte offset of this element's tag within the block's DER. */
  offset: number;
  headerLength: number;
  contentLength: number;
  type: string;
  /** Short readable value; empty for constructed types. */
  value: string;
  constructed: boolean;
  childCount: number;
  /** True for the children of an OCTET STRING / BIT STRING that itself holds DER. */
  encapsulated: boolean;
}

export interface Asn1Block {
  /** PEM label ("PUBLIC KEY"), or "DER" for bare base64 / hex input. */
  label: string;
  byteLength: number;
  rows: Asn1Row[];
  /** Plain-language facts about the block (key type and size, fingerprint, pointers). */
  summary: string[];
  /** True if the row cap was hit and the tree is cut short. */
  truncated: boolean;
}

// ------------------------------------------------------------------------ naming

const UNIVERSAL_NAMES: Record<number, string> = {
  1: 'BOOLEAN',
  2: 'INTEGER',
  3: 'BIT STRING',
  4: 'OCTET STRING',
  5: 'NULL',
  6: 'OBJECT IDENTIFIER',
  7: 'ObjectDescriptor',
  9: 'REAL',
  10: 'ENUMERATED',
  12: 'UTF8String',
  16: 'SEQUENCE',
  17: 'SET',
  18: 'NumericString',
  19: 'PrintableString',
  20: 'T61String',
  22: 'IA5String',
  23: 'UTCTime',
  24: 'GeneralizedTime',
  26: 'VisibleString',
  27: 'GeneralString',
  28: 'UniversalString',
  30: 'BMPString',
};

/** Names for identifiers that turn up in public keys, PKCS#7/CMS and CSRs, beyond x509.ts's table. */
const EXTRA_OIDS: Record<string, string> = {
  '1.3.14.3.2.26': 'SHA-1',
  '1.2.840.113549.2.5': 'MD5',
  '2.16.840.1.101.3.4.2.1': 'SHA-256',
  '2.16.840.1.101.3.4.2.2': 'SHA-384',
  '2.16.840.1.101.3.4.2.3': 'SHA-512',
  '1.2.840.113549.1.7.1': 'PKCS#7 data',
  '1.2.840.113549.1.7.2': 'PKCS#7 signedData',
  '1.2.840.113549.1.7.3': 'PKCS#7 envelopedData',
  '1.2.840.113549.1.7.6': 'PKCS#7 encryptedData',
  '1.2.840.113549.1.9.3': 'contentType',
  '1.2.840.113549.1.9.4': 'messageDigest',
  '1.2.840.113549.1.9.5': 'signingTime',
  '1.2.840.113549.1.9.7': 'challengePassword',
  '1.2.840.113549.1.1.7': 'RSAES-OAEP',
  '1.2.840.113549.1.1.8': 'MGF1',
};

export function oidLabel(oid: string): string {
  const name = OID_NAMES[oid] ?? EXTRA_OIDS[oid] ?? DN_LABELS[oid];
  return name ? `${oid} (${name})` : oid;
}

function typeLabel(node: Asn1Node): string {
  if (node.tagClass === 0) return UNIVERSAL_NAMES[node.tag] ?? `UNIVERSAL ${node.tag}`;
  if (node.tagClass === 1) return `[APPLICATION ${node.tag}]`;
  if (node.tagClass === 3) return `[PRIVATE ${node.tag}]`;
  return `[${node.tag}]`;
}

// ------------------------------------------------------------------------- values

const MAX_SHOWN_BYTES = 16;

function shortHex(bytes: Uint8Array): string {
  if (bytes.length <= MAX_SHOWN_BYTES) return toHex(bytes, ' ');
  return `${toHex(bytes.subarray(0, MAX_SHOWN_BYTES), ' ')} …`;
}

function signedInteger(content: Uint8Array): bigint {
  let value = 0n;
  for (const byte of content) value = (value << 8n) | BigInt(byte);
  if (content.length > 0 && (content[0] as number) & 0x80) value -= 1n << BigInt(content.length * 8);
  return value;
}

function describeInteger(content: Uint8Array): string {
  if (content.length === 0) return '(empty)';
  if (content.length <= 8) return signedInteger(content).toString();
  const hex = bigIntegerHex(content).replace(/:/g, '');
  const shown = hex.length > 40 ? `${hex.slice(0, 40)}…` : hex;
  return `0x${shown} (${bitLength(content)} bits)`;
}

function describeTime(node: Asn1Node): string {
  const text = new TextDecoder('ascii').decode(node.content);
  const long = node.tag === 24;
  const match = (long ? /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/ : /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/).exec(text);
  if (!match) return text;
  let year = Number(match[1]);
  if (!long) year += year >= 50 ? 1900 : 2000;
  return `${text} (${year}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6] ?? '00'} UTC)`;
}

const isPrintable = (bytes: Uint8Array): boolean => bytes.length >= 4 && bytes.every((b) => b >= 0x20 && b <= 0x7e);

function describeValue(node: Asn1Node, encapsulated: boolean): string {
  const c = node.content;
  if (node.tagClass !== 0) return node.constructed ? '' : shortHex(c);
  switch (node.tag) {
    case 1:
      return c.length === 1 ? ((c[0] as number) !== 0 ? 'TRUE' : 'FALSE') : shortHex(c);
    case 2:
    case 10:
      return describeInteger(c);
    case 3: {
      if (c.length === 0) return '(empty)';
      const unused = c[0] as number;
      const bits = (c.length - 1) * 8 - unused;
      return encapsulated ? `${bits} bits (contains ASN.1)` : `${bits} bits ${shortHex(c.subarray(1))}`.trim();
    }
    case 4:
      if (encapsulated) return `${c.length} bytes (contains ASN.1)`;
      return isPrintable(c) ? `${c.length} bytes "${new TextDecoder().decode(c)}"` : `${c.length} bytes ${shortHex(c)}`.trim();
    case 5:
      return '';
    case 6:
      try {
        return oidLabel(decodeOid(c));
      } catch (error) {
        return `invalid (${messageFrom(error, 'bad OID')})`;
      }
    case 23:
    case 24:
      return describeTime(node);
    case 12:
    case 18:
    case 19:
    case 20:
    case 22:
    case 26:
    case 27:
    case 28:
    case 30: {
      const text = decodeString(node);
      return `"${text.length > 100 ? `${text.slice(0, 100)}…` : text}"`;
    }
    default:
      return node.constructed ? '' : shortHex(c);
  }
}

// -------------------------------------------------------------------------- tree

/** A BIT/OCTET STRING is treated as holding DER only when its bytes parse completely and start like a constructed type. */
function tryEncapsulated(node: Asn1Node): Asn1Node | null {
  if (node.tagClass !== 0 || node.constructed || (node.tag !== 3 && node.tag !== 4)) return null;
  let inner = node.content;
  if (node.tag === 3) {
    if (inner.length === 0 || inner[0] !== 0) return null;
    inner = inner.subarray(1);
  }
  if (inner.length < 2) return null;
  const first = inner[0] as number;
  if (first !== 0x30 && first !== 0x31 && !(first >= 0xa0 && first <= 0xbf)) return null;
  try {
    return parseDer(inner);
  } catch (error) {
    if (error instanceof Asn1Error) return null;
    throw error;
  }
}

function flatten(node: Asn1Node, base: number, depth: number, encapsulated: boolean, rows: Asn1Row[]): boolean {
  if (rows.length >= MAX_ROWS || depth > MAX_DEPTH) return false;
  const inner = tryEncapsulated(node);
  const offset = node.raw.byteOffset - base;
  const children = inner ? [inner] : node.children;
  rows.push({
    depth,
    offset,
    headerLength: node.raw.length - node.content.length,
    contentLength: node.content.length,
    type: typeLabel(node),
    value: node.constructed ? '' : describeValue(node, inner !== null),
    constructed: node.constructed || inner !== null,
    childCount: children.length,
    encapsulated,
  });
  for (const child of children) {
    // Everything beneath an encapsulating string stays flagged, not just its direct child.
    if (!flatten(child, base, depth + 1, encapsulated || inner !== null, rows)) return false;
  }
  return true;
}

// ------------------------------------------------------------------ public keys

const CURVE_BITS: Record<string, number> = {
  '1.2.840.10045.3.1.7': 256,
  '1.3.132.0.34': 384,
  '1.3.132.0.35': 521,
  '1.3.132.0.10': 256,
};

const OKP_BITS: Record<string, number> = {
  '1.3.101.112': 256, // Ed25519
  '1.3.101.110': 256, // X25519
  '1.3.101.113': 456, // Ed448
  '1.3.101.111': 448, // X448
};

function rsaFacts(sequence: Asn1Node): string | null {
  const [n, e] = sequence.children;
  if (sequence.children.length !== 2 || !n || !e || n.tagClass !== 0 || n.tag !== 2 || e.tagClass !== 0 || e.tag !== 2) return null;
  const exponent = e.content.length <= 4 ? signedInteger(e.content).toString() : `${e.content.length * 8}-bit value`;
  return `RSA, ${bitLength(n.content)}-bit modulus, public exponent ${exponent}`;
}

function oidOf(node: Asn1Node | undefined): string | null {
  if (!node || node.tagClass !== 0 || node.tag !== 6) return null;
  try {
    return decodeOid(node.content);
  } catch {
    return null;
  }
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Facts about a public key (SubjectPublicKeyInfo or a bare PKCS#1 RSA key), or null if `root` is neither. */
async function describePublicKey(root: Asn1Node): Promise<string[] | null> {
  if (root.tagClass !== 0 || root.tag !== 16) return null;

  const bare = rsaFacts(root);
  if (bare) return [`Public key: ${bare} (PKCS#1 format)`];

  const [algorithm, bits] = root.children;
  if (root.children.length !== 2 || !algorithm || !bits) return null;
  if (algorithm.tagClass !== 0 || algorithm.tag !== 16 || bits.tagClass !== 0 || bits.tag !== 3) return null;
  const algOid = oidOf(algorithm.children[0]);
  if (!algOid) return null;

  let fact: string;
  if (algOid === '1.2.840.113549.1.1.1') {
    const inner = bits.content.length > 1 ? bits.content.subarray(1) : null;
    let parsed: string | null = null;
    if (inner) {
      try {
        parsed = rsaFacts(parseDer(inner));
      } catch (error) {
        if (!(error instanceof Asn1Error)) throw error;
      }
    }
    fact = parsed ?? 'RSA (the key inside could not be read)';
  } else if (algOid === '1.2.840.10045.2.1') {
    const curve = oidOf(algorithm.children[1]);
    const size = curve ? CURVE_BITS[curve] : undefined;
    fact = `EC, curve ${curve ? (OID_NAMES[curve] ?? curve) : 'unknown'}${size ? `, ${size}-bit` : ''}`;
  } else if (OKP_BITS[algOid] !== undefined) {
    fact = `${OID_NAMES[algOid] ?? algOid}, ${OKP_BITS[algOid]}-bit`;
  } else {
    fact = oidLabel(algOid);
  }

  const hash = await sha256(root.raw);
  return [
    `Public key: ${fact}`,
    `SPKI SHA-256: ${toHex(hash, '').toLowerCase()}`,
    `SPKI pin (base64): ${toBase64(hash)}`,
  ];
}

// ------------------------------------------------------------- private-key guard

const PRIVATE_KEY_MESSAGE =
  'This looks like a private key. Do not paste private keys into any web page, including this one. Decode the matching public key instead (for example with: openssl pkey -in key.pem -pubout).';

/** Detects PKCS#8, PKCS#1 RSA, and SEC1 EC private keys by shape, for unlabeled input. */
function looksLikePrivateKey(root: Asn1Node): boolean {
  if (root.tagClass !== 0 || root.tag !== 16) return false;
  const kids = root.children;
  const first = kids[0];
  const versionIsSmall = first && first.tagClass === 0 && first.tag === 2 && first.content.length === 1 && (first.content[0] as number) <= 1;
  if (!versionIsSmall) return false;
  // PKCS#8: version, AlgorithmIdentifier SEQUENCE, OCTET STRING.
  if (kids.length >= 3 && kids[1]?.tag === 16 && kids[2]?.tag === 4 && kids[1].tagClass === 0 && kids[2].tagClass === 0) return true;
  // PKCS#1 RSAPrivateKey: version followed by eight more INTEGERs.
  if (kids.length >= 9 && kids.slice(1, 9).every((k) => k.tagClass === 0 && k.tag === 2)) return true;
  // SEC1 ECPrivateKey: version 1, OCTET STRING key.
  if (kids.length >= 2 && (first.content[0] as number) === 1 && kids[1]?.tagClass === 0 && kids[1].tag === 4) return true;
  return false;
}

// ------------------------------------------------------------------------ input

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;

function hexToBytes(text: string): Uint8Array | null {
  const cleaned = text.replace(/0x/gi, '').replace(/[\s:,-]/g, '');
  if (cleaned.length < 4 || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) return null;
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function buildBlock(label: string, der: Uint8Array): Promise<ToolResult<Asn1Block>> {
  if (der.length === 0) return err(`The ${label.toLowerCase()} block is empty.`);
  if (der.length > MAX_INPUT_BYTES) return err('That is too large to decode in the browser.');

  let root: Asn1Node;
  try {
    root = parseDer(der);
  } catch (error) {
    if (error instanceof Asn1Error) return err(`Could not decode the ${label.toLowerCase()} as ASN.1: ${error.message}`);
    return err(messageFrom(error, 'This could not be decoded.'));
  }
  if (looksLikePrivateKey(root)) return err(PRIVATE_KEY_MESSAGE);

  const rows: Asn1Row[] = [];
  const complete = flatten(root, root.raw.byteOffset, 0, false, rows);

  const summary = (await describePublicKey(root)) ?? [];
  if (label === 'CERTIFICATE' || label === 'X509 CERTIFICATE' || label === 'TRUSTED CERTIFICATE') {
    summary.push('This is a certificate. The X.509 Certificate Decoder explains its subject, dates, SANs and key in plain language.');
  } else if (label === 'CERTIFICATE REQUEST' || label === 'NEW CERTIFICATE REQUEST') {
    summary.push('This is a certificate signing request (CSR). The X.509 Certificate Decoder explains its subject, SANs and key in plain language.');
  }
  return ok({ label, byteLength: der.length, rows, summary, truncated: !complete });
}

/**
 * Decodes PEM blocks (any label), or a bare base64 or hex DER blob, into ASN.1 trees.
 * Rejects private keys, by label and by structure.
 */
export async function decodeAsn1Input(input: string): Promise<ToolResult<Asn1Block[]>> {
  const text = input.replace(/\r\n?/g, '\n').trim();
  if (text === '') return err('Paste a PEM block, or base64 or hex DER data, to decode it.');
  if (text.length > MAX_INPUT_BYTES * 2) return err('That is too large to decode in the browser.');

  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)) return err(PRIVATE_KEY_MESSAGE);

  const blocks: Asn1Block[] = [];
  for (const match of text.matchAll(PEM_BLOCK)) {
    const label = match[1] as string;
    // RFC 1421 headers ("Proc-Type: …") sit above the base64 body; drop them.
    const body = (match[2] as string).replace(/^[A-Za-z-]+:.*$/gm, '');
    const der = base64ToBytes(body);
    if (!der) return err(`The ${label.toLowerCase()} block is not valid base64. It may have been altered or cut off while copying.`);
    const built = await buildBlock(label, der);
    if (!built.ok) return built;
    blocks.push(built.value);
    if (blocks.length >= MAX_BLOCKS) break;
  }
  if (blocks.length > 0) return ok(blocks);

  if (/-----BEGIN /.test(text)) {
    return err('A "-----BEGIN …-----" line was found without a matching "-----END …-----" line. The block may have been cut off while copying.');
  }

  // Hex first: a hex string is also valid base64, so this order picks the likelier reading.
  const candidates = [hexToBytes(text), base64ToBytes(text)];
  let lastError = '';
  for (const der of candidates) {
    if (!der) continue;
    const built = await buildBlock('DER', der);
    if (built.ok) return ok([built.value]);
    if (built.error === PRIVATE_KEY_MESSAGE) return built;
    lastError = built.error;
  }
  return err(
    lastError !== ''
      ? lastError
      : 'This is not PEM, base64 or hex data. Paste text that starts with -----BEGIN …-----, or the raw base64 or hex of a DER structure.'
  );
}

// ----------------------------------------------------------------------- output

/** One row as text, in the familiar indented ASN.1-viewer style. */
export function formatRow(row: Asn1Row, showOffsets: boolean): string {
  const head = row.constructed ? `${row.type} (${row.childCount} elem)${row.value ? ` ${row.value}` : ''}` : `${row.type}${row.value ? ` ${row.value}` : ''}`;
  const prefix = showOffsets ? `${String(row.offset).padStart(6)}  ${row.headerLength}+${String(row.contentLength).padEnd(6)}  ` : '';
  return `${prefix}${'  '.repeat(row.depth)}${head}`;
}

export function formatBlock(block: Asn1Block, showOffsets: boolean): string {
  const lines = block.rows.map((row) => formatRow(row, showOffsets));
  if (block.truncated) lines.push('… (the tree is cut off: it is too large to show in full)');
  return lines.join('\n');
}
