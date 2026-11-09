import { describe, it, expect } from 'vitest';
import { checkImageFile, describeProgress, cleanOcrText, textStats, describeConfidence, textFileName, MAX_IMAGE_BYTES } from './ocrText';

describe('checkImageFile', () => {
  it('accepts an image by type or by extension', () => {
    expect(checkImageFile({ type: 'image/png', name: 'a.png', size: 1000 }).ok).toBe(true);
    expect(checkImageFile({ type: '', name: 'scan.JPG', size: 1000 }).ok).toBe(true);
  });

  it('rejects a non-image with a hint about what to choose', () => {
    const result = checkImageFile({ type: 'application/pdf', name: 'doc.pdf', size: 1000 });
    expect(!result.ok && result.error).toMatch(/does not look like an image.*PNG, JPEG/);
  });

  it('rejects an empty file and an oversized one', () => {
    expect(checkImageFile({ type: 'image/png', name: 'a.png', size: 0 }).ok).toBe(false);
    const big = checkImageFile({ type: 'image/png', name: 'a.png', size: MAX_IMAGE_BYTES + 1 });
    expect(!big.ok && big.error).toMatch(/limit.*Resize or crop/i);
  });
});

describe('describeProgress', () => {
  it('translates the engine statuses', () => {
    expect(describeProgress('loading tesseract core')).toBe('Loading the text recognition engine…');
    expect(describeProgress('loading language traineddata')).toMatch(/language data/);
    expect(describeProgress('loading language traineddata (from cache)')).toMatch(/language data/);
    expect(describeProgress('recognizing text')).toBe('Reading the text…');
  });

  it('falls back for a status it does not know', () => {
    expect(describeProgress('some future status')).toBe('Working…');
  });
});

describe('cleanOcrText', () => {
  it('normalises line endings, trailing spaces and form feeds', () => {
    expect(cleanOcrText('one  \r\ntwo\t\r\nthree\f')).toBe('one\ntwo\nthree');
  });

  it('collapses runs of blank lines to one and trims the ends', () => {
    expect(cleanOcrText('\n\nfirst\n\n\n\n\nsecond\n\n')).toBe('first\n\nsecond');
  });

  it('keeps inner indentation, punctuation and unicode exactly as read', () => {
    expect(cleanOcrText('title\n    indented line\nCafé — 日本語 🌍')).toBe('title\n    indented line\nCafé — 日本語 🌍');
  });

  it('returns an empty string for empty or whitespace-only input', () => {
    expect(cleanOcrText('')).toBe('');
    expect(cleanOcrText(' \n \f ')).toBe('');
  });
});

describe('textStats', () => {
  it('counts characters, words and lines', () => {
    expect(textStats('Hello world\nsecond line')).toEqual({ characters: 23, words: 4, lines: 2 });
  });

  it('counts emoji and CJK as single characters', () => {
    expect(textStats('日本🌍')).toEqual({ characters: 3, words: 1, lines: 1 });
  });

  it('is zero for empty text', () => {
    expect(textStats('')).toEqual({ characters: 0, words: 0, lines: 0 });
  });
});

describe('describeConfidence', () => {
  it('has no advice when confidence is high', () => {
    expect(describeConfidence(96.4)).toEqual({ percent: 96, level: 'high', advice: null });
  });

  it('suggests checking the result at medium confidence', () => {
    const report = describeConfidence(72);
    expect(report.level).toBe('medium');
    expect(report.advice).toMatch(/check the result/i);
  });

  it('gives practical advice at low confidence', () => {
    const report = describeConfidence(31);
    expect(report.level).toBe('low');
    expect(report.advice).toMatch(/sharper|larger/i);
  });

  it('clamps and survives nonsense values', () => {
    expect(describeConfidence(-5).percent).toBe(0);
    expect(describeConfidence(250).percent).toBe(100);
    expect(describeConfidence(Number.NaN).percent).toBe(0);
  });
});

describe('textFileName', () => {
  it('swaps the extension for .txt and keeps the name safe', () => {
    expect(textFileName('Screenshot 2026-03-04.PNG')).toBe('Screenshot-2026-03-04.txt');
    expect(textFileName('../../etc/passwd.jpg')).toBe('..-..-etc-passwd.txt');
  });

  it('falls back when there is nothing usable', () => {
    expect(textFileName('')).toBe('text.txt');
    expect(textFileName('???.png')).toBe('text.txt');
  });
});
