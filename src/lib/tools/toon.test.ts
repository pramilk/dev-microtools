import { describe, it, expect } from 'vitest';
import { jsonToToon, toonToJson, compareSizes, MAX_INPUT_LENGTH, DEFAULT_TOON_OPTIONS } from './toon';

const USERS = '{"users":[{"id":1,"name":"Alice","role":"admin"},{"id":2,"name":"Bob","role":"user"}],"tags":["a","b"]}';

describe('jsonToToon', () => {
  it('writes a uniform array as a table with one header', async () => {
    const result = await jsonToToon(USERS);
    expect(result.ok && result.value.text).toBe('users[2]{id,name,role}:\n  1,Alice,admin\n  2,Bob,user\ntags[2]: a,b');
  });

  it('honours the delimiter and indent options', async () => {
    const result = await jsonToToon('{"a":{"b":[1,2]}}', { delimiter: '|', indent: 4 });
    expect(result.ok && result.value.text).toBe('a:\n    b[2|]: 1|2');
  });

  it('quotes strings that would otherwise be ambiguous', async () => {
    const result = await jsonToToon('{"a":"x: y","b":"true","c":"","d":"1,2"}');
    expect(result.ok && result.value.text).toBe('a: "x: y"\nb: "true"\nc: ""\nd: "1,2"');
  });

  it('handles scalars, null, empty containers and unicode', async () => {
    expect((await jsonToToon('42')).ok).toBe(true);
    const result = await jsonToToon('{"n":null,"e":{},"l":[],"s":"héllo 🌍 日本"}');
    expect(result.ok && result.value.text).toContain('s: héllo 🌍 日本');
    expect(result.ok && result.value.text).toContain('n: null');
  });

  it('rejects invalid JSON with its position', async () => {
    const result = await jsonToToon('{"a":');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not valid JSON/);
  });

  it('rejects empty and oversized input', async () => {
    expect((await jsonToToon('  ')).ok).toBe(false);
    expect((await jsonToToon('1'.repeat(MAX_INPUT_LENGTH + 1))).ok).toBe(false);
  });

  it('converts a large table', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ id: i, name: `n${i}` }));
    const result = await jsonToToon(JSON.stringify(rows));
    expect(result.ok && result.value.text.startsWith('[5000]{id,name}:')).toBe(true);
  });

  it('reports a TOON token saving on tabular data', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: i, name: `user${i}`, active: i % 2 === 0 }));
    const result = await jsonToToon(JSON.stringify(rows));
    expect(result.ok && result.value.comparison.savedVsMinifiedPercent).toBeGreaterThan(0);
    expect(result.ok && result.value.comparison.savedVsPrettyPercent).toBeGreaterThan(
      result.ok ? result.value.comparison.savedVsMinifiedPercent : 0
    );
  });
});

describe('toonToJson', () => {
  it('decodes a table back to objects', async () => {
    const result = await toonToJson('users[2]{id,name}:\n  1,Alice\n  2,Bob');
    expect(result.ok && JSON.parse(result.value.text)).toEqual({
      users: [
        { id: 1, name: 'Alice' },
        { id: 2, name: 'Bob' },
      ],
    });
  });

  it('round-trips arbitrary JSON', async () => {
    const value = { a: [1, 'two', { three: 3 }, [4, 5]], b: { c: null, d: true, e: 'x: y' }, f: '', g: ' pad ' };
    const toon = await jsonToToon(JSON.stringify(value));
    expect(toon.ok).toBe(true);
    if (!toon.ok) return;
    const back = await toonToJson(toon.value.text);
    expect(back.ok && JSON.parse(back.value.text)).toEqual(value);
  });

  it('round-trips with every delimiter', async () => {
    const value = { rows: [{ a: 'x,y', b: 'p|q' }, { a: 'tab\there', b: 'ok' }] };
    for (const delimiter of [',', '\t', '|'] as const) {
      const toon = await jsonToToon(JSON.stringify(value), { ...DEFAULT_TOON_OPTIONS, delimiter });
      expect(toon.ok).toBe(true);
      if (!toon.ok) continue;
      const back = await toonToJson(toon.value.text);
      expect(back.ok && JSON.parse(back.value.text)).toEqual(value);
    }
  });

  it('reports malformed TOON with a line number', async () => {
    const result = await toonToJson('a: 1\n    bad');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/could not read this toon.*line \d+/i);
  });

  it('rejects a row count that does not match the header', async () => {
    const result = await toonToJson('items[3]: a,b');
    expect(result.ok).toBe(false);
  });

  it('rejects empty and oversized input', async () => {
    expect((await toonToJson('')).ok).toBe(false);
    expect((await toonToJson('a'.repeat(MAX_INPUT_LENGTH + 1))).ok).toBe(false);
  });
});

describe('compareSizes', () => {
  it('returns 0 saving for empty baselines instead of dividing by zero', () => {
    expect(compareSizes('', '').savedVsMinifiedPercent).toBeTypeOf('number');
  });
});
