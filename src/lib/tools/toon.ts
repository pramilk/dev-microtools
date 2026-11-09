import { type ToolResult, ok, err, messageFrom } from './result';
import { parseJson } from './json';
import { estimateTokens } from './tokenCount';

/**
 * JSON ↔ TOON (Token-Oriented Object Notation). TOON is a compact, indentation-based
 * encoding of the JSON data model that spells out a uniform array's field names once instead
 * of on every row, which makes it cheaper to put in an LLM prompt. The encoding itself comes
 * from the official `@toon-format/toon` package, dynamically imported on first use — the
 * format's quoting and array-header rules are subtle enough that a hand-rolled copy would
 * drift from the spec.
 */

export type ToonDirection = 'json-to-toon' | 'toon-to-json';
export type ToonDelimiter = ',' | '\t' | '|';
export type ToonIndent = 2 | 4;

export interface ToonOptions {
  delimiter: ToonDelimiter;
  indent: ToonIndent;
}

export const DEFAULT_TOON_OPTIONS: ToonOptions = { delimiter: ',', indent: 2 };

export const TOON_DELIMITER_LABELS: Record<ToonDelimiter, string> = {
  ',': 'Comma',
  '\t': 'Tab',
  '|': 'Pipe',
};

/** Bounds the synchronous encode/decode on the main thread. */
export const MAX_INPUT_LENGTH = 500_000;

/** Size of the same data in each representation. Tokens are an estimate (see `estimateTokens`). */
export interface ToonSizeComparison {
  prettyJson: { chars: number; tokens: number };
  minifiedJson: { chars: number; tokens: number };
  toon: { chars: number; tokens: number };
  /** TOON's token saving relative to minified JSON (the stricter baseline). Negative if TOON is larger. */
  savedVsMinifiedPercent: number;
  /** TOON's token saving relative to 2-space pretty-printed JSON. */
  savedVsPrettyPercent: number;
}

export interface ToonConversion {
  text: string;
  comparison: ToonSizeComparison;
}

let toonModule: typeof import('@toon-format/toon') | null = null;
async function loadToon(): Promise<typeof import('@toon-format/toon')> {
  toonModule ??= await import('@toon-format/toon');
  return toonModule;
}

function measure(text: string) {
  return { chars: text.length, tokens: estimateTokens(text, 'o200k_base') };
}

function savedPercent(from: number, to: number): number {
  if (from === 0) return 0;
  return Math.round(((from - to) / from) * 1000) / 10;
}

export function compareSizes(value: unknown, toonText: string): ToonSizeComparison {
  const pretty = measure(JSON.stringify(value, null, 2));
  const minified = measure(JSON.stringify(value));
  const toon = measure(toonText);
  return {
    prettyJson: pretty,
    minifiedJson: minified,
    toon,
    savedVsMinifiedPercent: savedPercent(minified.tokens, toon.tokens),
    savedVsPrettyPercent: savedPercent(pretty.tokens, toon.tokens),
  };
}

function checkInput(input: string, what: string): string | null {
  if (input.trim() === '') return `Enter some ${what} to convert.`;
  if (input.length > MAX_INPUT_LENGTH) {
    return `Input is too large to convert in the browser (${input.length.toLocaleString()} characters, limit ${MAX_INPUT_LENGTH.toLocaleString()}).`;
  }
  return null;
}

export async function jsonToToon(input: string, options: ToonOptions = DEFAULT_TOON_OPTIONS): Promise<ToolResult<ToonConversion>> {
  const problem = checkInput(input, 'JSON');
  if (problem) return err(problem);

  const parsed = parseJson(input);
  if (!parsed.ok) return err(`This is not valid JSON: ${parsed.error}`);

  try {
    const { encode } = await loadToon();
    const text = encode(parsed.value, { delimiter: options.delimiter, indent: options.indent });
    return ok({ text, comparison: compareSizes(parsed.value, text) });
  } catch (error) {
    return err(`Could not convert this JSON to TOON: ${messageFrom(error, 'unknown error')}`);
  }
}

export async function toonToJson(input: string, indent: ToonIndent = 2): Promise<ToolResult<ToonConversion>> {
  const problem = checkInput(input, 'TOON');
  if (problem) return err(problem);

  try {
    const { decode } = await loadToon();
    const value: unknown = decode(input);
    const text = JSON.stringify(value, null, indent);
    return ok({ text, comparison: compareSizes(value, input) });
  } catch (error) {
    return err(`Could not read this TOON: ${messageFrom(error, 'unknown error')}`);
  }
}
