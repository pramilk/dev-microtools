import { describe, it, expect } from 'vitest';
import { formatGraphql, minifyGraphql, validateGraphql, MAX_INPUT_LENGTH } from './graphqlTools';

const QUERY = 'query Q($id: ID!){user(id:$id){id name ...F}} fragment F on User{email}';

describe('formatGraphql', () => {
  it('pretty-prints a one-line query', async () => {
    const result = await formatGraphql(QUERY);
    expect(result).toEqual({
      ok: true,
      value: {
        text: 'query Q($id: ID!) {\n  user(id: $id) {\n    id\n    name\n    ...F\n  }\n}\n\nfragment F on User {\n  email\n}',
        notes: [],
      },
    });
  });

  it('formats schema definitions', async () => {
    const result = await formatGraphql('type User{id:ID! name:String}');
    expect(result.ok && result.value.text).toBe('type User {\n  id: ID!\n  name: String\n}');
  });

  it('warns that comments are dropped', async () => {
    const result = await formatGraphql('# who\n{ me { id } }');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.text).not.toContain('#');
      expect(result.value.notes[0]).toMatch(/comments/i);
    }
  });

  it('reports a syntax error with its line and column', async () => {
    const result = await formatGraphql('{ user { id }');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/could not format.*line \d+, column \d+/i);
  });

  it('rejects empty and oversized input', async () => {
    expect((await formatGraphql('   ')).ok).toBe(false);
    const big = await formatGraphql('x'.repeat(MAX_INPUT_LENGTH + 1));
    expect(big.ok).toBe(false);
  });

  it('keeps unicode in strings and descriptions', async () => {
    const result = await formatGraphql('{ a(s:"héllo 🌍 日本") }');
    expect(result.ok && result.value.text).toContain('"héllo 🌍 日本"');
  });
});

describe('minifyGraphql', () => {
  it('removes whitespace and commas but keeps tokens', async () => {
    const result = await minifyGraphql('query Q {\n  user(id: 1, x: "a b") {\n    id,\n    name\n  }\n}');
    expect(result.ok && result.value.text).toBe('query Q{user(id:1 x:"a b"){id name}}');
  });

  it('leaves block strings intact', async () => {
    const result = await minifyGraphql('type A {\n  """\n  doc  here\n  """\n  f: Int\n}');
    expect(result.ok && result.value.text).toContain('doc  here');
  });

  it('fails clearly on invalid input', async () => {
    const result = await minifyGraphql('{ ');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/could not minify/i);
  });
});

describe('validateGraphql', () => {
  it('accepts a valid document and summarises it', async () => {
    const result = await validateGraphql(QUERY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.valid).toBe(true);
      expect(result.value.summary).toBe('1 operation, 1 fragment');
      expect(result.value.notes[0]).toMatch(/no schema/i);
    }
  });

  it('flags a syntax error as an issue, not a thrown failure', async () => {
    const result = await validateGraphql('{ user { id }');
    expect(result.ok && result.value.valid).toBe(false);
    if (result.ok) expect(result.value.issues[0]?.line).toBeGreaterThan(0);
  });

  it('flags schema-independent rule violations', async () => {
    const result = await validateGraphql('query A { a } query A { b } fragment Unused on T { x }');
    expect(result.ok).toBe(true);
    if (result.ok) {
      const messages = result.value.issues.map((i) => i.message).join(' | ');
      expect(messages).toMatch(/one operation named "A"/i);
      expect(messages).toMatch(/Unused/);
    }
  });

  it('flags an unknown fragment and an undefined variable', async () => {
    const result = await validateGraphql('query { a(x: $v) ...Nope }');
    expect(result.ok && result.value.issues.length).toBeGreaterThanOrEqual(2);
  });

  it('validates a valid schema', async () => {
    const result = await validateGraphql('type Query { me: User } type User { id: ID! }');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.kind).toBe('schema');
      expect(result.value.valid).toBe(true);
      expect(result.value.summary).toContain('roots: query');
    }
  });

  it('rejects a schema referencing an unknown type', async () => {
    const result = await validateGraphql('type Query { me: Nope }');
    expect(result.ok && result.value.valid).toBe(false);
    if (result.ok) expect(result.value.issues[0]?.message).toMatch(/Unknown type/);
  });

  it('treats a schema fragment without Query as valid, with a note', async () => {
    const result = await validateGraphql('type User { id: ID! }');
    expect(result.ok && result.value.valid).toBe(true);
    if (result.ok) expect(result.value.notes[0]).toMatch(/no query type/i);
  });

  it('checks a query against a supplied schema', async () => {
    const schema = 'type Query { me: User } type User { id: ID! }';
    const good = await validateGraphql('{ me { id } }', schema);
    expect(good.ok && good.value.valid).toBe(true);

    const bad = await validateGraphql('{ me { age } }', schema);
    expect(bad.ok && bad.value.valid).toBe(false);
    if (bad.ok) expect(bad.value.issues[0]?.message).toMatch(/Cannot query field "age"/);
  });

  it('errors when the supplied schema itself is broken', async () => {
    const result = await validateGraphql('{ me }', 'type Query { me: Nope }');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/schema you supplied is not valid/i);
  });

  it('rejects empty input', async () => {
    expect((await validateGraphql('')).ok).toBe(false);
  });
});
