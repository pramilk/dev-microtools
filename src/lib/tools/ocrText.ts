import { type ToolResult, ok, err } from './result';
import { looksLikeImageFile } from './imageFile';

/**
 * Pure logic around OCR (image → text): input validation, tidying recognised text, a few
 * statistics, and turning the engine's progress messages into plain language. The recognition
 * itself is done by Tesseract (WebAssembly) behind the adapter in `islands/shared/ocrEngine.ts`;
 * nothing here touches it, so all of this is testable in isolation.
 */

/** Larger images are refused: OCR holds the decoded bitmap in memory, in a worker, on the visitor's device. */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export function checkImageFile(file: { type: string; name: string; size: number }): ToolResult<true> {
  if (!looksLikeImageFile(file)) return err(`"${file.name}" does not look like an image. Choose a PNG, JPEG, WebP, BMP or GIF file.`);
  if (file.size === 0) return err('This image file is empty.');
  if (file.size > MAX_IMAGE_BYTES) {
    return err(`This image is ${(file.size / 1024 / 1024).toFixed(1)} MB, over the ${MAX_IMAGE_BYTES / 1024 / 1024} MB limit. Resize or crop it first.`);
  }
  return ok(true);
}

/**
 * The text drawn into the sample image behind "Load example", one entry per line. Reused
 * verbatim as the worked example on the tool's page, so the page and the button agree.
 */
export const EXAMPLE_LINES: readonly string[] = ['Invoice #1042', 'Date: 2026-03-04', 'Total due: $129.50'];

/** What the engine is doing, in words a visitor understands. Unknown statuses fall back to a generic label. */
export function describeProgress(status: string): string {
  switch (status) {
    case 'loading tesseract core':
      return 'Loading the text recognition engine…';
    case 'initializing tesseract':
      return 'Starting the engine…';
    case 'loading language traineddata':
    case 'loading language traineddata (from cache)':
      return 'Loading English language data…';
    case 'initializing api':
      return 'Getting ready…';
    case 'recognizing text':
      return 'Reading the text…';
    default:
      return 'Working…';
  }
}

/**
 * Tidies raw OCR output without changing what was read: normalises line endings, strips
 * trailing spaces and form feeds, and collapses runs of blank lines to one.
 */
export function cleanOcrText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface TextStats {
  characters: number;
  words: number;
  lines: number;
}

export function textStats(text: string): TextStats {
  if (text === '') return { characters: 0, words: 0, lines: 0 };
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
  return { characters: Array.from(text).length, words, lines: text.split('\n').length };
}

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface ConfidenceReport {
  /** 0–100, rounded. */
  percent: number;
  level: ConfidenceLevel;
  /** Advice for the visitor when the result is shaky, otherwise null. */
  advice: string | null;
}

/** Interprets the engine's 0–100 mean confidence. The thresholds are guidance, not guarantees. */
export function describeConfidence(confidence: number): ConfidenceReport {
  const percent = Math.max(0, Math.min(100, Math.round(Number.isFinite(confidence) ? confidence : 0)));
  if (percent >= 85) return { percent, level: 'high', advice: null };
  if (percent >= 60) {
    return { percent, level: 'medium', advice: 'Some words may be misread. Check the result against the image, especially numbers and names.' };
  }
  return {
    percent,
    level: 'low',
    advice: 'The engine was not confident. Try a larger, sharper, better-lit image with the text running horizontally. Handwriting and unusual fonts are often not read well.',
  };
}

/** Name for the downloaded text file: the image's name with its extension swapped for .txt. */
export function textFileName(imageName: string): string {
  const stem = imageName
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${stem === '' ? 'text' : stem}.txt`;
}
