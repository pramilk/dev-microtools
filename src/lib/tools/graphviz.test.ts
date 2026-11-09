import { describe, it, expect, vi } from 'vitest';
import {
  renderDot,
  validateDotSource,
  GRAPHVIZ_EXAMPLES,
  GRAPHVIZ_ENGINES,
  MAX_INPUT_LENGTH,
  isGraphvizEngine,
  exampleById,
  type DotRenderer,
} from './graphviz';

const fakeRenderer = (impl: DotRenderer['render']): DotRenderer => ({ render: vi.fn(impl) });

describe('validateDotSource', () => {
  it('accepts non-empty source', () => {
    expect(validateDotSource('digraph { a -> b }')).toEqual({ ok: true, value: 'digraph { a -> b }' });
  });
  it('rejects empty and whitespace-only source', () => {
    expect(validateDotSource('').ok).toBe(false);
    expect(validateDotSource('  \n').ok).toBe(false);
  });
  it('rejects source over the size limit but accepts exactly the limit', () => {
    expect(validateDotSource('a'.repeat(MAX_INPUT_LENGTH + 1)).ok).toBe(false);
    expect(validateDotSource('a'.repeat(MAX_INPUT_LENGTH)).ok).toBe(true);
  });
});

describe('renderDot', () => {
  it('returns the SVG and passes the chosen engine through', async () => {
    const renderer = fakeRenderer(() => ({ status: 'success', output: '<svg/>', errors: [] }));
    const result = await renderDot('graph { a -- b }', 'neato', renderer);
    expect(result).toEqual({ ok: true, value: '<svg/>' });
    expect(renderer.render).toHaveBeenCalledWith('graph { a -- b }', { format: 'svg', engine: 'neato' });
  });

  it('surfaces Graphviz error messages on failure', async () => {
    const renderer = fakeRenderer(() => ({
      status: 'failure',
      output: undefined,
      errors: [{ message: 'syntax error in line 1 near "}"' }],
    }));
    const result = await renderDot('digraph {', 'dot', renderer);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('syntax error in line 1');
  });

  it('falls back to a helpful message when failure carries no errors', async () => {
    const renderer = fakeRenderer(() => ({ status: 'failure', output: undefined, errors: [] }));
    const result = await renderDot('x', 'dot', renderer);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/check the DOT syntax/i);
  });

  it('turns a thrown error into a result instead of throwing', async () => {
    const renderer = fakeRenderer(() => {
      throw new Error('wasm trap');
    });
    const result = await renderDot('digraph { a }', 'dot', renderer);
    expect(result).toEqual({ ok: false, error: 'wasm trap' });
  });

  it('does not call the renderer for invalid input', async () => {
    const renderer = fakeRenderer(() => ({ status: 'success', output: '', errors: [] }));
    await renderDot('   ', 'dot', renderer);
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it('handles Unicode labels', async () => {
    const renderer = fakeRenderer((input) => ({ status: 'success', output: `<svg>${input}</svg>`, errors: [] }));
    const result = await renderDot('digraph { "日本語" -> "🙂" }', 'dot', renderer);
    expect(result.ok).toBe(true);
  });
});

describe('examples and engines', () => {
  it('has unique example ids, each with a known engine and non-empty code', () => {
    const ids = GRAPHVIZ_EXAMPLES.map((example) => example.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const example of GRAPHVIZ_EXAMPLES) {
      expect(isGraphvizEngine(example.engine)).toBe(true);
      expect(example.code.trim()).not.toBe('');
      expect(exampleById(example.id)).toBe(example);
    }
  });
  it('recognises only listed engines', () => {
    for (const engine of GRAPHVIZ_ENGINES) expect(isGraphvizEngine(engine.id)).toBe(true);
    expect(isGraphvizEngine('bogus')).toBe(false);
    expect(isGraphvizEngine(undefined)).toBe(false);
  });
});
